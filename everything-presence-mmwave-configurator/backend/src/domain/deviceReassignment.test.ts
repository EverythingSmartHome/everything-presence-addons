import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { DeviceRegistryEntry } from '../ha/readTransport';
import type { EntityRegistryEntry } from '../ha/types';
import type { DeviceMapping } from '../config/deviceMappingStorage';

// Storage modules read DATA_DIR at import time, so load them lazily.
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'device-reassignment-'));

/* eslint-disable @typescript-eslint/no-var-requires */
const {
  DeviceReassignmentService,
  backupDataFilesBeforeReassign,
  defaultReassignmentStores,
  rebuildEntityReferences,
  sameEsphomeUniqueId,
} = require('./deviceReassignment') as typeof import('./deviceReassignment');
type ReassignmentStores = import('./deviceReassignment').ReassignmentStores;
const { firmwareStorage } = require('../config/firmwareStorage') as typeof import('../config/firmwareStorage');
const { deviceEntityService } = require('./deviceEntityService') as typeof import('./deviceEntityService');
const { deviceMappingStorage } = require('../config/deviceMappingStorage') as typeof import('../config/deviceMappingStorage');
const { zoneBackupStorage } = require('../config/zoneBackupStorage') as typeof import('../config/zoneBackupStorage');
const { storage } = require('../config/storage') as typeof import('../config/storage');
const { deviceApiStorage } = require('../config/deviceApiStorage') as typeof import('../config/deviceApiStorage');
const { diagnoseMappings } = require('../debug/mappingDiagnostics') as typeof import('../debug/mappingDiagnostics');
const { createDebugRouter } = require('../routes/debug') as typeof import('../routes/debug');
const express = require('express') as typeof import('express');

// Each test starts without mappings left by earlier tests (they share the same entity ids).
test.beforeEach(() => {
  const dir = deviceMappingStorage.getDevicesDirectory();
  if (!fs.existsSync(dir)) return;
  for (const file of fs.readdirSync(dir)) {
    if (file.endsWith('.json')) fs.unlinkSync(path.join(dir, file));
  }
});

let seq = 0;
const ids = () => {
  seq += 1;
  return { old: `old-${seq}`, live: `live-${seq}`, other: `other-${seq}`, nmap: `nmap-${seq}` };
};

const device = (id: string, overrides: Partial<DeviceRegistryEntry> = {}): DeviceRegistryEntry => ({
  id,
  name: 'Everything Presence Lite abc123',
  name_by_user: null,
  manufacturer: 'Everything Smart Technology',
  model: 'Everything Presence Lite',
  sw_version: '1.4.2',
  hw_version: null,
  serial_number: null,
  area_id: null,
  disabled_by: null,
  config_entries: ['esphome-entry'],
  identifiers: [['esphome', 'everything-presence-lite-abc123']],
  ...overrides,
});

const entity = (entityId: string, deviceId: string | null, uniqueId?: string): EntityRegistryEntry => ({
  entity_id: entityId,
  name: null,
  platform: 'esphome',
  device_id: deviceId,
  disabled_by: null,
  hidden_by: null,
  unique_id: uniqueId ?? null,
});

const mapping = (deviceId: string, entities: Record<string, string>, extra: Partial<DeviceMapping> = {}): DeviceMapping => ({
  deviceId,
  profileId: 'everything_presence_lite',
  deviceName: 'Esszimmer',
  esphomeNodeName: 'everything-presence-lite-abc123',
  discoveredAt: '2026-01-01T00:00:00.000Z',
  lastUpdated: '2026-01-01T00:00:00.000Z',
  confirmedByUser: true,
  autoMatchedCount: 2,
  manuallyMappedCount: 0,
  mappings: entities,
  unmappedEntities: [],
  ...extra,
});

const NODE = 'everything-presence-lite-abc123';
const nodeServices = (node: string) => [`esphome.${node}_get_build_flags`, `esphome.${node}_set_update_manifest`];

const service = (
  devices: DeviceRegistryEntry[],
  entities: EntityRegistryEntry[],
  options: {
    devicesComplete?: boolean;
    entitiesComplete?: boolean;
    esphomeIds?: string[] | null;
    services?: string[];
    /** Actions get_services_for_target returns for the target (default none). */
    forTarget?: string[];
    stores?: ReassignmentStores;
    /**
     * 'rest' mimics RestReadTransport, whose service lookups always return [];
     * 'websocket-failing' is a WebSocket transport whose service lookups both throw.
     */
    transport?: 'websocket' | 'rest' | 'websocket-failing';
  } = {}
) =>
  new DeviceReassignmentService({
    readTransport:
      options.transport === 'rest'
        ? {
            activeTransport: 'rest',
            listDevicesDetailed: async () => ({ devices, complete: options.devicesComplete ?? true }),
            listEntityRegistryDetailed: async () => ({ entries: entities, complete: options.entitiesComplete ?? true }),
            getServicesForTarget: async () => [],
            getServicesByDomain: async () => [],
          }
        : options.transport === 'websocket-failing'
          ? {
              activeTransport: 'websocket',
              listDevicesDetailed: async () => ({ devices, complete: options.devicesComplete ?? true }),
              listEntityRegistryDetailed: async () => ({
                entries: entities,
                complete: options.entitiesComplete ?? true,
              }),
              getServicesForTarget: async () => {
                throw new Error('get_services_for_target failed');
              },
              getServicesByDomain: async () => {
                throw new Error('get_services failed');
              },
            }
          : {
            listDevicesDetailed: async () => ({ devices, complete: options.devicesComplete ?? true }),
            listEntityRegistryDetailed: async () => ({ entries: entities, complete: options.entitiesComplete ?? true }),
            getServicesForTarget: async () => options.forTarget ?? [],
            getServicesByDomain: async () => options.services ?? nodeServices(NODE),
          },
    stores: options.stores,
    esphomeEntries: {
      getEsphomeEntryIds: async () =>
        options.esphomeIds === null ? null : new Set(options.esphomeIds ?? ['esphome-entry']),
    },
    minIntervalMs: 0,
  });

