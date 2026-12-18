import fs from 'fs';
import path from 'path';
import { deviceMappingStorage, parseFirmwareVersion, type DeviceMapping } from '../config/deviceMappingStorage';
import { canonicalKeyPairs } from './mappingUtils';
import { objectIdFromNewFormatUniqueId, toEsphomeObjectId } from './entityDiscovery';
import { zoneBackupStorage } from '../config/zoneBackupStorage';
import { storage } from '../config/storage';
import { deviceApiStorage } from '../config/deviceApiStorage';
import { firmwareStorage } from '../config/firmwareStorage';
import { firmwareMigrationStorage } from '../config/firmwareMigrationStorage';
import {
  readDevicesDetailed,
  readEntityRegistryDetailed,
  type DeviceRegistryEntry,
  type IHaReadTransport,
} from '../ha/readTransport';
import type { EntityRegistryEntry } from '../ha/types';
import type { MappingReassignmentInfo } from '../debug/mappingDiagnostics';
import { logger } from '../logger';
import { extractEsphomeNodeName, filterEverythingPresenceDevices } from './everythingPresenceDevices';
import { resolveEsphomeOwnership, safeEsphomeEntryIds, type EsphomeEntryLookup } from './esphomeOwnership';

/**
 * Re-attaches stored data to a sensor whose Home Assistant device id changed.
 *
 * Everything the add-on stores (device mappings, zone backups, rooms, native API
 * connection details, firmware cache and migration state) is keyed by the HA device id.
 * When HA replaces a device record (for example by splitting a record shared by several
 * integrations), that data is left under an id that no longer exists: an "orphan".
 *
 * A mapping is only moved to a device that provably owns its entities:
 * - the old id is absent from a COMPLETE device-registry read, or its record belongs
 *   to another integration and owns none of the mapped entities;
 * - the target is a live, enabled ESPHome Everything Presence record of the same profile
 *   that owns every mapped entity that still exists (by entity_id, or by the stored
 *   unique_id), judged from a COMPLETE entity-registry read;
 * - an ESPHome node-name match is recorded as corroboration only.
 * It is moved automatically only when exactly one device qualifies and that device has no
 * mapping of its own. Otherwise the candidates are reported in the Troubleshooting mapping
 * check, where the user can confirm a target. Nothing is ever matched by name alone,
 * merged into or overwriting an existing mapping, moved to a non-ESPHome record, or deleted,
 * and every move is logged.
 */

export type OrphanReason = 'device_missing' | 'not_esphome';

export type ReassignmentBlock =
  | 'no_entity_evidence'
  | 'no_candidate'
  | 'multiple_candidates'
  | 'target_has_mapping';

export interface ReassignmentAnalysis {
  deviceId: string;
  profileId: string;
  orphan: OrphanReason | null;
  /** Mapped entities that still exist in the entity registry (current entity ids). */
  evidenceEntityIds: string[];
  /** Eligible devices that own every still-existing mapped entity. */
  candidateDeviceIds: string[];
  /** Live ESPHome Everything Presence devices of the same profile, for a user-confirmed move. */
  eligibleDevices: Array<{ id: string; name: string; hasMapping: boolean }>;
  /** The single candidate, when there is exactly one. */
  suggestedDeviceId?: string;
  /** Whether the suggested device's ESPHome node name equals the mapping's (corroboration only). */
  nodeNameMatch?: boolean;
  /** Whether the move may run automatically. */
  autoEligible: boolean;
  blockedReason?: ReassignmentBlock;
  /** An unfinished move's destination: it can only be resumed, never redirected. */
  pendingReassignTo?: string;
}

export interface ReassignmentContext {
  devices: DeviceRegistryEntry[];
  entities: EntityRegistryEntry[];
  /** ESPHome ownership of each Everything Presence record (true/false/null). */
  ownership: Map<string, boolean | null>;
}

export interface MoveEvidence {
  trigger: 'auto' | 'user';
  orphan?: OrphanReason | null;
  evidenceEntityIds?: string[];
  candidate?: boolean;
  nodeNameMatch?: boolean;
}

export interface MoveResult {
  status: 'moved' | 'already_moved';
  oldDeviceId: string;
  newDeviceId: string;
  moved?: {
    backups: number;
    rooms: number;
    deviceApi: boolean;
    firmwareCache: number;
    firmwareMigration: boolean;
  };
  archivedMappingFile?: string | null;
  /** Copies of rooms.json / zone-backups.json taken before the move (file names in the data dir). */
  dataFileBackups?: string[];
  /** True when some references could not be resolved for the new device: run Re-sync Entities. */
  needsResync?: boolean;
  /** Mapping keys cleared because their entity does not belong to the new device. */
  clearedKeys?: string[];
}

export class ReassignmentError extends Error {
  constructor(
    readonly code:
      | 'REGISTRY_INCOMPLETE'
      | 'MAPPING_NOT_FOUND'
      | 'NOT_ORPHANED'
      | 'TARGET_NOT_ELIGIBLE'
      | 'TARGET_HAS_MAPPING'
      | 'REASSIGN_PENDING'
      | 'SAME_DEVICE',
    message: string,
    readonly status: number
  ) {
    super(message);
    this.name = 'ReassignmentError';
  }
}

