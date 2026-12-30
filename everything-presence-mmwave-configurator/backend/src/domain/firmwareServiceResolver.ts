import { deviceMappingStorage, type DeviceMapping } from '../config/deviceMappingStorage';
import { firmwareServiceStorage } from '../config/firmwareServiceStorage';
import { readEntityRegistryDetailed, type IHaReadTransport } from '../ha/readTransport';
import { logger } from '../logger';
import { esphomeNodeNameFor, isOwnKnownService, matchDeviceServices } from './deviceServiceMatching';
import {
  isEsphomeDeviceRecord,
  resolveEsphomeOwnership,
  safeEsphomeEntryIds,
  type EsphomeEntryLookup,
} from './esphomeOwnership';
import { filterEverythingPresenceDevices } from './everythingPresenceDevices';

/** Firmware service keys, in the order they are needed (check, then install). */
export const FIRMWARE_SERVICE_KEYS = ['getBuildFlags', 'setUpdateManifest'] as const;
export type FirmwareServiceKey = (typeof FIRMWARE_SERVICE_KEYS)[number];

export type FirmwareServiceIssueCode =
  | 'HA_UNAVAILABLE'
  | 'DEVICE_NOT_FOUND'
  | 'NOT_ESPHOME'
  | 'SERVICES_NOT_FOUND'
  | 'RESYNC_REQUIRED';

export interface FirmwareServiceResolution {
  deviceId: string;
  /** True when the build flags service (needed to check for updates) is known. */
  ok: boolean;
  services: Partial<Record<FirmwareServiceKey, string>>;
  /** Where the returned services are stored. */
  storedIn: 'mapping' | 'firmwareServiceStore' | 'none';
  /** Keys that this call newly resolved and saved. */
  resolvedKeys: FirmwareServiceKey[];
  code?: FirmwareServiceIssueCode;
  message?: string;
}

export interface FirmwareServiceStores {
  getMapping(deviceId: string): DeviceMapping | null;
  saveMapping(mapping: DeviceMapping): Promise<void>;
  getResolved(deviceId: string): Record<string, string> | null;
  saveResolved(deviceId: string, services: Record<string, string>): void;
  removeResolved(deviceId: string): void;
}

export const defaultFirmwareServiceStores: FirmwareServiceStores = {
  getMapping: (deviceId) => deviceMappingStorage.getMapping(deviceId),
  saveMapping: (mapping) => deviceMappingStorage.saveMapping(mapping),
  getResolved: (deviceId) => firmwareServiceStorage.get(deviceId)?.serviceMappings ?? null,
  saveResolved: (deviceId, services) => firmwareServiceStorage.save(deviceId, services),
  removeResolved: (deviceId) => {
    firmwareServiceStorage.remove(deviceId);
  },
};

export interface FirmwareServiceResolverDeps {
  readTransport?: Partial<
    Pick<IHaReadTransport, 'listDevices' | 'listEntityRegistryDetailed' | 'getServicesForTarget' | 'getServicesByDomain' | 'activeTransport'>
  >;
  esphomeEntries?: EsphomeEntryLookup;
  stores?: FirmwareServiceStores;
}

export const RESYNC_MESSAGE =
  "This device's firmware services could not be found for its current Home Assistant device entry. " +
  'Run Re-sync Entities for this device, then check for updates again.';

export const AMBIGUOUS_ENTRY_MESSAGE =
  'Home Assistant has more than one device entry for this sensor (duplicate entries with the same ESPHome name), ' +
  "so its firmware services can't be matched to this entry safely. Run Re-sync Entities for the device, or remove " +
  'the stale duplicate entry in Home Assistant, then try again.';

export const REGISTRY_UNAVAILABLE_MESSAGE =
  'Could not read the Home Assistant entity registry to tell this device apart from a duplicate entry with the same ' +
  'ESPHome name. Try again shortly.';

export const SERVICES_UNAVAILABLE_MESSAGE =
  "Could not read Home Assistant's list of ESPHome actions (the add-on needs its WebSocket connection to Home " +
  'Assistant for this). Try again shortly.';

/** ESPHome node names compare equal regardless of hyphen/underscore spelling and case. */
const normalizeNodeName = (node: string): string => node.toLowerCase().replace(/-/g, '_');

const pickFirmwareServices =(source: Record<string, string> | null | undefined): Partial<Record<FirmwareServiceKey, string>> => {
  const services: Partial<Record<FirmwareServiceKey, string>> = {};
  for (const key of FIRMWARE_SERVICE_KEYS) {
    const value = source?.[key];
    if (typeof value === 'string' && value.length > 0) services[key] = value;
  }
  return services;
};

/**
 * Resolves the ESPHome firmware services (get_build_flags, set_update_manifest) of a device
 * on demand, when its saved mapping does not have them or it has no mapping at all.
 *
 * Resolution is scoped to the device itself (shared `matchDeviceServices`): only the exact
 * action `esphome.<node><suffix>` for the device's OWN node name is accepted, when Home
 * Assistant lists it for the device id or (with positive evidence) in the esphome domain.
 * Another integration's record never gets services.
 *
 * Results are saved: merged into an existing mapping (missing or wrong-node keys only; entity
 * mappings and confirmation flags untouched), or for a device with no mapping in a separate
 * store so the device never starts to look configured.
 */