const seed = async (deviceId: string, entities: Record<string, string>, extra: Partial<DeviceMapping> = {}) => {
  await deviceMappingStorage.saveMapping(mapping(deviceId, entities, extra));
  zoneBackupStorage.saveBackup({
    id: `backup-${deviceId}`,
    schemaVersion: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    source: 'device',
    deviceId,
    profileId: 'everything_presence_lite',
    zones: [],
  });
  storage.saveRoom({ id: `room-${deviceId}`, name: 'Esszimmer', deviceId } as never);
  deviceApiStorage.setManualHost(deviceId, 'epl.local');
};

const mappingFile = (deviceId: string) => path.join(deviceMappingStorage.getDevicesDirectory(), `${deviceId}.json`);

const mapped = { presence: 'binary_sensor.epl_occupancy', temperature: 'sensor.epl_temperature' };
const liveEntities = (liveId: string) => [
  entity('binary_sensor.epl_occupancy', liveId, 'aabbcc-occupancy'),
  entity('sensor.epl_temperature', liveId, 'aabbcc-temperature'),
];

test('with one candidate the mapping, backups, rooms and connection details move to the new id', async () => {
  const id = ids();
  await seed(id.old, mapped);

  const results = await service([device(id.live)], liveEntities(id.live)).reconcile();

  assert.equal(results.length, 1);
  assert.equal(results[0].status, 'moved');
  const moved = deviceMappingStorage.getMapping(id.live);
  assert.equal(moved?.reassignedFrom, id.old);
  assert.equal(moved?.mappings.presence, mapped.presence);
  assert.equal(moved?.mappings.temperature, mapped.temperature);
  assert.equal(deviceMappingStorage.getMapping(id.old), null);
  assert.ok(fs.existsSync(`${mappingFile(id.old)}.migrated`), 'old mapping kept as .migrated');
  assert.equal(zoneBackupStorage.getBackup(`backup-${id.old}`)?.deviceId, id.live);
  assert.equal(storage.getRoom(`room-${id.old}`)?.deviceId, id.live);
  assert.equal(deviceApiStorage.get(id.live).host, 'epl.local');
  assert.equal(deviceApiStorage.get(id.old).host, undefined);
});

test('entities found by stored unique_id count as evidence after an entity rename', async () => {
  const id = ids();
  await seed(id.old, mapped, {
    entityUniqueIds: { 'binary_sensor.epl_occupancy': 'aabbcc-occupancy', 'sensor.epl_temperature': 'aabbcc-temperature' },
  });

  const results = await service(
    [device(id.live)],
    [entity('binary_sensor.esszimmer', id.live, 'aabbcc-occupancy'), entity('sensor.esszimmer_t', id.live, 'aabbcc-temperature')]
  ).reconcile();

  assert.equal(results[0]?.newDeviceId, id.live);
  // References are rewritten to the entities' CURRENT ids, so the mapping resolves at runtime.
  const moved = deviceMappingStorage.getMapping(id.live);
  assert.equal(moved?.mappings.presence, 'binary_sensor.esszimmer');
  assert.equal(moved?.mappings.temperature, 'sensor.esszimmer_t');
  assert.deepEqual(moved?.entityUniqueIds, {
    'binary_sensor.esszimmer': 'aabbcc-occupancy',
    'sensor.esszimmer_t': 'aabbcc-temperature',
  });
  assert.equal(deviceEntityService.getEntityId(id.live, 'presence'), 'binary_sensor.esszimmer');
  assert.equal(moved?.needsResync, undefined);
  assert.equal(results[0]?.needsResync, false);
  assert.equal(moved?.serviceMappings?.getBuildFlags, `esphome.${NODE}_get_build_flags`);
});

