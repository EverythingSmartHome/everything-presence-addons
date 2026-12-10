import type { DeviceRegistryEntry } from '../ha/readTransport';
import { haFetch } from '../ha/haHttp';
import { logger } from '../logger';

/**
 * Whether a Home Assistant device-registry record belongs to the ESPHome integration.
 *
 * Several integrations can create a record carrying the Everything Presence manufacturer
 * for the same physical sensor (for example a network scanner such as Nmap that matched
 * its MAC). Only the ESPHome record owns the sensor's entities and services, so it is
 * the only one the add-on may act on.
 */

/** Source of the ids of Home Assistant's ESPHome config entries. */
export interface EsphomeEntryLookup {
  /** Entry ids, or null when they could not be read. Never throws. */
  getEsphomeEntryIds(): Promise<Set<string> | null>;
}

export interface EsphomeConfigEntryLookupOptions {
  /** HA REST base URL ending in /api. */
  baseUrl: string;
  token: string;
  fetchImpl?: (url: string, init?: RequestInit) => Promise<Response>;
  /** How long a successful read is reused. */
  ttlMs?: number;
  /** How long a failed read is remembered before retrying. */
  failureTtlMs?: number;
  timeoutMs?: number;
  now?: () => number;
}

/**
 * Cached `GET /config/config_entries/entry?domain=esphome`. Shared by device discovery,
 * entity discovery, mapping reassignment and the device host resolver.
 */
export class EsphomeConfigEntryLookup implements EsphomeEntryLookup {
  private readonly fetchImpl: (url: string, init?: RequestInit) => Promise<Response>;
  private readonly ttlMs: number;
  private readonly failureTtlMs: number;
  private readonly timeoutMs: number;
  private readonly now: () => number;
  private cached: { ids: Set<string> | null; at: number } | null = null;
  private inFlight: Promise<Set<string> | null> | null = null;

  constructor(private readonly options: EsphomeConfigEntryLookupOptions) {
    this.fetchImpl = options.fetchImpl ?? haFetch;
    this.ttlMs = options.ttlMs ?? 60_000;
    this.failureTtlMs = options.failureTtlMs ?? 10_000;
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.now = options.now ?? Date.now;
  }

  async getEsphomeEntryIds(): Promise<Set<string> | null> {
    if (this.cached) {
      const age = this.now() - this.cached.at;
      if (age < (this.cached.ids ? this.ttlMs : this.failureTtlMs)) {
        return this.cached.ids;
      }
    }
    if (!this.inFlight) {
      this.inFlight = this.fetchIds().then((ids) => {
        this.cached = { ids, at: this.now() };
        this.inFlight = null;
        return ids;
      });
    }
    return this.inFlight;
  }

  private async fetchIds(): Promise<Set<string> | null> {
    try {
      const res = await this.fetchImpl(`${this.options.baseUrl}/config/config_entries/entry?domain=esphome`, {
        headers: { Authorization: `Bearer ${this.options.token}` },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!res.ok) {
        logger.warn({ status: res.status }, 'ESPHome config entry lookup failed; ownership checks disabled');
        return null;
      }
      const list = (await res.json()) as unknown;
      if (!Array.isArray(list)) return null;
      const ids = new Set<string>();
      for (const entry of list as Array<{ entry_id?: unknown; domain?: unknown }>) {
        if (typeof entry?.entry_id !== 'string') continue;
        if (entry.domain === undefined || entry.domain === 'esphome') ids.add(entry.entry_id);
      }
      return ids;
    } catch (err) {
      logger.warn({ err }, 'ESPHome config entry lookup failed; ownership checks disabled');
      return null;
    }
  }
}

/** Lookup for callers without Home Assistant REST details (tests, partial setups). */
export const unknownEsphomeEntries: EsphomeEntryLookup = {
  getEsphomeEntryIds: async () => null,
};

/** Read entry ids without ever throwing. */
export const safeEsphomeEntryIds = async (lookup: EsphomeEntryLookup | undefined): Promise<Set<string> | null> => {
  if (!lookup) return null;
  try {
    return await lookup.getEsphomeEntryIds();
  } catch {
    return null;
  }
};

const hasEsphomeIdentifier = (device: Pick<DeviceRegistryEntry, 'identifiers'>): boolean =>
  (device.identifiers ?? []).some(
    (pair) => Array.isArray(pair) && typeof pair[0] === 'string' && pair[0].toLowerCase() === 'esphome'
  );

/**
 * true: the record has an 'esphome' identifier or an ESPHome config entry.
 * false: the ESPHome entry ids are known and the record has neither.
 * null: cannot be determined (entry ids unknown and no 'esphome' identifier).
 */
export const isEsphomeDeviceRecord = (
  device: Pick<DeviceRegistryEntry, 'identifiers' | 'config_entries'>,
  esphomeEntryIds: Set<string> | null
): boolean | null => {
  if (hasEsphomeIdentifier(device)) return true;
  if (!esphomeEntryIds) return null;
  return (device.config_entries ?? []).some((entryId) => esphomeEntryIds.has(entryId));
};

/**
 * Ownership of each Everything Presence record. If the lookup claims none of them is an
 * ESPHome record, the lookup is treated as unreliable and every record is unknown, so a
 * bad answer can never hide all devices.
 */
export const resolveEsphomeOwnership = (
  devices: Array<Pick<DeviceRegistryEntry, 'id' | 'identifiers' | 'config_entries'>>,
  esphomeEntryIds: Set<string> | null
): Map<string, boolean | null> => {
  const ownership = new Map<string, boolean | null>();
  for (const device of devices) {
    ownership.set(device.id, isEsphomeDeviceRecord(device, esphomeEntryIds));
  }
  if (devices.length > 0 && ![...ownership.values()].some((owned) => owned === true)) {
    if ([...ownership.values()].some((owned) => owned === false)) {
      logger.warn(
        { deviceCount: devices.length },
        'No Everything Presence device belongs to an ESPHome config entry; ignoring the ownership lookup'
      );
    }
    for (const device of devices) ownership.set(device.id, null);
  }
  return ownership;
};