/** Stores holding per-device data. Injectable for tests. */
export interface ReassignmentStores {
  listMappings(): DeviceMapping[];
  getMapping(deviceId: string): DeviceMapping | null;
  saveMapping(mapping: DeviceMapping): Promise<void>;
  archiveMapping(deviceId: string): string | null;
  writeArchive(deviceId: string, label: string, data: unknown): string;
  rekeyBackups(oldId: string, newId: string): number;
  rekeyRooms(
    oldId: string,
    newId: string,
    options: { dropEntityMappings?: boolean; archive?: (removed: Record<string, unknown>) => void }
  ): { moved: number; removedEntityMappings: Record<string, unknown> };
  rekeyDeviceApi(oldId: string, newId: string): boolean;
  rekeyFirmwareCache(oldId: string, newId: string): number;
  rekeyFirmwareMigration(oldId: string, newId: string): boolean;
  /**
   * Copy the shared data files a move rewrites (rooms.json, zone-backups.json) to timestamped
   * files next to them, before anything is changed. Returns the copies' file names.
   */
  backupDataFiles(): string[];
}

/** Shared data files a move rewrites in place; copied before every move. */
export const REASSIGN_BACKUP_FILES = ['rooms.json', 'zone-backups.json'];

const defaultDataDir = (): string => process.env.DATA_DIR ?? '/config/everything-presence-zone-configurator';

/**
 * Copy each existing file of `files` in `dataDir` to `<name>.pre-reassign-<timestamp>` in the
 * same directory (a counter is added if that name is taken). Missing files are skipped; a
 * failed copy throws, so the move does not start without its safety copy.
 */
export const backupDataFilesBeforeReassign = (
  dataDir: string = defaultDataDir(),
  files: string[] = REASSIGN_BACKUP_FILES,
  now: Date = new Date()
): string[] => {
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const copies: string[] = [];
  for (const file of files) {
    const source = path.join(dataDir, file);
    if (!fs.existsSync(source)) continue;
    let target = path.join(dataDir, `${file}.pre-reassign-${stamp}`);
    for (let n = 1; fs.existsSync(target); n += 1) {
      target = path.join(dataDir, `${file}.pre-reassign-${stamp}-${n}`);
    }
    fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
    copies.push(path.basename(target));
  }
  return copies;
};

export const defaultReassignmentStores: ReassignmentStores = {
  listMappings: () => deviceMappingStorage.listMappings(),
  getMapping: (deviceId) => deviceMappingStorage.getMapping(deviceId),
  saveMapping: (mapping) => deviceMappingStorage.saveMapping(mapping),
  archiveMapping: (deviceId) => deviceMappingStorage.archiveMapping(deviceId),
  writeArchive: (deviceId, label, data) => deviceMappingStorage.writeArchive(deviceId, label, data),
  rekeyBackups: (oldId, newId) => zoneBackupStorage.rekeyDevice(oldId, newId),
  rekeyRooms: (oldId, newId, options) => storage.rekeyRoomsDevice(oldId, newId, options),
  rekeyDeviceApi: (oldId, newId) => deviceApiStorage.rekeyDevice(oldId, newId),
  rekeyFirmwareCache: (oldId, newId) => firmwareStorage.rekeyDevice(oldId, newId),
  rekeyFirmwareMigration: (oldId, newId) => firmwareMigrationStorage.rekeyDevice(oldId, newId),
  backupDataFiles: () => backupDataFilesBeforeReassign(),
};

/** Service mapping keys the add-on resolves per device, by ESPHome service suffix. */
const KNOWN_SERVICE_SUFFIXES: Record<string, string> = {
  getBuildFlags: '_get_build_flags',
  setUpdateManifest: '_set_update_manifest',
};

const aliasToCanonical = new Map(canonicalKeyPairs.map(([alias, canonical]) => [alias, canonical]));

interface EsphomeUniqueIdParts {
  mac: string;
  /** Sub-device index of a new-format id; old-format ids predate sub-devices ("0"). */
  index: string;
  type: string;
  objectId: string;
}

const normalizeMac = (value: string): string => value.toLowerCase().replace(/[^0-9a-f]/g, '');

/**
 * Parse an ESPHome unique_id: new format "<mac>/<index>/<type>/<Display Name>" (the name may
 * itself contain "/"), or old format "<mac>-<type>-<object_id>". The object id of a display name
 * is derived with entity discovery's own `toEsphomeObjectId` (as `objectIdFromNewFormatUniqueId` does).
 */