test('a manual reassign to a device that does not own the entities keeps no foreign reference', async () => {
  const id = ids();
  await seed(id.old, mapped, {
    serviceMappings: { getBuildFlags: `esphome.${NODE}_get_build_flags` },
    serviceConfirmedByUser: true,
  });
  storage.saveRoom({
    id: `room-${id.old}`,
    name: 'Esszimmer',
    deviceId: id.old,
    entityMappings: { presenceEntity: 'binary_sensor.epl_occupancy' },
  } as never);
  // The mapped entities belong to `live`; the user picks `other`, a different sensor.
  const other = device(id.other, { identifiers: [['esphome', 'other-node']], name: 'Kitchen EPL' });
  const svc = service(
    [device(id.live), other],
    [...liveEntities(id.live), entity('binary_sensor.kitchen_occupancy', id.other, 'ddeeff-occupancy')],
    { services: [...nodeServices(NODE), ...nodeServices('other-node')] }
  );

  const result = await svc.reassign(id.old, id.other);

  assert.equal(result.status, 'moved');
  assert.equal(result.needsResync, true);
  // Reported by canonical key (legacy alias keys are cleared too, but not listed twice).
  assert.deepEqual(result.clearedKeys?.sort(), ['presenceEntity', 'temperatureEntity']);
  const moved = deviceMappingStorage.getMapping(id.other);
  const liveIds = new Set(liveEntities(id.live).map((e) => e.entity_id));
  assert.ok(Object.values(moved?.mappings ?? {}).every((entityId) => !liveIds.has(entityId)), 'no foreign entity kept');
  assert.equal(moved?.mappings.presence, undefined);
  assert.equal(moved?.needsResync, true);
  assert.equal(moved?.esphomeNodeName, 'other-node');
  assert.equal(moved?.serviceMappings?.getBuildFlags, 'esphome.other-node_get_build_flags');
  assert.equal(moved?.serviceConfirmedByUser, false);
  // The room's legacy entity mappings are set aside (archived), so it shows as not synced.
  assert.equal(storage.getRoom(`room-${id.old}`)?.deviceId, id.other);
  assert.equal(storage.getRoom(`room-${id.old}`)?.entityMappings, undefined);
  assert.ok(fs.existsSync(path.join(deviceMappingStorage.getDevicesDirectory(), `${id.old}.rooms.json.migrated`)));
});

test('services that do not resolve for the destination are cleared and flagged', async () => {
  const id = ids();
  await seed(id.old, mapped, { serviceMappings: { getBuildFlags: `esphome.${NODE}_get_build_flags` } });

  await service([device(id.live)], liveEntities(id.live), { services: [] }).reconcile();

  const moved = deviceMappingStorage.getMapping(id.live);
  assert.equal(moved?.serviceMappings, undefined);
  // The node name comes from the target's own ESPHome identifier, services or not.
  assert.equal(moved?.esphomeNodeName, NODE);
  assert.equal(moved?.needsResync, true);
  assert.equal(moved?.mappings.presence, mapped.presence);
});

const firmwareServices = {
  getBuildFlags: `esphome.${NODE}_get_build_flags`,
  setUpdateManifest: `esphome.${NODE}_set_update_manifest`,
};

test('a REST move keeps the node name and entity mapping keys, clears every service and needs a re-sync', async () => {
  const id = ids();
  await seed(id.old, mapped, { serviceMappings: { ...firmwareServices }, serviceConfirmedByUser: true });

  const results = await service([device(id.live)], liveEntities(id.live), { transport: 'rest' }).reconcile();

  assert.equal(results[0]?.status, 'moved');
  assert.equal(results[0]?.needsResync, true);
  assert.deepEqual(results[0]?.clearedKeys, []);
  const moved = deviceMappingStorage.getMapping(id.live);
  // Node name from the target's own identifier; entity keys intact, so zones still read through the mapping.
  assert.equal(moved?.esphomeNodeName, NODE);
  assert.equal(moved?.mappings.presence, mapped.presence);
  assert.equal(moved?.mappings.temperature, mapped.temperature);
  assert.equal(deviceEntityService.getEntityId(id.live, 'presence'), mapped.presence);
  // Service ownership cannot be proven without a lookup: nothing kept, confirmation reset.
  assert.equal(moved?.serviceMappings, undefined);
  assert.equal(moved?.serviceConfirmedByUser, false);
  assert.equal(moved?.needsResync, true);
});

test('a REST move without stored services still needs a re-sync and resets confirmation', async () => {
  const id = ids();
  await seed(id.old, mapped, { serviceConfirmedByUser: true });

  const results = await service([device(id.live)], liveEntities(id.live), { transport: 'rest' }).reconcile();

  assert.equal(results[0]?.needsResync, true);
  const moved = deviceMappingStorage.getMapping(id.live);
  assert.equal(moved?.esphomeNodeName, NODE);
  assert.equal(moved?.serviceConfirmedByUser, false);
  assert.equal(moved?.needsResync, true);
});

test('a WebSocket move whose service lookups fail clears every service and needs a re-sync', async () => {
  const id = ids();
  await seed(id.old, mapped, { serviceMappings: { ...firmwareServices }, serviceConfirmedByUser: true });

  const results = await service([device(id.live)], liveEntities(id.live), { transport: 'websocket-failing' }).reconcile();

  assert.equal(results[0]?.status, 'moved');
  assert.equal(results[0]?.needsResync, true);
  const moved = deviceMappingStorage.getMapping(id.live);
  assert.equal(moved?.esphomeNodeName, NODE);
  assert.equal(moved?.mappings.presence, mapped.presence);
  assert.equal(moved?.serviceMappings, undefined);
  assert.equal(moved?.serviceConfirmedByUser, false);
  assert.equal(moved?.needsResync, true);
});

