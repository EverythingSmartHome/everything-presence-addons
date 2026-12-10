import { readEntityRegistryDetailed, type DeviceRegistryEntry, type IHaReadTransport } from '../ha/readTransport';
import type { EntityRegistryEntry } from '../ha/types';
import { deviceMappingStorage } from '../config/deviceMappingStorage';
import { zoneBackupStorage } from '../config/zoneBackupStorage';
import { logger } from '../logger';
import { compareVersions } from './firmwareVersionUtils';
import {
  extractEsphomeNodeName,
  filterEverythingPresenceDevices,
  normalizeManufacturer,
} from './everythingPresenceDevices';
import { resolveEsphomeOwnership, safeEsphomeEntryIds, type EsphomeEntryLookup } from './esphomeOwnership';

export interface DiscoveredDevice {
  id: string;
  name: string;
  manufacturer?: string;
  model?: string;
  entityNamePrefix?: string; // e.g., "bedroom_ep_lite" from "binary_sensor.bedroom_ep_lite_occupancy"
  firmwareVersion?: string; // Software/firmware version from device registry (e.g., "1.3.2")
  areaName?: string; // Home Assistant area name (e.g., "Living Room")
  /** Whether a device mapping file exists for this device id. */
  hasMapping?: boolean;
  /**
   * Whether Home Assistant's entity registry links at least one enabled entity
   * to this device. Undefined when the entity registry could not be read.
   */
  hasEntities?: boolean;
  /**
   * Whether the record belongs to the ESPHome integration. Undefined when that
   * cannot be determined. A false record is only listed when it holds zone backups.
   */
  isEsphomeDevice?: boolean;
}

/**
 * Lookups for data the add-on has stored per device id. Injectable for tests.
 */
export interface DeviceDiscoveryStoredData {
  hasMapping: (deviceId: string) => boolean;
  /** Device ids that have at least one zone backup. */
  listBackupDeviceIds: () => Set<string>;
}

const defaultStoredData: DeviceDiscoveryStoredData = {
  hasMapping: (deviceId) => deviceMappingStorage.hasMapping(deviceId),
  listBackupDeviceIds: () => new Set(zoneBackupStorage.listBackups().map((backup) => backup.deviceId)),
};

export interface DeviceDiscoveryOptions {
  /** ESPHome config entry lookup used to tell ESPHome records from other integrations' records. */
  esphomeEntries?: EsphomeEntryLookup;
}

type RawDevice = DeviceRegistryEntry;

interface Candidate {
  raw: RawDevice;
  device: DiscoveredDevice & { areaId?: string };
  enabledEntityCount: number;
  hasMapping: boolean;
  hasBackups: boolean;
  /** ESPHome ownership: true, false, or null when unknown. */
  owned: boolean | null;
}

/** Keys that identify the same physical device across device-registry entries. */
export const identityKeys = (device: Pick<RawDevice, 'identifiers' | 'connections'>): string[] => {
  const keys: string[] = [];
  const nodeName = extractEsphomeNodeName(device as RawDevice);
  if (nodeName) {
    keys.push(`esphome:${nodeName.trim().toLowerCase()}`);
  }
  for (const connection of device.connections ?? []) {
    if (!Array.isArray(connection)) continue;
    const [type, value] = connection;
    if (typeof type === 'string' && typeof value === 'string' && type.toLowerCase() === 'mac') {
      const mac = value.toLowerCase().replace(/[^0-9a-f]/g, '');
      if (mac) keys.push(`mac:${mac}`);
    }
  }
  return keys;
};

const ownershipRank = (owned: boolean | null): number => (owned === true ? 2 : owned === null ? 1 : 0);

/**
 * Prefer the ESPHome record, then the entry with entities, then the newest firmware.
 * Ownership is compared first so a missing or newer version can never let another
 * integration's record win. Negative when `a` wins.
 */
const compareDuplicates = (a: Candidate, b: Candidate): number => {
  const ownership = ownershipRank(b.owned) - ownershipRank(a.owned);
  if (ownership !== 0) return ownership;
  const aLive = a.enabledEntityCount > 0;
  const bLive = b.enabledEntityCount > 0;
  if (aLive !== bLive) return aLive ? -1 : 1;
  const version = compareVersions(a.raw.sw_version, b.raw.sw_version);
  if (version !== null && version !== 0) return -version;
  if (a.enabledEntityCount !== b.enabledEntityCount) return b.enabledEntityCount - a.enabledEntityCount;
  return 0;
};