const parseEsphomeUniqueId = (uniqueId: string): EsphomeUniqueIdParts | null => {
  if (objectIdFromNewFormatUniqueId(uniqueId)) {
    const parts = uniqueId.split('/');
    if (parts.length < 4) return null;
    const objectId = toEsphomeObjectId(parts.slice(3).join('/'));
    const mac = normalizeMac(parts[0]);
    return objectId && mac ? { mac, index: parts[1], type: parts[2], objectId } : null;
  }
  const first = uniqueId.indexOf('-');
  const second = first < 0 ? -1 : uniqueId.indexOf('-', first + 1);
  if (second < 0) return null;
  const mac = normalizeMac(uniqueId.slice(0, first));
  const type = uniqueId.slice(first + 1, second);
  const objectId = uniqueId.slice(second + 1).toLowerCase();
  return mac && type && objectId ? { mac, index: '0', type, objectId } : null;
};

/**
 * Whether two unique_ids name the same ESPHome entity, the way entity discovery recognises
 * renamed entities: identical ids, or ids from the old and/or new ESPHome format with the same
 * MAC, sub-device index, entity type and object id. At least one id must be new-format: two
 * different old-format ids are never the same entity.
 */
export const sameEsphomeUniqueId = (a: string | null | undefined, b: string | null | undefined): boolean => {
  if (!a || !b) return false;
  if (a === b) return true;
  if (!objectIdFromNewFormatUniqueId(a) && !objectIdFromNewFormatUniqueId(b)) return false;
  const pa = parseEsphomeUniqueId(a);
  const pb = parseEsphomeUniqueId(b);
  if (!pa || !pb) return false;
  return pa.mac === pb.mac && pa.index === pb.index && pa.type === pb.type && pa.objectId === pb.objectId;
};

/** Every registry entry whose unique_id names the same entity as the stored one (exact or across formats). */
const findByStoredUniqueId = (storedUniqueId: string, entities: EntityRegistryEntry[]): EntityRegistryEntry[] =>
  entities.filter((entry) => sameEsphomeUniqueId(storedUniqueId, entry.unique_id));

/**
 * The entry an entity_id reference points at, unless a stored unique_id says it is now a
 * different entity (the entity_id was reused after a rename).
 */
const entryByEntityId = (
  entityId: string,
  storedUniqueId: string | undefined,
  byId: Map<string, EntityRegistryEntry>
): EntityRegistryEntry | undefined => {
  const entry = byId.get(entityId);
  if (!entry) return undefined;
  if (storedUniqueId && entry.unique_id && !sameEsphomeUniqueId(storedUniqueId, entry.unique_id)) return undefined;
  return entry;
};

export interface RebuiltEntityReferences {
  mappings: Record<string, string>;
  entityUniqueIds: Record<string, string>;
  entityOriginalObjectIds: Record<string, string>;
  entityUnits: Record<string, string>;
  /** Keys dropped because their entity does not belong to the target device. */
  clearedKeys: string[];
  /** Keys whose entity id was rewritten to the entity's current id. */
  rewrittenKeys: Array<{ key: string; from: string; to: string }>;
}

/**
 * Re-resolve every entity reference of a mapping for a target device against a complete
 * entity registry. A reference is kept only when that entity (by its stored entity_id, or
 * by its stored unique_id) belongs to the target; unique_id matches are rewritten to the
 * entity's current entity_id; everything else is cleared. A reference owned by another
 * device is never kept.
 */
export const rebuildEntityReferences = (
  source: Pick<DeviceMapping, 'mappings' | 'entityUniqueIds' | 'entityOriginalObjectIds' | 'entityUnits'>,
  targetDeviceId: string,
  entities: EntityRegistryEntry[]
): RebuiltEntityReferences => {
  const byId = new Map(entities.map((entry) => [entry.entity_id, entry]));

  const result: RebuiltEntityReferences = {
    mappings: {},
    entityUniqueIds: {},
    entityOriginalObjectIds: {},
    entityUnits: {},
    clearedKeys: [],
    rewrittenKeys: [],
  };
  for (const [key, entityId] of Object.entries(source.mappings ?? {})) {
    if (typeof entityId !== 'string' || !entityId) continue;
    const uniqueId = source.entityUniqueIds?.[entityId];
    let entry = entryByEntityId(entityId, uniqueId, byId);
    if (entry?.device_id !== targetDeviceId) entry = undefined;
    if (!entry && uniqueId) {
      entry = findByStoredUniqueId(uniqueId, entities).find((e) => e.device_id === targetDeviceId);
    }
    if (!entry) {
      result.clearedKeys.push(key);
      continue;
    }
    result.mappings[key] = entry.entity_id;
    if (entry.entity_id !== entityId) result.rewrittenKeys.push({ key, from: entityId, to: entry.entity_id });
    if (entry.unique_id) result.entityUniqueIds[entry.entity_id] = entry.unique_id;
    const originalObjectId = entry.original_object_id ?? source.entityOriginalObjectIds?.[entityId];
    if (originalObjectId) result.entityOriginalObjectIds[entry.entity_id] = originalObjectId;
    const unit = source.entityUnits?.[key];
    if (unit) result.entityUnits[key] = unit;
  }
  return result;
};

/** Mapping keys reported to the user: legacy alias keys mirrored from canonical ones are left out. */
const reportableKeys = (keys: string[]): string[] =>
  keys.filter((key) => {
    const canonical = aliasToCanonical.get(key);
    return !canonical || canonical === key;
  });