test('a WebSocket move resolves the target services and keeps confirmation when they are unchanged', async () => {
  const id = ids();
  await seed(id.old, mapped, { serviceMappings: { ...firmwareServices }, serviceConfirmedByUser: true });

  const results = await service([device(id.live)], liveEntities(id.live)).reconcile();

  assert.equal(results[0]?.needsResync, false);
  const moved = deviceMappingStorage.getMapping(id.live);
  assert.equal(moved?.esphomeNodeName, NODE);
  assert.deepEqual(moved?.serviceMappings, firmwareServices);
  assert.equal(moved?.serviceConfirmedByUser, true);
  assert.equal(moved?.needsResync, undefined);
});

test('over REST, services named after a different node than the target are still dropped', async () => {
  const id = ids();
  await seed(id.old, mapped, { serviceMappings: { getBuildFlags: `esphome.${NODE}_get_build_flags` } });
  const other = device(id.other, { identifiers: [['esphome', 'other-node']] });

  const result = await service([device(id.live), other], liveEntities(id.live), { transport: 'rest' }).reassign(
    id.old,
    id.other
  );

  const moved = deviceMappingStorage.getMapping(id.other);
  assert.equal(moved?.esphomeNodeName, 'other-node');
  assert.equal(moved?.serviceMappings, undefined);
  assert.equal(result.needsResync, true);
});

test('over REST, a target without an ESPHome identifier keeps no services and needs a re-sync', async () => {
  const id = ids();
  await seed(id.old, mapped, {
    serviceMappings: {
      getBuildFlags: `esphome.${NODE}_get_build_flags`,
      setUpdateManifest: `esphome.${NODE}_set_update_manifest`,
    },
    serviceConfirmedByUser: true,
  });
  // Eligible through its ESPHome config entry only: no ['esphome', node] identifier.
  const configEntryOnly = device(id.live, { identifiers: [] });

  const results = await service([configEntryOnly], liveEntities(id.live), { transport: 'rest' }).reconcile();

  assert.equal(results[0]?.status, 'moved');
  assert.equal(results[0]?.needsResync, true);
  const moved = deviceMappingStorage.getMapping(id.live);
  assert.equal(moved?.serviceMappings, undefined);
  assert.equal(moved?.esphomeNodeName, undefined);
  assert.equal(moved?.serviceConfirmedByUser, false);
  assert.equal(moved?.needsResync, true);
});

test('rooms.json and zone-backups.json are copied before a move changes anything', async () => {
  const id = ids();
  await seed(id.old, mapped);
  const dataDir = process.env.DATA_DIR as string;
  const roomsBefore = fs.readFileSync(path.join(dataDir, 'rooms.json'), 'utf-8');
  const backupsBefore = fs.readFileSync(path.join(dataDir, 'zone-backups.json'), 'utf-8');
  const calls: string[] = [];
  const stores: ReassignmentStores = {
    ...defaultReassignmentStores,
    saveMapping: (m) => {
      calls.push('saveMapping');
      return defaultReassignmentStores.saveMapping(m);
    },
    rekeyBackups: (a, b) => {
      calls.push('rekeyBackups');
      return defaultReassignmentStores.rekeyBackups(a, b);
    },
    backupDataFiles: () => {
      calls.push('backupDataFiles');
      return defaultReassignmentStores.backupDataFiles();
    },
  };

  const result = await service([device(id.live)], liveEntities(id.live), { stores }).reassign(id.old, id.live);

  assert.equal(calls[0], 'backupDataFiles', 'copies are taken before the first write');
  assert.equal(result.dataFileBackups?.length, 2);
  const roomsCopy = result.dataFileBackups?.find((name) => name.startsWith('rooms.json.pre-reassign-'));
  const backupsCopy = result.dataFileBackups?.find((name) => name.startsWith('zone-backups.json.pre-reassign-'));
  assert.ok(roomsCopy && backupsCopy);
  // The copies hold the data as it was before the move.
  assert.equal(fs.readFileSync(path.join(dataDir, roomsCopy), 'utf-8'), roomsBefore);
  assert.equal(fs.readFileSync(path.join(dataDir, backupsCopy), 'utf-8'), backupsBefore);
  assert.equal(zoneBackupStorage.getBackup(`backup-${id.old}`)?.deviceId, id.live);
});

test('a move does not start when the safety copy fails', async () => {
  const id = ids();
  await seed(id.old, mapped);
  const stores: ReassignmentStores = {
    ...defaultReassignmentStores,
    backupDataFiles: () => {
      throw new Error('disk full');
    },
  };

  await assert.rejects(service([device(id.live)], liveEntities(id.live), { stores }).reassign(id.old, id.live), /disk full/);
  assert.equal(deviceMappingStorage.getMapping(id.old)?.pendingReassignTo, undefined);
  assert.equal(deviceMappingStorage.getMapping(id.live), null);
  assert.equal(zoneBackupStorage.getBackup(`backup-${id.old}`)?.deviceId, id.old);
});