const ownershipField = (owned: boolean | null): { isEsphomeDevice?: boolean } =>
  owned === null ? {} : { isEsphomeDevice: owned };

export class DeviceDiscoveryService {
  private readonly readTransport: IHaReadTransport;
  private readonly storedData: DeviceDiscoveryStoredData;
  private readonly esphomeEntries?: EsphomeEntryLookup;

  constructor(
    readTransport: IHaReadTransport,
    storedData: DeviceDiscoveryStoredData = defaultStoredData,
    options: DeviceDiscoveryOptions = {}
  ) {
    this.readTransport = readTransport;
    this.storedData = storedData;
    this.esphomeEntries = options.esphomeEntries;
  }

  async discover(): Promise<DiscoveredDevice[]> {
    // Fetch devices, areas, the entity registry and ESPHome config entries in parallel
    const [devices, areas, registryRead, esphomeEntryIds] = await Promise.all([
      this.readTransport.listDevices(),
      this.readTransport.listAreaRegistry().catch((err) => {
        logger.warn({ err }, 'Failed to fetch area registry, continuing without area info');
        return [];
      }),
      readEntityRegistryDetailed(this.readTransport),
      safeEsphomeEntryIds(this.esphomeEntries),
    ]);
    // Only an authoritative (complete) registry read may be used to call an entry entity-less:
    // a partial read (template fallback with skipped chunks, transport fallback) could miss a
    // live device's entities.
    const entityRegistry: EntityRegistryEntry[] | null = registryRead.complete ? registryRead.entries : null;
    if (!registryRead.complete) {
      logger.warn('Entity registry read was incomplete; listing devices without stale-entry filtering');
    }

    if (!Array.isArray(devices)) {
      logger.warn('Unexpected devices payload from HA');
      return [];
    }

    // Build area_id -> name map for quick lookup
    const areaMap = new Map<string, string>();
    for (const area of areas) {
      if (area.area_id && area.name) {
        areaMap.set(area.area_id, area.name);
      }
    }

    const epDevices = filterEverythingPresenceDevices(
      (devices as RawDevice[]).map((d) => ({
        raw: d,
        manufacturer: normalizeManufacturer(d.manufacturer) || undefined,
      }))
    ).map(({ raw }) => raw);

    const toDiscovered = (d: RawDevice): DiscoveredDevice & { areaId?: string } => ({
      id: d.id as string,
      name: (d.name_by_user as string) || (d.name as string) || 'Unnamed device',
      manufacturer: normalizeManufacturer(d.manufacturer) || undefined,
      model: (d.model as string | null) ?? undefined,
      firmwareVersion: (d.sw_version as string | null) ?? undefined,
      areaId: (d.area_id as string | null) ?? undefined,
    });

    const finalize = (device: DiscoveredDevice & { areaId?: string }): DiscoveredDevice => {
      const { areaId, ...rest } = device;
      return {
        ...rest,
        areaName: areaId ? areaMap.get(areaId) : undefined,
      };
    };

    const safeHasMapping = (deviceId: string): boolean => {
      try {
        return this.storedData.hasMapping(deviceId);
      } catch (err) {
        logger.warn({ err, deviceId }, 'Failed to check device mapping during discovery');
        return false;
      }
    };

    let backupDeviceIds = new Set<string>();
    try {
      backupDeviceIds = this.storedData.listBackupDeviceIds();
    } catch (err) {
      logger.warn({ err }, 'Failed to read zone backups during discovery');
    }

    // Records of other integrations (e.g. a network scanner) carrying the Everything Presence
    // manufacturer are not sensors the add-on can act on. They are only listed (last) while
    // they still hold zone backups, so those backups stay reachable.
    const ownership = resolveEsphomeOwnership(epDevices, esphomeEntryIds);
    const ownedOf = (deviceId: string): boolean | null => ownership.get(deviceId) ?? null;
    const usable = epDevices.filter((raw) => {
      if (ownedOf(raw.id) !== false || backupDeviceIds.has(raw.id)) return true;
      logger.info(
        { deviceId: raw.id, name: raw.name_by_user || raw.name, configEntries: raw.config_entries },
        'Skipping device-registry entry that does not belong to the ESPHome integration'
      );
      return false;
    });

    // Count enabled entity-registry entries per device. The registry (not states) is used so
    // devices that are offline or rebooting after an OTA keep their entities.
    const enabledEntityCounts = new Map<string, number>();
    for (const entry of Array.isArray(entityRegistry) ? entityRegistry : []) {
      if (!entry?.device_id || entry.disabled_by) continue;
      enabledEntityCounts.set(entry.device_id, (enabledEntityCounts.get(entry.device_id) ?? 0) + 1);
    }

    const anyEpDeviceHasEntities = usable.some((raw) => (enabledEntityCounts.get(raw.id) ?? 0) > 0);
    if (!Array.isArray(entityRegistry) || entityRegistry.length === 0 || !anyEpDeviceHasEntities) {
      // Registry incomplete, unavailable or empty: keep the previous behaviour rather than
      // hiding devices whose entities may simply be missing from the read.
      if (Array.isArray(entityRegistry) && usable.length > 0) {
        logger.warn(
          { deviceCount: usable.length, registrySize: entityRegistry.length },
          'Entity registry has no entities for any Everything Presence device; skipping stale-entry filtering'
        );
      }
      const primary = usable.filter((raw) => ownedOf(raw.id) !== false);
      const dataOnly = usable.filter((raw) => ownedOf(raw.id) === false);
      return [...primary, ...dataOnly].map((raw) => ({
        ...finalize(toDiscovered(raw)),
        hasMapping: safeHasMapping(raw.id),
        ...ownershipField(ownedOf(raw.id)),
      }));
    }

    const candidates: Candidate[] = [];
    for (const raw of usable) {
      if (raw.disabled_by) {
        logger.debug({ deviceId: raw.id, disabledBy: raw.disabled_by }, 'Skipping disabled device-registry entry');
        continue;
      }
      const enabledEntityCount = enabledEntityCounts.get(raw.id) ?? 0;
      const hasMapping = safeHasMapping(raw.id);
      const hasBackups = backupDeviceIds.has(raw.id);
      if (enabledEntityCount === 0 && !hasMapping && !hasBackups) {
        logger.info(
          { deviceId: raw.id, name: raw.name_by_user || raw.name, swVersion: raw.sw_version },
          'Skipping device-registry entry with no entities (stale or orphaned)'
        );
        continue;
      }
      candidates.push({
        raw,
        device: toDiscovered(raw),
        enabledEntityCount,
        hasMapping,
        hasBackups,
        owned: ownedOf(raw.id),
      });
    }

    // Group entries that describe the same physical device (shared ESPHome node name or MAC).
    const parent = candidates.map((_, index) => index);
    const find = (i: number): number => {
      while (parent[i] !== i) {
        parent[i] = parent[parent[i]];
        i = parent[i];
      }
      return i;
    };
    const firstIndexByKey = new Map<string, number>();
    candidates.forEach((candidate, index) => {
      for (const key of identityKeys(candidate.raw)) {
        const existing = firstIndexByKey.get(key);
        if (existing === undefined) {
          firstIndexByKey.set(key, index);
        } else {
          parent[find(index)] = find(existing);
        }
      }
    });
    const groups = new Map<number, Candidate[]>();
    candidates.forEach((candidate, index) => {
      const root = find(index);
      const group = groups.get(root) ?? [];
      group.push(candidate);
      groups.set(root, group);
    });

    const kept = new Set<Candidate>();
    for (const group of groups.values()) {
      if (group.length === 1) {
        kept.add(group[0]);
        continue;
      }
      const sorted = [...group].sort(compareDuplicates);
      const [winner, ...losers] = sorted;
      kept.add(winner);
      for (const loser of losers) {
        // A duplicate that still holds zone backups stays reachable (listed last) so its
        // backups can be viewed and restored. Others are hidden.
        if (loser.hasBackups) {
          kept.add(loser);
        } else {
          logger.info(
            { deviceId: loser.raw.id, keptDeviceId: winner.raw.id, swVersion: loser.raw.sw_version },
            'Hiding duplicate device-registry entry for the same physical device'
          );
        }
      }
    }

    // Live ESPHome (or unknown) entries first, in registry order; entries kept only for
    // their data (entity-less, or another integration's record) last.
    const ordered = candidates.filter((candidate) => kept.has(candidate));
    const isPrimary = (candidate: Candidate) => candidate.enabledEntityCount > 0 && candidate.owned !== false;
    const primary = ordered.filter(isPrimary);
    const dataOnly = ordered.filter((candidate) => !isPrimary(candidate));

    return [...primary, ...dataOnly].map((candidate) => ({
      ...finalize(candidate.device),
      hasMapping: candidate.hasMapping,
      hasEntities: candidate.enabledEntityCount > 0,
      ...ownershipField(candidate.owned),
    }));
  }
}