const normalizeWords = (value: unknown): string =>
  typeof value === 'string' ? value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() : '';

/**
 * Whether a device's HA model is the mapping's profile: the model equals the profile's
 * model/label, or contains the profile id's words ("everything_presence_lite" matches
 * "Everything Presence Lite"). A device without a model never matches.
 */
export const deviceMatchesProfile = (
  device: Pick<DeviceRegistryEntry, 'model'>,
  profileId: string,
  profileModels: string[] = []
): boolean => {
  const model = normalizeWords(device.model);
  if (!model || !profileId) return false;
  if (profileModels.some((candidate) => normalizeWords(candidate) === model)) return true;
  const idWords = normalizeWords(profileId);
  return Boolean(idWords) && (model === idWords || model.includes(idWords));
};

const deviceName = (device: DeviceRegistryEntry): string =>
  device.name_by_user || device.name || device.id;

/** Pure analysis of one stored mapping against complete registry reads. */
export const analyzeMapping = (
  mapping: DeviceMapping,
  context: ReassignmentContext,
  options: {
    getMapping: (deviceId: string) => DeviceMapping | null;
    profileModels?: (profileId: string) => string[];
  }
): ReassignmentAnalysis => {
  const oldId = mapping.deviceId;
  const registryById = new Map(context.entities.map((entry) => [entry.entity_id, entry]));
  // Owners of every mapped entity that still exists, by entity_id or stored unique_id.
  const evidence: Array<{ entityIds: string[]; owners: Set<string> }> = [];
  const mappedIds = new Set(
    Object.values(mapping.mappings ?? {}).filter((value): value is string => typeof value === 'string' && !!value)
  );
  for (const entityId of mappedIds) {
    const matches: EntityRegistryEntry[] = [];
    const uniqueId = mapping.entityUniqueIds?.[entityId];
    const byId = entryByEntityId(entityId, uniqueId, registryById);
    if (byId) matches.push(byId);
    if (uniqueId) {
      for (const entry of findByStoredUniqueId(uniqueId, context.entities)) {
        if (!matches.includes(entry)) matches.push(entry);
      }
    }
    if (matches.length === 0) continue; // gone: no evidence either way
    evidence.push({
      entityIds: matches.map((entry) => entry.entity_id),
      owners: new Set(matches.map((entry) => entry.device_id).filter((id): id is string => !!id)),
    });
  }
  const evidenceEntityIds = [...new Set(evidence.flatMap((item) => item.entityIds))].sort();

  const record = context.devices.find((device) => device.id === oldId);
  let orphan: OrphanReason | null = null;
  if (!record) {
    orphan = 'device_missing';
  } else if (context.ownership.get(oldId) === false && !evidence.some((item) => item.owners.has(oldId))) {
    orphan = 'not_esphome';
  }

  const profileModels = options.profileModels?.(mapping.profileId) ?? [];
  const eligible = filterEverythingPresenceDevices(context.devices).filter(
    (device) =>
      device.id !== oldId &&
      !device.disabled_by &&
      context.ownership.get(device.id) === true &&
      deviceMatchesProfile(device, mapping.profileId, profileModels)
  );
  const eligibleDevices = eligible.map((device) => ({
    id: device.id,
    name: deviceName(device),
    hasMapping: Boolean(options.getMapping(device.id)),
  }));

  const candidateDeviceIds =
    evidence.length === 0
      ? []
      : eligible.filter((device) => evidence.every((item) => item.owners.has(device.id))).map((device) => device.id);

  const analysis: ReassignmentAnalysis = {
    deviceId: oldId,
    profileId: mapping.profileId,
    orphan,
    evidenceEntityIds,
    candidateDeviceIds,
    eligibleDevices,
    autoEligible: false,
  };
  if (!orphan) return analysis;

  // An unfinished move can only be resumed to the destination it started with.
  if (mapping.pendingReassignTo) {
    analysis.pendingReassignTo = mapping.pendingReassignTo;
    analysis.suggestedDeviceId = mapping.pendingReassignTo;
    analysis.autoEligible = true;
    return analysis;
  }

  if (evidence.length === 0) {
    analysis.blockedReason = 'no_entity_evidence';
    return analysis;
  }
  if (candidateDeviceIds.length === 0) {
    analysis.blockedReason = 'no_candidate';
    return analysis;
  }
  if (candidateDeviceIds.length > 1) {
    analysis.blockedReason = 'multiple_candidates';
    return analysis;
  }

  const target = eligible.find((device) => device.id === candidateDeviceIds[0]) as DeviceRegistryEntry;
  analysis.suggestedDeviceId = target.id;
  const targetNode = extractEsphomeNodeName(target);
  if (mapping.esphomeNodeName && targetNode) {
    analysis.nodeNameMatch = mapping.esphomeNodeName.toLowerCase() === targetNode.toLowerCase();
  }
  const targetMapping = options.getMapping(target.id);
  if (targetMapping && targetMapping.reassignedFrom !== oldId) {
    analysis.blockedReason = 'target_has_mapping';
    return analysis;
  }
  analysis.autoEligible = true;
  return analysis;
};