test('backupDataFilesBeforeReassign skips missing files and never overwrites an earlier copy', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reassign-copy-'));
  fs.writeFileSync(path.join(dir, 'rooms.json'), '[1]');
  const at = new Date('2026-12-13T10:00:00.000Z');
  const first = backupDataFilesBeforeReassign(dir, undefined, at);
  const second = backupDataFilesBeforeReassign(dir, undefined, at);
  assert.deepEqual(first, ['rooms.json.pre-reassign-2026-12-13T10-00-00-000Z']);
  assert.deepEqual(second, ['rooms.json.pre-reassign-2026-12-13T10-00-00-000Z-1']);
  assert.equal(fs.readFileSync(path.join(dir, second[0]), 'utf-8'), '[1]');
});

test("another device's actions listed for the destination by get_services_for_target are never chosen", async () => {
  const id = ids();
  await seed(id.old, mapped);

  await service([device(id.live)], liveEntities(id.live), {
    forTarget: nodeServices('lite_other'),
    services: nodeServices('lite_other'),
  }).reconcile();

  const moved = deviceMappingStorage.getMapping(id.live);
  assert.equal(moved?.serviceMappings, undefined);
});

test("when get_services_for_target lists both, only the destination node's actions are chosen", async () => {
  const id = ids();
  await seed(id.old, mapped);

  await service([device(id.live)], liveEntities(id.live), {
    forTarget: [...nodeServices('lite_other'), ...nodeServices(NODE)],
    services: [],
  }).reconcile();

  const moved = deviceMappingStorage.getMapping(id.live);
  assert.equal(moved?.serviceMappings?.getBuildFlags, `esphome.${NODE}_get_build_flags`);
  assert.equal(moved?.serviceMappings?.setUpdateManifest, `esphome.${NODE}_set_update_manifest`);
});

test('services named with the underscore spelling of a hyphenated node name resolve for the destination', async () => {
  const id = ids();
  await seed(id.old, mapped);
  const underscored = NODE.replace(/-/g, '_');

  await service([device(id.live)], liveEntities(id.live), { services: nodeServices(underscored) }).reconcile();

  const moved = deviceMappingStorage.getMapping(id.live);
  assert.equal(moved?.serviceMappings?.getBuildFlags, `esphome.${underscored}_get_build_flags`);
  assert.equal(moved?.serviceMappings?.setUpdateManifest, `esphome.${underscored}_set_update_manifest`);
  assert.equal(moved?.esphomeNodeName, NODE);
});

/** Real stores, except that `name` throws the first time it is called for `oldId`. */
const failingOnce = (name: keyof ReassignmentStores, oldId: string, before?: () => void): ReassignmentStores => {
  let failed = false;
  const original = defaultReassignmentStores[name] as (...args: unknown[]) => unknown;
  return {
    ...defaultReassignmentStores,
    [name]: (...args: unknown[]) => {
      if (!failed && args[0] === oldId) {
        failed = true;
        before?.();
        throw new Error(`injected failure in ${String(name)}`);
      }
      return original(...args);
    },
  } as ReassignmentStores;
};

test('an interrupted move cannot be redirected and a retry of the original target completes', async () => {
  const id = ids();
  await seed(id.old, mapped);
  const devices = [device(id.live), device(id.other, { identifiers: [['esphome', 'other-node']] })];
  const stores = failingOnce('rekeyRooms', id.old);

  // Backups move, then rooms fail.
  await assert.rejects(service(devices, liveEntities(id.live), { stores }).reassign(id.old, id.live), /injected/);
  assert.equal(zoneBackupStorage.getBackup(`backup-${id.old}`)?.deviceId, id.live);
  assert.equal(storage.getRoom(`room-${id.old}`)?.deviceId, id.old);
  assert.equal(deviceMappingStorage.getMapping(id.old)?.pendingReassignTo, id.live);

  // A different destination is refused while the move is pending.
  await assert.rejects(service(devices, liveEntities(id.live)).reassign(id.old, id.other), (err: Error & { code?: string }) => {
    assert.equal(err.code, 'REASSIGN_PENDING');
    return true;
  });
  assert.equal(deviceMappingStorage.getMapping(id.other), null);

  // Retrying the original destination finishes the move.
  const result = await service(devices, liveEntities(id.live)).reassign(id.old, id.live);
  assert.equal(result.status, 'moved');
  assert.equal(storage.getRoom(`room-${id.old}`)?.deviceId, id.live);
  assert.equal(deviceApiStorage.get(id.live).host, 'epl.local');
  assert.equal(deviceMappingStorage.getMapping(id.old), null);
});

test('a destination recorded only as reassignedFrom also blocks other targets', async () => {
  const id = ids();
  await seed(id.old, mapped);
  await deviceMappingStorage.saveMapping(mapping(id.live, mapped, { reassignedFrom: id.old }));
  const devices = [device(id.live), device(id.other)];

  await assert.rejects(service(devices, liveEntities(id.live)).reassign(id.old, id.other), (err: Error & { code?: string }) => {
    assert.equal(err.code, 'REASSIGN_PENDING');
    return true;
  });
});

test('automatic reconcile resumes an interrupted move to its journaled destination', async () => {
  const id = ids();
  await seed(id.old, mapped);
  const stores = failingOnce('rekeyDeviceApi', id.old);
  await service([device(id.live)], liveEntities(id.live), { stores }).reconcile();
  assert.equal(deviceMappingStorage.getMapping(id.old)?.pendingReassignTo, id.live);

  const results = await service([device(id.live)], liveEntities(id.live)).reconcile();

  assert.equal(results[0]?.newDeviceId, id.live);
  assert.equal(deviceApiStorage.get(id.live).host, 'epl.local');
  assert.equal(deviceMappingStorage.getMapping(id.old), null);
});

