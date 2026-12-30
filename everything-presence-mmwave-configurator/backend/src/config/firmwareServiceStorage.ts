import fs from 'fs';
import path from 'path';
import { logger } from '../logger';

/**
 * Firmware services resolved on demand for devices that have NO device mapping
 * (e.g. a sensor never set up in a room, such as a Lite used only as a Bluetooth proxy).
 *
 * Deliberately separate from device mappings: a mapping file makes a device look configured
 * (live and heatmap streams, device-list visibility, zone backups, reassignment orphan checks
 * all key off `deviceMappingStorage.hasMapping`). Once a device gets a real mapping, the
 * mapping's service mappings take precedence and this entry is ignored.
 */

const DATA_DIR = process.env.DATA_DIR ?? '/config/everything-presence-zone-configurator';
const STORE_FILE = path.join(DATA_DIR, 'firmware-services.json');

export interface ResolvedFirmwareServicesEntry {
  serviceMappings: Record<string, string>;
  resolvedAt: string;
}

interface StoreFile {
  devices: Record<string, ResolvedFirmwareServicesEntry>;
}

const readStore = (): StoreFile => {
  if (!fs.existsSync(STORE_FILE)) return { devices: {} };
  try {
    const parsed = JSON.parse(fs.readFileSync(STORE_FILE, 'utf-8')) as Partial<StoreFile>;
    return { devices: parsed && typeof parsed.devices === 'object' && parsed.devices ? parsed.devices : {} };
  } catch (error) {
    logger.warn({ error: (error as Error).message }, 'Failed to read resolved firmware services; ignoring');
    return { devices: {} };
  }
};

const writeStore = (store: StoreFile): void => {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  const tempPath = `${STORE_FILE}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(store, null, 2), 'utf-8');
  fs.renameSync(tempPath, STORE_FILE);
};

export const firmwareServiceStorage = {
  get(deviceId: string): ResolvedFirmwareServicesEntry | null {
    const entry = readStore().devices[deviceId];
    return entry && typeof entry.serviceMappings === 'object' ? entry : null;
  },

  save(deviceId: string, serviceMappings: Record<string, string>): void {
    const store = readStore();
    store.devices[deviceId] = { serviceMappings, resolvedAt: new Date().toISOString() };
    writeStore(store);
  },

  remove(deviceId: string): boolean {
    const store = readStore();
    if (!store.devices[deviceId]) return false;
    delete store.devices[deviceId];
    writeStore(store);
    return true;
  },

  getFilePath(): string {
    return STORE_FILE;
  },
};