export interface DeviceReassignmentDeps {
  readTransport: Partial<
    Pick<
      IHaReadTransport,
      | 'listDevicesDetailed'
      | 'listEntityRegistryDetailed'
      | 'getServicesForTarget'
      | 'getServicesByDomain'
      | 'activeTransport'
    >
  >;
  esphomeEntries?: EsphomeEntryLookup;
  stores?: ReassignmentStores;
  profileModels?: (profileId: string) => string[];
  /** Minimum time between automatic reconciliations (reconcileThrottled). */
  minIntervalMs?: number;
  now?: () => number;
}

export class DeviceReassignmentService {
  private readonly stores: ReassignmentStores;
  private readonly minIntervalMs: number;
  private readonly now: () => number;
  private lastRunAt = Number.NEGATIVE_INFINITY;
  /** Serializes reconcile and user moves. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: DeviceReassignmentDeps) {
    this.stores = deps.stores ?? defaultReassignmentStores;
    this.minIntervalMs = deps.minIntervalMs ?? 60_000;
    this.now = deps.now ?? Date.now;
  }

  /** Complete device and entity registry reads with ESPHome ownership, or null when either read is incomplete. */
  async loadContext(): Promise<ReassignmentContext | null> {
    const [deviceRead, entityRead, entryIds] = await Promise.all([
      readDevicesDetailed(this.deps.readTransport),
      readEntityRegistryDetailed(this.deps.readTransport),
      safeEsphomeEntryIds(this.deps.esphomeEntries),
    ]);
    if (!deviceRead.complete || !entityRead.complete || deviceRead.devices.length === 0) {
      return null;
    }
    const epDevices = filterEverythingPresenceDevices(deviceRead.devices);
    return {
      devices: deviceRead.devices,
      entities: entityRead.entries,
      ownership: resolveEsphomeOwnership(epDevices, entryIds),
    };
  }

  /** Analyze every stored mapping; `available` is false when the registry reads were incomplete. */
  async analyzeAll(): Promise<{ available: boolean; analyses: ReassignmentAnalysis[] }> {
    const context = await this.loadContext();
    if (!context) return { available: false, analyses: [] };
    return {
      available: true,
      analyses: this.stores.listMappings().map((mapping) => this.analyze(mapping, context)),
    };
  }

  /**
   * Reassignment details for orphaned mappings, keyed by mapped device id, for the
   * Troubleshooting mapping check. Null when the registry reads were incomplete.
   */
  async diagnosticsInfo(): Promise<Map<string, MappingReassignmentInfo> | null> {
    const { available, analyses } = await this.analyzeAll();
    if (!available) return null;
    const info = new Map<string, MappingReassignmentInfo>();
    for (const analysis of analyses) {
      if (!analysis.orphan) continue;
      info.set(analysis.deviceId, {
        orphan: analysis.orphan,
        candidateDeviceIds: analysis.candidateDeviceIds,
        eligibleDevices: analysis.eligibleDevices,
        ...(analysis.suggestedDeviceId ? { suggestedDeviceId: analysis.suggestedDeviceId } : {}),
        ...(analysis.nodeNameMatch !== undefined ? { nodeNameMatch: analysis.nodeNameMatch } : {}),
        ...(analysis.blockedReason ? { blockedReason: analysis.blockedReason } : {}),
        ...(analysis.pendingReassignTo ? { pendingReassignTo: analysis.pendingReassignTo } : {}),
      });
    }
    return info;
  }

  /** Move every orphan that has exactly one unmapped candidate. Never throws. */
  reconcile(): Promise<MoveResult[]> {
    return this.enqueue(async () => {
      this.lastRunAt = this.now();
      try {
        const context = await this.loadContext();
        if (!context) {
          logger.debug('Device reassignment skipped: registry reads incomplete');
          return [];
        }
        const results: MoveResult[] = [];
        for (const mapping of this.stores.listMappings()) {
          const analysis = this.analyze(mapping, context);
          if (!analysis.orphan) continue;
          if (!analysis.autoEligible || !analysis.suggestedDeviceId) {
            logger.info(
              {
                oldId: analysis.deviceId,
                orphan: analysis.orphan,
                blockedReason: analysis.blockedReason,
                candidateDeviceIds: analysis.candidateDeviceIds,
              },
              'Device mapping points at a vanished device record; not reassigning automatically'
            );
            continue;
          }
          if (analysis.pendingReassignTo && context.ownership.get(analysis.pendingReassignTo) !== true) {
            logger.warn(
              { oldId: analysis.deviceId, pendingReassignTo: analysis.pendingReassignTo },
              'Unfinished device reassignment: destination is not a live ESPHome device; not resuming'
            );
            continue;
          }
          try {
            results.push(
              await this.moveDevice(
                analysis.deviceId,
                analysis.suggestedDeviceId,
                {
                  trigger: 'auto',
                  orphan: analysis.orphan,
                  evidenceEntityIds: analysis.evidenceEntityIds,
                  candidate: !analysis.pendingReassignTo,
                  nodeNameMatch: analysis.nodeNameMatch,
                },
                context
              )
            );
          } catch (err) {
            logger.warn({ err, oldId: analysis.deviceId, newId: analysis.suggestedDeviceId }, 'Automatic device reassignment failed');
          }
        }
        return results;
      } catch (err) {
        logger.warn({ err }, 'Device reassignment check failed');
        return [];
      }
    });
  }