test('firmware folder moved but index not saved: a retry leaves the cached firmware readable', async () => {
  const id = ids();
  await seed(id.old, mapped);
  const base = firmwareStorage.getBaseCacheDir();
  const token = `tok${id.old}`;
  const dir = path.join(base, id.old, token);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'manifest.json'), '{"builds":[]}');
  fs.writeFileSync(path.join(dir, 'firmware.bin'), 'bin');
  firmwareStorage.saveCacheEntry({
    deviceId: id.old,
    token,
    version: '1.4.2',
    manifestPath: path.join(dir, 'manifest.json'),
    binaryPaths: [path.join(dir, 'firmware.bin')],
    originalManifestUrl: 'https://example.invalid/manifest.json',
    cachedAt: Date.now(),
  });
  // Crash between moving the folder and writing the index.
  const stores = failingOnce('rekeyFirmwareCache', id.old, () => {
    fs.mkdirSync(path.join(base, id.live), { recursive: true });
    fs.renameSync(dir, path.join(base, id.live, token));
  });
  await assert.rejects(service([device(id.live)], liveEntities(id.live), { stores }).reassign(id.old, id.live), /injected/);
  assert.equal(firmwareStorage.getCacheEntry(id.old, token)?.manifestPath, path.join(dir, 'manifest.json'));

  await service([device(id.live)], liveEntities(id.live)).reassign(id.old, id.live);

  const entry = firmwareStorage.getCacheEntry(id.live, token);
  assert.ok(entry, 'entry re-keyed');
  assert.ok(fs.existsSync(entry.manifestPath), 'manifest readable');
  assert.ok(entry.binaryPaths.every((p) => fs.existsSync(p)), 'binaries readable');
});

// New-format ESPHome unique_ids ("<mac>/0/<type>/Display Name"), as entity discovery handles them.
const UMAC = 'a1b2c3d4e5f6';

test('unique_ids are recognised across ESPHome formats only for the same sensor and entity type', () => {
  const modern = `${UMAC}/0/text_info/Polygon Zone 2`;
  assert.equal(sameEsphomeUniqueId(modern, modern), true);
  assert.equal(sameEsphomeUniqueId(`${UMAC}-text_info-polygon_zone_2`, modern), true);
  assert.equal(sameEsphomeUniqueId(modern, `${UMAC}/0/text_info/Polygon Zone 1`), false);
  assert.equal(sameEsphomeUniqueId(modern, `ffffffffffff/0/text_info/Polygon Zone 2`), false);
  assert.equal(sameEsphomeUniqueId(modern, `${UMAC}/0/number/Polygon Zone 2`), false);
  assert.equal(sameEsphomeUniqueId(`${UMAC}-text_info-polygon_zone_2`, `${UMAC}-text_info-polygon_zone_3`), false);
  // A "/" inside the display name does not shift the type and name.
  assert.equal(sameEsphomeUniqueId(`${UMAC}/0/sensor/Zone 1/2 Distance`, `${UMAC}/0/number/Zone 1/2 Distance`), false);
  assert.equal(sameEsphomeUniqueId(`${UMAC}/0/sensor/Zone 1/2 Distance`, `${UMAC}-sensor-zone_1_2_distance`), true);
  // ESPHome sub-devices are separate devices; old-format ids only exist for index 0.
  assert.equal(sameEsphomeUniqueId(`${UMAC}/0/sensor/Distance`, `${UMAC}/1/sensor/Distance`), false);
  assert.equal(sameEsphomeUniqueId(`${UMAC}/1/sensor/Distance`, `${UMAC}-sensor-distance`), false);
  // MAC separators do not matter.
  assert.equal(sameEsphomeUniqueId('A1:B2:C3:D4:E5:F6/0/sensor/Distance', `${UMAC}-sensor-distance`), true);
});

test('a stale entity still holding the old-format id does not hide the target entity with the new-format id', () => {
  const result = rebuildEntityReferences(
    {
      mappings: { polygonZone2: 'text.epl_polygon_zone_2' },
      entityUniqueIds: { 'text.epl_polygon_zone_2': `${UMAC}-text_info-polygon_zone_2` },
    },
    'target',
    [
      entity('text.epl_polygon_zone_2', null, `${UMAC}-text_info-polygon_zone_2`),
      entity('text.sofa_area', 'target', `${UMAC}/0/text_info/Polygon Zone 2`),
    ]
  );
  assert.equal(result.mappings.polygonZone2, 'text.sofa_area');
});

test('an entity_id reused by a different entity is not kept; the stored unique_id wins', () => {
  const result = rebuildEntityReferences(
    {
      mappings: { presence: 'binary_sensor.x_occupancy' },
      entityUniqueIds: { 'binary_sensor.x_occupancy': `${UMAC}/0/binary_sensor/Occupancy` },
    },
    'target',
    [
      entity('binary_sensor.x_occupancy', 'target', `${UMAC}/0/binary_sensor/PIR`),
      entity('binary_sensor.x_presence_renamed', 'target', `${UMAC}/0/binary_sensor/Occupancy`),
    ]
  );
  assert.equal(result.mappings.presence, 'binary_sensor.x_presence_renamed');
});