export class FirmwareServiceResolver {
  private readonly stores: FirmwareServiceStores;

  constructor(private readonly deps: FirmwareServiceResolverDeps = {}) {
    this.stores = deps.stores ?? defaultFirmwareServiceStores;
  }

  /**
   * Return the device's firmware services, resolving and saving any that are missing.
   *
   * A saved service is used only when it is exactly `esphome.<node><suffix>` for this device's
   * current node name; any other saved value (e.g. another device's action saved earlier) is
   * treated as missing and resolved again. A user-confirmed value is kept, with a warning.
   * For a device without a mapping, `refresh` ignores the separate store and resolves again
   * (a stale entry is dropped when nothing resolves).
   */
  async resolve(deviceId: string, options: { refresh?: boolean } = {}): Promise<FirmwareServiceResolution> {
    const mapping = this.stores.getMapping(deviceId);
    const rawSaved = mapping
      ? pickFirmwareServices(mapping.serviceMappings)
      : options.refresh
        ? {}
        : pickFirmwareServices(this.stores.getResolved(deviceId));
    const storedIn = mapping ? 'mapping' : Object.keys(rawSaved).length > 0 ? 'firmwareServiceStore' : 'none';
    let saved: Partial<Record<FirmwareServiceKey, string>> = rawSaved;

    const failure = (code: FirmwareServiceIssueCode, message: string): FirmwareServiceResolution => ({
      deviceId,
      ok: Boolean(saved.getBuildFlags),
      services: saved,
      storedIn,
      resolvedKeys: [],
      code,
      message,
    });
    const complete = () => FIRMWARE_SERVICE_KEYS.every((key) => saved[key]);

    // Without the device registry the saved values cannot be checked against the node name;
    // they are returned as before (calling them needs Home Assistant anyway).
    const transport = this.deps.readTransport;
    if (!transport?.listDevices) {
      if (complete()) return { deviceId, ok: true, services: saved, storedIn, resolvedKeys: [] };
      return failure('HA_UNAVAILABLE', 'Home Assistant is not connected, so firmware services cannot be looked up. Try again shortly.');
    }

    let devices;
    try {
      devices = await transport.listDevices();
    } catch (err) {
      logger.warn({ err, deviceId }, 'Firmware service resolution: device registry read failed');
      if (complete()) return { deviceId, ok: true, services: saved, storedIn, resolvedKeys: [] };
      return failure('HA_UNAVAILABLE', 'Could not read the Home Assistant device registry. Try again shortly.');
    }
    const device = devices.find((entry) => entry.id === deviceId);
    const node = esphomeNodeNameFor(device);

    // Saved values must be this node's own actions.
    saved = {};
    for (const key of FIRMWARE_SERVICE_KEYS) {
      const value = rawSaved[key];
      if (!value) continue;
      if (isOwnKnownService(key, value, node)) {
        saved[key] = value;
      } else if (mapping?.serviceConfirmedByUser) {
        logger.warn(
          { deviceId, key, service: value, node },
          "User-confirmed firmware service does not match this device's ESPHome node name; keeping it"
        );
        saved[key] = value;
      } else {
        logger.warn(
          { deviceId, key, service: value, node },
          "Saved firmware service does not match this device's ESPHome node name; ignoring it and resolving again"
        );
      }
    }
    const missing = FIRMWARE_SERVICE_KEYS.filter((key) => !saved[key]);
    if (missing.length === 0) {
      return { deviceId, ok: true, services: saved, storedIn, resolvedKeys: [] };
    }

    if (!device) {
      return failure(
        'DEVICE_NOT_FOUND',
        'Home Assistant has no device entry with this id. Refresh the device list and select the device again.'
      );
    }

    // Same ownership rule as the device mapping PUT and entity discovery: only the ESPHome
    // record of a sensor owns its services.
    const entryIds = await safeEsphomeEntryIds(this.deps.esphomeEntries);
    const epDevices = filterEverythingPresenceDevices(devices);
    const owned = epDevices.some((entry) => entry.id === deviceId)
      ? resolveEsphomeOwnership(epDevices, entryIds).get(deviceId) ?? null
      : isEsphomeDeviceRecord(device, entryIds);
    if (owned === false) {
      return failure(
        'NOT_ESPHOME',
        'This device entry does not belong to the ESPHome integration (for example a network-scanner entry), so it has no firmware services. Select the ESPHome device entry.'
      );
    }

    // A stale duplicate registry entry shares the live device's node name, so confirming this
    // node's action from the esphome domain list needs positive evidence that this entry is the
    // right one: an authoritative entity-registry read showing entities for it, or no other
    // device record with the same node name. An exact action Home Assistant lists for the
    // device id is always accepted.
    let domainFallback = true;
    let nodeBlocked: 'ambiguous' | 'registry_unavailable' | null = null;
    if (node) {
      const registry = await readEntityRegistryDetailed(transport);
      const authoritative = registry.complete && registry.entries.length > 0;
      const hasOwnEntities = authoritative && registry.entries.some((entry) => entry.device_id === deviceId);
      if (authoritative && !hasOwnEntities) {
        logger.warn({ deviceId, node }, 'Firmware service resolution: skipping node-name lookup for a device without entities');
        domainFallback = false;
      } else if (!authoritative) {
        const key = normalizeNodeName(node);
        const siblings = devices.filter((entry) => {
          if (entry.id === deviceId) return false;
          const other = esphomeNodeNameFor(entry);
          return Boolean(other) && normalizeNodeName(other as string) === key;
        });
        if (siblings.length > 0) {
          logger.warn(
            { deviceId, node, siblings: siblings.map((entry) => entry.id), registryComplete: registry.complete },
            'Firmware service resolution: skipping node-name lookup; another device entry shares the node name and the entity registry cannot tell them apart'
          );
          nodeBlocked = registry.complete ? 'ambiguous' : 'registry_unavailable';
          domainFallback = false;
        }
      }
    }

    const match = await matchDeviceServices(transport, deviceId, node, { domainFallback });
    const found = pickFirmwareServices(match.serviceMappings);
    const resolvedKeys = missing.filter((key) => found[key]);
    const services: Partial<Record<FirmwareServiceKey, string>> = { ...saved };
    for (const key of resolvedKeys) services[key] = found[key];

    let savedTo: FirmwareServiceResolution['storedIn'] = storedIn;
    if (resolvedKeys.length > 0) {
      try {
        savedTo = await this.persist(deviceId, services, resolvedKeys, node);
      } catch (err) {
        logger.warn({ err, deviceId }, 'Firmware service resolution: could not save resolved services');
      }
      logger.info({ deviceId, resolvedKeys, services, savedTo }, 'Resolved firmware services on demand');
    } else if (!mapping && options.refresh && this.stores.getResolved(deviceId)) {
      this.stores.removeResolved(deviceId);
      savedTo = 'none';
    }

    const result: FirmwareServiceResolution = {
      deviceId,
      ok: Boolean(services.getBuildFlags),
      services,
      storedIn: savedTo,
      resolvedKeys,
    };
    if (!services.getBuildFlags) {
      if (!match.servicesKnown) {
        result.code = 'HA_UNAVAILABLE';
        result.message = SERVICES_UNAVAILABLE_MESSAGE;
      } else if (nodeBlocked === 'registry_unavailable') {
        result.code = 'HA_UNAVAILABLE';
        result.message = REGISTRY_UNAVAILABLE_MESSAGE;
      } else if (nodeBlocked === 'ambiguous') {
        result.code = 'SERVICES_NOT_FOUND';
        result.message = AMBIGUOUS_ENTRY_MESSAGE;
      } else if (mapping?.reassignedFrom || mapping?.needsResync) {
        // A moved mapping or one flagged for re-sync points the user at Re-sync Entities.
        result.code = 'RESYNC_REQUIRED';
        result.message = RESYNC_MESSAGE;
      } else {
        result.code = 'SERVICES_NOT_FOUND';
        result.message =
          'Home Assistant has no get_build_flags service for this device. Its firmware may be too old to report its build ' +
          'configuration: update it (by USB if needed). If it is up to date, run Re-sync Entities for it, then try again.';
      }
    } else if (!services.setUpdateManifest) {
      // The check can run; only installing is limited, by the firmware.
      result.code = 'SERVICES_NOT_FOUND';
      result.message =
        'Home Assistant has no set_update_manifest service for this device, so updates cannot be installed from here. ' +
        'Update the device firmware (by USB if needed). If it is up to date, run Re-sync Entities for it, then try again.';
    }
    return result;
  }

  private async persist(
    deviceId: string,
    services: Partial<Record<FirmwareServiceKey, string>>,
    resolvedKeys: FirmwareServiceKey[],
    node: string | undefined
  ): Promise<FirmwareServiceResolution['storedIn']> {
    // Re-read right before writing so a mapping saved meanwhile is merged, not replaced.
    const mapping = this.stores.getMapping(deviceId);
    if (mapping) {
      const merged = { ...(mapping.serviceMappings ?? {}) };
      for (const key of resolvedKeys) {
        // Fill a missing key, or replace a value that is not this node's action. A
        // user-confirmed value is never replaced.
        const current = merged[key];
        const replaceable = !current || (!mapping.serviceConfirmedByUser && !isOwnKnownService(key, current, node));
        if (replaceable) merged[key] = services[key] as string;
      }
      await this.stores.saveMapping({ ...mapping, serviceMappings: merged });
      return 'mapping';
    }
    const resolved: Record<string, string> = {};
    for (const key of FIRMWARE_SERVICE_KEYS) {
      if (services[key]) resolved[key] = services[key] as string;
    }
    this.stores.saveResolved(deviceId, resolved);
    return 'firmwareServiceStore';
  }
}