  /** reconcile(), at most once per minIntervalMs. Never throws. */
  async reconcileThrottled(): Promise<MoveResult[]> {
    if (this.now() - this.lastRunAt < this.minIntervalMs) return [];
    return this.reconcile();
  }

  /**
   * User-confirmed move of an orphaned mapping (and its data) to a chosen device.
   * The target must be a live ESPHome Everything Presence device of the same profile
   * without a mapping of its own.
   */
  reassign(oldDeviceId: string, newDeviceId: string): Promise<MoveResult> {
    return this.enqueue(async () => {
      if (oldDeviceId === newDeviceId) {
        throw new ReassignmentError('SAME_DEVICE', 'Choose a different device.', 400);
      }
      const source = this.stores.getMapping(oldDeviceId);
      if (!source) {
        const target = this.stores.getMapping(newDeviceId);
        if (target?.reassignedFrom === oldDeviceId) {
          return { status: 'already_moved', oldDeviceId, newDeviceId };
        }
        throw new ReassignmentError('MAPPING_NOT_FOUND', 'No mapping is stored for this device.', 404);
      }
      this.assertNotRedirected(oldDeviceId, source, newDeviceId);
      const context = await this.loadContext();
      if (!context) {
        throw new ReassignmentError(
          'REGISTRY_INCOMPLETE',
          'Could not read the complete Home Assistant device and entity registries. Try again later.',
          409
        );
      }
      if (this.pendingDestination(oldDeviceId, source) === newDeviceId) {
        // Finish the move that was already started (and validated) for this destination.
        return this.moveDevice(oldDeviceId, newDeviceId, { trigger: 'user', orphan: null }, context);
      }
      const analysis = this.analyze(source, context);
      if (!analysis.orphan) {
        throw new ReassignmentError(
          'NOT_ORPHANED',
          'This device still exists in Home Assistant as an ESPHome device; its mapping is not moved.',
          409
        );
      }
      const eligible = analysis.eligibleDevices.find((device) => device.id === newDeviceId);
      if (!eligible) {
        throw new ReassignmentError(
          'TARGET_NOT_ELIGIBLE',
          'The chosen device is not a live ESPHome Everything Presence device of the same model.',
          409
        );
      }
      const targetMapping = this.stores.getMapping(newDeviceId);
      if (targetMapping && targetMapping.reassignedFrom !== oldDeviceId) {
        throw new ReassignmentError(
          'TARGET_HAS_MAPPING',
          'The chosen device already has its own mapping. It is never overwritten or merged.',
          409
        );
      }
      return this.moveDevice(
        oldDeviceId,
        newDeviceId,
        {
          trigger: 'user',
          orphan: analysis.orphan,
          evidenceEntityIds: analysis.evidenceEntityIds,
          candidate: analysis.candidateDeviceIds.includes(newDeviceId),
          nodeNameMatch: analysis.suggestedDeviceId === newDeviceId ? analysis.nodeNameMatch : undefined,
        },
        context
      );
    });
  }

  /**
   * Destination of a move of `oldDeviceId` that has started: the journal on the source
   * mapping, or a mapping that already records `reassignedFrom` the old id.
   */
  private pendingDestination(oldDeviceId: string, source: DeviceMapping): string | undefined {
    if (source.pendingReassignTo) return source.pendingReassignTo;
    return this.stores
      .listMappings()
      .find((mapping) => mapping.reassignedFrom === oldDeviceId && mapping.deviceId !== oldDeviceId)?.deviceId;
  }

  private assertNotRedirected(oldDeviceId: string, source: DeviceMapping, newDeviceId: string): void {
    const pending = this.pendingDestination(oldDeviceId, source);
    if (pending && pending !== newDeviceId) {
      throw new ReassignmentError(
        'REASSIGN_PENDING',
        `A move of this device's data to device ${pending} has started but is not finished. ` +
          'Retry that move to complete it; it cannot be redirected to another device.',
        409
      );
    }
  }