test('a renamed entity with a new-format unique_id is moved and rewritten to its current entity_id', async () => {
  const id = ids();
  const stored = { presence: 'binary_sensor.epl_occupancy', polygonZone2: 'text.epl_polygon_zone_2' };
  await seed(id.old, stored, {
    entityUniqueIds: {
      'binary_sensor.epl_occupancy': `${UMAC}/0/binary_sensor/Occupancy`,
      // Stored before ESPHome switched this entity to the new unique_id format.
      'text.epl_polygon_zone_2': `${UMAC}-text_info-polygon_zone_2`,
    },
  });
  const registry = [
    entity('binary_sensor.esszimmer_presence', id.live, `${UMAC}/0/binary_sensor/Occupancy`),
    entity('text.sofa_area', id.live, `${UMAC}/0/text_info/Polygon Zone 2`),
  ];

  const results = await service([device(id.live)], registry).reconcile();

  assert.equal(results[0]?.newDeviceId, id.live);
  assert.equal(results[0]?.needsResync, false);
  const moved = deviceMappingStorage.getMapping(id.live);
  assert.equal(moved?.mappings.presence, 'binary_sensor.esszimmer_presence');
  assert.equal(moved?.mappings.polygonZone2, 'text.sofa_area');
  assert.equal(moved?.entityUniqueIds?.['text.sofa_area'], `${UMAC}/0/text_info/Polygon Zone 2`);
  assert.equal(deviceEntityService.getEntityId(id.live, 'polygonZone2'), 'text.sofa_area');
});

test('entry-zone and entry/exit keys follow the same ownership rule as every other key', () => {
  const source = {
    mappings: {
      entry1BeginX: 'number.epl_entry_zone_1_begin_x',
      polygonEntry1: 'text.epl_polygon_entry_1',
      entryExitEnabled: 'switch.other_entry_exit_enabled',
    },
    entityUniqueIds: { 'text.epl_polygon_entry_1': `${UMAC}/0/text_info/Polygon Entry 1` },
  };
  const result = rebuildEntityReferences(source, 'target', [
    entity('number.epl_entry_zone_1_begin_x', 'target'),
    entity('text.hall_entry', 'target', `${UMAC}/0/text_info/Polygon Entry 1`),
    entity('switch.other_entry_exit_enabled', 'another-sensor'),
  ]);

  assert.equal(result.mappings.entry1BeginX, 'number.epl_entry_zone_1_begin_x');
  assert.equal(result.mappings.polygonEntry1, 'text.hall_entry');
  assert.equal(result.mappings.entryExitEnabled, undefined);
  assert.deepEqual(result.clearedKeys, ['entryExitEnabled']);
});

test('a record that kept the old id but is not ESPHome is treated as vanished', async () => {
  const id = ids();
  await seed(id.old, mapped);

  const results = await service(
    [device(id.old, { identifiers: [], config_entries: ['nmap-entry'] }), device(id.live)],
    [entity('device_tracker.epl', id.old), ...liveEntities(id.live)]
  ).reconcile();

  assert.equal(results[0]?.newDeviceId, id.live);
});

test('reassignment is idempotent and resumes an interrupted move', async () => {
  const id = ids();
  await seed(id.old, mapped);
  const svc = service([device(id.live)], liveEntities(id.live));
  assert.equal((await svc.reconcile()).length, 1);
  assert.deepEqual(await svc.reconcile(), []);

  // Interrupted after the new mapping was written but before the old one was archived.
  const again = ids();
  await seed(again.old, mapped);
  await deviceMappingStorage.saveMapping(mapping(again.live, mapped, { reassignedFrom: again.old }));
  const resumed = await service([device(again.live)], liveEntities(again.live)).reconcile();
  assert.equal(resumed[0]?.status, 'moved');
  assert.equal(deviceMappingStorage.getMapping(again.old), null);
  assert.equal(zoneBackupStorage.getBackup(`backup-${again.old}`)?.deviceId, again.live);
});

test('no automatic move with two candidates', async () => {
  const id = ids();
  await seed(id.old, { presence: 'binary_sensor.epl_occupancy' }, {
    entityUniqueIds: { 'binary_sensor.epl_occupancy': 'shared-unique' },
  });

  const results = await service(
    [device(id.live), device(id.other)],
    [entity('binary_sensor.a', id.live, 'shared-unique'), entity('binary_sensor.b', id.other, 'shared-unique')]
  ).reconcile();

  assert.deepEqual(results, []);
  assert.ok(deviceMappingStorage.getMapping(id.old));
});

test('no automatic move when the target already has a mapping, which is left untouched', async () => {
  const id = ids();
  await seed(id.old, mapped);
  await deviceMappingStorage.saveMapping(mapping(id.live, { presence: 'binary_sensor.other' }));

  const results = await service([device(id.live)], liveEntities(id.live)).reconcile();

  assert.deepEqual(results, []);
  const target = deviceMappingStorage.getMapping(id.live);
  assert.equal(target?.mappings.presence, 'binary_sensor.other');
  assert.equal(target?.reassignedFrom, undefined);
  assert.ok(deviceMappingStorage.getMapping(id.old));
});

test('no move on a name or node-name match alone', async () => {
  const id = ids();
  await seed(id.old, mapped);

  // Same name and node name, but none of the mapped entities exist any more.
  const results = await service([device(id.live)], [entity('sensor.unrelated', id.live)]).reconcile();

  assert.deepEqual(results, []);
  assert.ok(deviceMappingStorage.getMapping(id.old));
});

test('never moves to a record that is not ESPHome', async () => {
  const id = ids();
  await seed(id.old, mapped);

  const results = await service(
    [device(id.nmap, { identifiers: [], config_entries: ['nmap-entry'] }), device(id.live)],
    [entity('binary_sensor.epl_occupancy', id.nmap), entity('sensor.epl_temperature', id.nmap), entity('sensor.x', id.live)]
  ).reconcile();

  assert.deepEqual(results, []);
  assert.ok(deviceMappingStorage.getMapping(id.old));
});

test('no move on an incomplete device or entity registry read', async () => {
  const id = ids();
  await seed(id.old, mapped);

  assert.deepEqual(await service([device(id.live)], liveEntities(id.live), { devicesComplete: false }).reconcile(), []);
  assert.deepEqual(await service([device(id.live)], liveEntities(id.live), { entitiesComplete: false }).reconcile(), []);
  assert.ok(deviceMappingStorage.getMapping(id.old));
});

test('diagnostics expose suggestedDeviceId when the move is blocked', async () => {
  const id = ids();
  await seed(id.old, mapped);
  await deviceMappingStorage.saveMapping(mapping(id.live, { presence: 'binary_sensor.other' }));
  const svc = service([device(id.live)], liveEntities(id.live));

  const info = await svc.diagnosticsInfo();
  const result = diagnoseMappings({
    mappings: [deviceMappingStorage.getMapping(id.old) as DeviceMapping],
    registry: liveEntities(id.live),
    devices: [device(id.live)],
    reassignments: info,
  });

  assert.equal(result.devices[0].suggestedDeviceId, id.live);
  assert.equal(result.devices[0].reassignment?.blockedReason, 'target_has_mapping');
  assert.equal(result.devices[0].reassignment?.orphan, 'device_missing');
});

const withRouter = async (svc: InstanceType<typeof DeviceReassignmentService>, fn: (base: string) => Promise<void>) => {
  const app = express();
  app.use(express.json());
  app.use(
    '/api/debug',
    createDebugRouter({
      config: { ha: { mode: 'standalone', baseUrl: 'http://127.0.0.1:1/api', token: 'x' } } as never,
      session: {} as never,
      reassignment: svc,
    })
  );
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  try {
    await fn(`http://127.0.0.1:${port}/api/debug`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
};

const post = (url: string, body: unknown) =>
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

test('Reassign route moves an orphan to the device the user confirms', async () => {
  const id = ids();
  await seed(id.old, { presence: 'binary_sensor.epl_occupancy' }, {
    entityUniqueIds: { 'binary_sensor.epl_occupancy': 'shared-unique' },
  });
  const svc = service(
    [device(id.live), device(id.other), device(id.nmap, { identifiers: [], config_entries: ['nmap-entry'] })],
    [entity('binary_sensor.a', id.live, 'shared-unique'), entity('binary_sensor.b', id.other, 'shared-unique')]
  );

  await withRouter(svc, async (base) => {
    const missing = await post(`${base}/mappings/${id.old}/reassign`, {});
    assert.equal(missing.status, 400);

    const notEsphome = await post(`${base}/mappings/${id.old}/reassign`, { targetDeviceId: id.nmap });
    assert.equal(notEsphome.status, 409);
    assert.equal(((await notEsphome.json()) as { code: string }).code, 'TARGET_NOT_ELIGIBLE');

    const moved = await post(`${base}/mappings/${id.old}/reassign`, { targetDeviceId: id.other });
    assert.equal(moved.status, 200);
    assert.equal(((await moved.json()) as { status: string }).status, 'moved');
  });

  assert.equal(deviceMappingStorage.getMapping(id.other)?.reassignedFrom, id.old);
  assert.equal(storage.getRoom(`room-${id.old}`)?.deviceId, id.other);
});

test('Reassign route refuses a target that already has a mapping and a device that still exists', async () => {
  const id = ids();
  await seed(id.old, mapped);
  await deviceMappingStorage.saveMapping(mapping(id.live, { presence: 'binary_sensor.other' }));
  await deviceMappingStorage.saveMapping(mapping(id.other, mapped));
  const svc = service([device(id.live), device(id.other)], liveEntities(id.live));

  await withRouter(svc, async (base) => {
    const taken = await post(`${base}/mappings/${id.old}/reassign`, { targetDeviceId: id.live });
    assert.equal(taken.status, 409);
    assert.equal(((await taken.json()) as { code: string }).code, 'TARGET_HAS_MAPPING');

    const live = await post(`${base}/mappings/${id.other}/reassign`, { targetDeviceId: id.live });
    assert.equal(live.status, 409);
    assert.equal(((await live.json()) as { code: string }).code, 'NOT_ORPHANED');
  });
});