  /**
   * Services and node name for the target, resolved for the target device itself
   * (services registered for its device id, or its own node name's services).
   *
   * The node name always comes from the target's own ESPHome identifier. When services can
   * be looked up, source values that do not resolve for the target are dropped. When they
   * cannot (the REST transport has no service lookup, or every lookup failed), ownership of a
   * stored service cannot be proven, so no service is kept and the result is reported as
   * unknown (`servicesKnown: false`): the caller flags the mapping for Re-sync Entities.
   */
  private async resolveTargetServices(
    target: DeviceRegistryEntry | undefined,
    source: DeviceMapping
  ): Promise<{ esphomeNodeName?: string; serviceMappings: Record<string, string>; servicesKnown: boolean }> {
    const serviceMappings: Record<string, string> = {};
    if (!target) return { serviceMappings, servicesKnown: true };
    const node = extractEsphomeNodeName(target) || undefined;
    const transport = this.deps.readTransport;
    const lookupSupported =
      transport.activeTransport !== 'rest' &&
      (typeof transport.getServicesForTarget === 'function' || typeof transport.getServicesByDomain === 'function');
    let lookupSucceeded = false;

    let forTarget: string[] = [];
    if (lookupSupported && typeof transport.getServicesForTarget === 'function') {
      try {
        forTarget = (await transport.getServicesForTarget({ device_id: [target.id] })) ?? [];
        lookupSucceeded = true;
      } catch {
        forTarget = [];
      }
    }
    let domainServices: string[] | null = null;
    const domain = async (): Promise<string[]> => {
      if (domainServices === null) {
        domainServices = [];
        if (lookupSupported && typeof transport.getServicesByDomain === 'function') {
          try {
            domainServices = (await transport.getServicesByDomain('esphome')) ?? [];
            lookupSucceeded = true;
          } catch {
            domainServices = [];
          }
        }
      }
      return domainServices;
    };
    if (lookupSupported) await domain();

    if (!lookupSupported || !lookupSucceeded) {
      // Unknown: no stored service can be proven to belong to the target, so none is kept.
      return { esphomeNodeName: node, serviceMappings, servicesKnown: false };
    }

    const ownService = async (service: string): Promise<boolean> =>
      forTarget.includes(service) ||
      (Boolean(node) && service.startsWith(`esphome.${node}_`) && (await domain()).includes(service));

    for (const [key, suffix] of Object.entries(KNOWN_SERVICE_SUFFIXES)) {
      const viaTarget = forTarget.find((service) => service.endsWith(suffix));
      const viaNode = node ? `esphome.${node}${suffix}` : undefined;
      if (viaTarget) serviceMappings[key] = viaTarget;
      else if (viaNode && (await domain()).includes(viaNode)) serviceMappings[key] = viaNode;
    }
    for (const [key, service] of Object.entries(source.serviceMappings ?? {})) {
      if (serviceMappings[key] || KNOWN_SERVICE_SUFFIXES[key]) continue;
      if (typeof service === 'string' && (await ownService(service))) serviceMappings[key] = service;
    }
    return { esphomeNodeName: node, serviceMappings, servicesKnown: true };
  }

  /** The source mapping rebuilt for the target device; nothing that belongs to another device is kept. */
  private async buildTargetMapping(
    source: DeviceMapping,
    newDeviceId: string,
    context: ReassignmentContext
  ): Promise<{ mapping: DeviceMapping; needsResync: boolean; clearedKeys: string[] }> {
    const target = context.devices.find((device) => device.id === newDeviceId);
    const refs = rebuildEntityReferences(source, newDeviceId, context.entities);
    const services = await this.resolveTargetServices(target, source);
    const clearedServices = Object.keys(source.serviceMappings ?? {}).filter((key) => !services.serviceMappings[key]);
    const nodeCleared = Boolean(source.esphomeNodeName) && !services.esphomeNodeName;
    const clearedKeys = reportableKeys(refs.clearedKeys);
    // Services could not be looked up (REST or failed lookups): none were kept, so the
    // firmware services must be re-resolved with Re-sync Entities.
    const servicesUnverifiable = !services.servicesKnown;
    const needsResync =
      refs.clearedKeys.length > 0 || clearedServices.length > 0 || nodeCleared || servicesUnverifiable;
    const sameServices =
      !servicesUnverifiable &&
      JSON.stringify(Object.entries(source.serviceMappings ?? {}).sort()) ===
        JSON.stringify(Object.entries(services.serviceMappings).sort());
    const firmware = parseFirmwareVersion(target?.sw_version);

    const { pendingReassignTo: _pending, needsResync: _previous, ...rest } = source;
    const mapping: DeviceMapping = {
      ...rest,
      deviceId: newDeviceId,
      reassignedFrom: source.deviceId,
      mappings: refs.mappings,
      entityUniqueIds: Object.keys(refs.entityUniqueIds).length > 0 ? refs.entityUniqueIds : undefined,
      entityOriginalObjectIds:
        Object.keys(refs.entityOriginalObjectIds).length > 0 ? refs.entityOriginalObjectIds : undefined,
      entityUnits: refs.entityUnits,
      unmappedEntities: [...new Set([...(source.unmappedEntities ?? []), ...clearedKeys])],
      esphomeNodeName: services.esphomeNodeName,
      serviceMappings: Object.keys(services.serviceMappings).length > 0 ? services.serviceMappings : undefined,
      serviceConfirmedByUser: sameServices ? source.serviceConfirmedByUser : false,
      rawSwVersion: target?.sw_version ?? undefined,
      firmwareVersion: firmware.firmwareVersion,
      esphomeVersion: firmware.esphomeVersion,
      ...(needsResync ? { needsResync: true } : {}),
    };
    if (refs.rewrittenKeys.length > 0 || refs.clearedKeys.length > 0 || clearedServices.length > 0 || nodeCleared) {
      logger.info(
        {
          oldId: source.deviceId,
          newId: newDeviceId,
          rewritten: refs.rewrittenKeys,
          clearedKeys,
          clearedServices,
          nodeCleared,
          servicesKnown: services.servicesKnown,
        },
        'Re-resolved device mapping references for the new device'
      );
    }
    return { mapping, needsResync, clearedKeys };
  }

  /**
   * The one move used by both automatic and user-confirmed reassignment.
   *
   * 0. rooms.json and zone-backups.json are copied to timestamped files in the data dir.
   * 1. The destination is journaled on the SOURCE mapping (`pendingReassignTo`) before any
   *    store changes, so an interrupted move resumes to the same device and cannot be
   *    redirected.
   * 2. The destination mapping is rebuilt from the complete entity registry: only references
   *    owned by the destination are kept (unique_id matches rewritten to current entity ids),
   *    services are re-resolved for the destination, and `needsResync` is set if anything
   *    was cleared. It records `reassignedFrom`.
   * 3. Backups, rooms, connection details, firmware cache and migration state are re-keyed.
   * 4. The source mapping is archived last; the move is logged.
   * Idempotent: a finished move is reported as already moved. Callers validate the target.
   */
  async moveDevice(
    oldDeviceId: string,
    newDeviceId: string,
    evidence: MoveEvidence,
    context: ReassignmentContext
  ): Promise<MoveResult> {
    const source = this.stores.getMapping(oldDeviceId);
    const existingTarget = this.stores.getMapping(newDeviceId);
    if (!source) {
      if (existingTarget?.reassignedFrom === oldDeviceId) {
        return { status: 'already_moved', oldDeviceId, newDeviceId };
      }
      throw new ReassignmentError('MAPPING_NOT_FOUND', 'No mapping is stored for this device.', 404);
    }
    this.assertNotRedirected(oldDeviceId, source, newDeviceId);
    if (existingTarget && existingTarget.reassignedFrom !== oldDeviceId) {
      throw new ReassignmentError(
        'TARGET_HAS_MAPPING',
        'The chosen device already has its own mapping. It is never overwritten or merged.',
        409
      );
    }

    // 0. Safety copies of the shared files this move rewrites; no copy, no move.
    const dataFileBackups = this.stores.backupDataFiles();
    if (dataFileBackups.length > 0) {
      logger.info({ oldId: oldDeviceId, newId: newDeviceId, dataFileBackups }, 'Copied data files before device reassignment');
    }

    // 1. Journal the destination on the source before anything moves.
    if (source.pendingReassignTo !== newDeviceId) {
      await this.stores.saveMapping({ ...source, pendingReassignTo: newDeviceId });
    }

    // 2. Destination mapping, rebuilt for the destination device.
    let needsResync: boolean;
    let clearedKeys: string[] = [];
    if (!existingTarget) {
      const built = await this.buildTargetMapping(source, newDeviceId, context);
      await this.stores.saveMapping(built.mapping);
      needsResync = built.needsResync;
      clearedKeys = built.clearedKeys;
    } else {
      needsResync = existingTarget.needsResync === true;
    }

    // 3. Everything else keyed by the device id.
    const backups = this.stores.rekeyBackups(oldDeviceId, newDeviceId);
    const rooms = this.stores.rekeyRooms(oldDeviceId, newDeviceId, {
      // Legacy per-room entity mappings may name the old sensor's entities; set them aside.
      dropEntityMappings: needsResync,
      archive: (removed) => this.stores.writeArchive(oldDeviceId, 'rooms', removed),
    });
    const moved = {
      backups,
      rooms: rooms.moved,
      deviceApi: this.stores.rekeyDeviceApi(oldDeviceId, newDeviceId),
      firmwareCache: this.stores.rekeyFirmwareCache(oldDeviceId, newDeviceId),
      firmwareMigration: this.stores.rekeyFirmwareMigration(oldDeviceId, newDeviceId),
    };
    // 4. Last, so an interrupted move still shows the orphan (with its journal) and resumes.
    const archivedMappingFile = this.stores.archiveMapping(oldDeviceId);

    logger.info(
      { oldId: oldDeviceId, newId: newDeviceId, evidence, moved, archivedMappingFile, needsResync, clearedKeys },
      'Reassigned stored device data to a new Home Assistant device id'
    );
    return {
      status: 'moved',
      oldDeviceId,
      newDeviceId,
      moved,
      archivedMappingFile,
      dataFileBackups,
      needsResync,
      clearedKeys,
    };
  }

  private analyze(mapping: DeviceMapping, context: ReassignmentContext): ReassignmentAnalysis {
    return analyzeMapping(mapping, context, {
      getMapping: (deviceId) => this.stores.getMapping(deviceId),
      profileModels: this.deps.profileModels,
    });
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => undefined);
    return run;
  }
}
