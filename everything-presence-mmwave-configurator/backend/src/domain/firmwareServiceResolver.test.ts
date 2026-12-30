import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { AddressInfo } from 'node:net';
import type { DeviceRegistryEntry } from '../ha/readTransport';
import type { EntityRegistryEntry } from '../ha/types';
import type { DeviceMapping } from '../config/deviceMappingStorage';

// Storage modules read DATA_DIR at import time, so load them lazily.
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'firmware-service-resolver-'));

/* eslint-disable @typescript-eslint/no-var-requires */
const { FirmwareServiceResolver } = require('./firmwareServiceResolver') as typeof import('./firmwareServiceResolver');
const { FirmwareService } = require('./firmwareService') as typeof import('./firmwareService');
const { deviceMappingStorage } = require('../config/deviceMappingStorage') as typeof import('../config/deviceMappingStorage');
const { firmwareServiceStorage } = require('../config/firmwareServiceStorage') as typeof import('../config/firmwareServiceStorage');
const { createFirmwareRouter } = require('../routes/firmware') as typeof import('../routes/firmware');
const express = require('express') as typeof import('express');

test.beforeEach(() => {
  const dir = deviceMappingStorage.getDevicesDirectory();
  if (fs.existsSync(dir)) {
    for (const file of fs.readdirSync(dir)) {
      if (file.endsWith('.json')) fs.unlinkSync(path.join(dir, file));
    }
  }
  const store = firmwareServiceStorage.getFilePath();
  if (fs.existsSync(store)) fs.unlinkSync(store);
});

const device = (id: string, node: string | null, overrides: Partial<DeviceRegistryEntry> = {}): DeviceRegistryEntry => ({
  id,
  name: `Everything Presence Lite ${id}`,
  name_by_user: null,
  manufacturer: 'Everything Smart Technology',
  model: 'Everything Presence Lite',
  sw_version: '1.4.2',
  hw_version: null,
  serial_number: null,
  area_id: null,
  disabled_by: null,
  config_entries: ['esphome-entry'],
  identifiers: node ? [['esphome', node]] : [],
  ...overrides,
});

const entity = (entityId: string, deviceId: string): EntityRegistryEntry =>
  ({ entity_id: entityId, device_id: deviceId, platform: 'esphome' }) as EntityRegistryEntry;

interface FakeHa {
  devices: DeviceRegistryEntry[];
  entities?: EntityRegistryEntry[];
  /** Services HA lists per device id. */
  forTarget?: Record<string, string[]>;
  esphome?: string[];
  /** Whether the entity-registry read is authoritative (default true). */
  registryComplete?: boolean;
}

const transport = (ha: FakeHa) => {
  const calls = { serviceLookups: 0 };
  return {
    calls,
    listDevices: async () => ha.devices,
    listEntityRegistryDetailed: async () => ({ entries: ha.entities ?? [], complete: ha.registryComplete ?? true }),
    getServicesForTarget: async (target: { device_id?: string[] }) => {
      calls.serviceLookups += 1;
      return ha.forTarget?.[target.device_id?.[0] ?? ''] ?? [];
    },
    getServicesByDomain: async (domain: string) => {
      calls.serviceLookups += 1;
      return domain === 'esphome' ? ha.esphome ?? [] : [];
    },
  };
};

const esphomeEntries = { getEsphomeEntryIds: async () => new Set(['esphome-entry']) };

const mapping = (deviceId: string, overrides: Partial<DeviceMapping> = {}): DeviceMapping => ({
  deviceId,
  profileId: 'everything_presence_lite',
  deviceName: 'Lounge Lite',
  discoveredAt: '2026-01-01T00:00:00.000Z',
  lastUpdated: '2026-01-01T00:00:00.000Z',
  confirmedByUser: true,
  autoMatchedCount: 2,
  manuallyMappedCount: 0,
  mappings: { presence: 'binary_sensor.lounge_occupancy', mmwave: 'binary_sensor.lounge_mmwave' },
  unmappedEntities: [],
  ...overrides,
});

test('device with no mapping: resolves by its own node name and saves outside device mappings', async () => {
  const ha = transport({
    devices: [device('dev-a', 'lite_a')],
    entities: [entity('binary_sensor.a_occupancy', 'dev-a')],
    esphome: ['esphome.lite_a_get_build_flags', 'esphome.lite_a_set_update_manifest'],
  });
  const resolver = new FirmwareServiceResolver({ readTransport: ha, esphomeEntries });

  const result = await resolver.resolve('dev-a');
  assert.equal(result.ok, true);
  assert.equal(result.code, undefined);
  assert.deepEqual(result.services, {
    getBuildFlags: 'esphome.lite_a_get_build_flags',
    setUpdateManifest: 'esphome.lite_a_set_update_manifest',
  });
  assert.equal(result.storedIn, 'firmwareServiceStore');
  // No mapping file is created: the device must not start to look configured.
  assert.equal(deviceMappingStorage.hasMapping('dev-a'), false);
  assert.deepEqual(firmwareServiceStorage.get('dev-a')?.serviceMappings, result.services);

  // Saved services that match the node are reused without looking services up again.
  const before = ha.calls.serviceLookups;
  const again = await resolver.resolve('dev-a');
  assert.equal(again.ok, true);
  assert.equal(again.services.getBuildFlags, 'esphome.lite_a_get_build_flags');
  assert.equal(ha.calls.serviceLookups, before);
});

test('mapping with empty serviceMappings: merges services found for the device id, keeping everything else', async () => {
  await deviceMappingStorage.saveMapping(
    mapping('dev-b', { serviceMappings: {}, serviceConfirmedByUser: false, zoneLabels: { 'Zone 1': 'Bed' } })
  );
  const ha = transport({
    devices: [device('dev-b', 'lite_b')],
    entities: [entity('binary_sensor.lounge_occupancy', 'dev-b')],
    forTarget: { 'dev-b': ['esphome.lite_b_get_build_flags', 'esphome.lite_b_set_update_manifest'] },
  });
  const resolver = new FirmwareServiceResolver({ readTransport: ha, esphomeEntries });
  const before = deviceMappingStorage.getMapping('dev-b');

  const result = await resolver.resolve('dev-b');
  assert.equal(result.ok, true);
  assert.equal(result.storedIn, 'mapping');
  assert.deepEqual(result.resolvedKeys, ['getBuildFlags', 'setUpdateManifest']);

  const saved = deviceMappingStorage.getMapping('dev-b');
  assert.ok(saved);
  assert.deepEqual(saved.serviceMappings, {
    getBuildFlags: 'esphome.lite_b_get_build_flags',
    setUpdateManifest: 'esphome.lite_b_set_update_manifest',
  });
  assert.deepEqual(saved.mappings, before?.mappings);
  assert.equal(saved.mappings.presence, 'binary_sensor.lounge_occupancy');
  assert.equal(saved.confirmedByUser, true);
  assert.equal(saved.serviceConfirmedByUser, false);
  assert.deepEqual(saved.zoneLabels, { 'Zone 1': 'Bed' });
  assert.equal(firmwareServiceStorage.get('dev-b'), null);
});

test('only missing keys are added: a saved (user-confirmed) service is never replaced', async () => {
  await deviceMappingStorage.saveMapping(
    mapping('dev-c', {
      serviceMappings: { getBuildFlags: 'esphome.custom_get_build_flags' },
      serviceConfirmedByUser: true,
    })
  );
  const ha = transport({
    devices: [device('dev-c', 'lite_c')],
    entities: [entity('binary_sensor.lounge_occupancy', 'dev-c')],
    esphome: ['esphome.lite_c_get_build_flags', 'esphome.lite_c_set_update_manifest'],
  });
  const result = await new FirmwareServiceResolver({ readTransport: ha, esphomeEntries }).resolve('dev-c');
  assert.deepEqual(result.resolvedKeys, ['setUpdateManifest']);
  const saved = deviceMappingStorage.getMapping('dev-c');
  assert.deepEqual(saved?.serviceMappings, {
    getBuildFlags: 'esphome.custom_get_build_flags',
    setUpdateManifest: 'esphome.lite_c_set_update_manifest',
  });
  assert.equal(saved?.serviceConfirmedByUser, true);
});

test("another device's services are never chosen", async () => {
  const ha = transport({
    devices: [device('dev-d', 'lite_d'), device('dev-other', 'lite_other')],
    entities: [entity('binary_sensor.d_occupancy', 'dev-d'), entity('binary_sensor.o_occupancy', 'dev-other')],
    forTarget: { 'dev-other': ['esphome.lite_other_get_build_flags', 'esphome.lite_other_set_update_manifest'] },
    esphome: ['esphome.lite_other_get_build_flags', 'esphome.lite_other_set_update_manifest'],
  });
  const result = await new FirmwareServiceResolver({ readTransport: ha, esphomeEntries }).resolve('dev-d');
  assert.equal(result.ok, false);
  assert.equal(result.code, 'SERVICES_NOT_FOUND');
  assert.match(result.message ?? '', /get_build_flags/);
  assert.deepEqual(result.services, {});
  assert.equal(firmwareServiceStorage.get('dev-d'), null);
  assert.equal(deviceMappingStorage.hasMapping('dev-d'), false);
});

test("get_services_for_target listing only another device's actions: nothing is chosen", async () => {
  const ha = transport({
    devices: [device('dev-s', 'lite_s'), device('dev-other-s', 'lite_other')],
    entities: [entity('binary_sensor.s', 'dev-s'), entity('binary_sensor.other_s', 'dev-other-s')],
    forTarget: { 'dev-s': ['esphome.lite_other_get_build_flags', 'esphome.lite_other_set_update_manifest'] },
    esphome: ['esphome.lite_other_get_build_flags', 'esphome.lite_other_set_update_manifest'],
  });
  const result = await new FirmwareServiceResolver({ readTransport: ha, esphomeEntries }).resolve('dev-s');
  assert.equal(result.ok, false);
  assert.deepEqual(result.services, {});
  assert.equal(result.code, 'SERVICES_NOT_FOUND');
  assert.equal(firmwareServiceStorage.get('dev-s'), null);
});

test("get_services_for_target listing this and another device's actions: only this node's are chosen", async () => {
  const ha = transport({
    devices: [device('dev-t', 'lite_t'), device('dev-other-t', 'lite_other')],
    entities: [entity('binary_sensor.t', 'dev-t')],
    forTarget: {
      'dev-t': [
        'esphome.lite_other_get_build_flags',
        'esphome.lite_other_set_update_manifest',
        'esphome.lite_t_get_build_flags',
        'esphome.lite_t_set_update_manifest',
      ],
    },
  });
  const result = await new FirmwareServiceResolver({ readTransport: ha, esphomeEntries }).resolve('dev-t');
  assert.equal(result.ok, true);
  assert.deepEqual(result.services, {
    getBuildFlags: 'esphome.lite_t_get_build_flags',
    setUpdateManifest: 'esphome.lite_t_set_update_manifest',
  });
});

test('a hyphenated node uses the underscore action listed for the device id', async () => {
  const ha = transport({
    devices: [device('dev-u', 'everything-presence-lite-u1')],
    entities: [entity('binary_sensor.u', 'dev-u')],
    forTarget: {
      'dev-u': ['esphome.everything_presence_lite_u1_get_build_flags', 'esphome.everything_presence_lite_u1_set_update_manifest'],
    },
  });
  const result = await new FirmwareServiceResolver({ readTransport: ha, esphomeEntries }).resolve('dev-u');
  assert.equal(result.ok, true);
  assert.equal(result.services.getBuildFlags, 'esphome.everything_presence_lite_u1_get_build_flags');
});

test('a device without an ESPHome node name gets nothing, even if actions are listed for it', async () => {
  const ha = transport({
    devices: [device('dev-v', null)],
    entities: [entity('binary_sensor.v', 'dev-v')],
    forTarget: { 'dev-v': ['esphome.lite_x_get_build_flags', 'esphome.lite_x_set_update_manifest'] },
  });
  const result = await new FirmwareServiceResolver({ readTransport: ha, esphomeEntries }).resolve('dev-v');
  assert.equal(result.ok, false);
  assert.equal(result.code, 'SERVICES_NOT_FOUND');
});

test("a saved mapping pointing at another node's actions is ignored and re-resolved for this device", async () => {
  await deviceMappingStorage.saveMapping(
    mapping('dev-w', {
      serviceMappings: {
        getBuildFlags: 'esphome.lite_other_get_build_flags',
        setUpdateManifest: 'esphome.lite_other_set_update_manifest',
      },
      serviceConfirmedByUser: false,
    })
  );
  const ha = transport({
    devices: [device('dev-w', 'lite_w'), device('dev-other-w', 'lite_other')],
    entities: [entity('binary_sensor.lounge_occupancy', 'dev-w')],
    esphome: [
      'esphome.lite_other_get_build_flags',
      'esphome.lite_other_set_update_manifest',
      'esphome.lite_w_get_build_flags',
      'esphome.lite_w_set_update_manifest',
    ],
  });
  const resolver = new FirmwareServiceResolver({ readTransport: ha, esphomeEntries });
  const service = new FirmwareService({ config: {} as never, serviceResolver: resolver });
  assert.deepEqual(await service.resolveService('dev-w', 'setUpdateManifest'), {
    key: 'setUpdateManifest',
    domain: 'esphome',
    service: 'lite_w_set_update_manifest',
  });
  assert.deepEqual(deviceMappingStorage.getMapping('dev-w')?.serviceMappings, {
    getBuildFlags: 'esphome.lite_w_get_build_flags',
    setUpdateManifest: 'esphome.lite_w_set_update_manifest',
  });
});

test("a saved wrong-node mapping is never used when this device's actions cannot be found", async () => {
  await deviceMappingStorage.saveMapping(
    mapping('dev-x', { serviceMappings: { getBuildFlags: 'esphome.lite_other_get_build_flags' } })
  );
  firmwareServiceStorage.save('dev-y', { getBuildFlags: 'esphome.lite_other_get_build_flags' });
  const ha = transport({
    devices: [device('dev-x', 'lite_x'), device('dev-y', 'lite_y')],
    entities: [entity('binary_sensor.lounge_occupancy', 'dev-x'), entity('binary_sensor.y', 'dev-y')],
    esphome: ['esphome.lite_other_get_build_flags'],
  });
  const resolver = new FirmwareServiceResolver({ readTransport: ha, esphomeEntries });
  const mapped = await resolver.resolve('dev-x');
  assert.equal(mapped.ok, false);
  assert.deepEqual(mapped.services, {});
  const stored = await resolver.resolve('dev-y');
  assert.equal(stored.ok, false);
  assert.deepEqual(stored.services, {});
  const service = new FirmwareService({ config: {} as never, serviceResolver: resolver });
  assert.equal(await service.resolveService('dev-x', 'getBuildFlags'), null);
});

test('node name with hyphens matches the underscore service name only when that service exists', async () => {
  const ha = transport({
    devices: [device('dev-e', 'everything-presence-lite-e1')],
    entities: [entity('binary_sensor.e_occupancy', 'dev-e')],
    esphome: ['esphome.everything_presence_lite_e1_get_build_flags'],
  });
  const result = await new FirmwareServiceResolver({ readTransport: ha, esphomeEntries }).resolve('dev-e');
  assert.equal(result.ok, true);
  assert.deepEqual(result.services, { getBuildFlags: 'esphome.everything_presence_lite_e1_get_build_flags' });
  // Check can run; install service is still reported missing.
  assert.equal(result.code, 'SERVICES_NOT_FOUND');
  assert.match(result.message ?? '', /set_update_manifest/);
});

test('a non-ESPHome record (e.g. a network scanner) gets no services', async () => {
  const ha = transport({
    devices: [device('dev-f', 'lite_f'), device('nmap-f', null, { config_entries: ['nmap-entry'] })],
    entities: [entity('binary_sensor.f_occupancy', 'dev-f')],
    forTarget: { 'dev-f': ['esphome.lite_f_get_build_flags'] },
    esphome: ['esphome.lite_f_get_build_flags'],
  });
  const result = await new FirmwareServiceResolver({ readTransport: ha, esphomeEntries }).resolve('nmap-f');
  assert.equal(result.ok, false);
  assert.equal(result.code, 'NOT_ESPHOME');
});

test('a stale duplicate entry without entities does not borrow the live device services by node name', async () => {
  const ha = transport({
    devices: [device('live-g', 'lite_g'), device('stale-g', 'lite_g')],
    entities: [entity('binary_sensor.g_occupancy', 'live-g')],
    esphome: ['esphome.lite_g_get_build_flags', 'esphome.lite_g_set_update_manifest'],
  });
  const resolver = new FirmwareServiceResolver({ readTransport: ha, esphomeEntries });
  const stale = await resolver.resolve('stale-g');
  assert.equal(stale.ok, false);
  assert.equal(stale.code, 'SERVICES_NOT_FOUND');
  const live = await resolver.resolve('live-g');
  assert.equal(live.ok, true);
});

test('incomplete registry with duplicates sharing a node name: the stale entry gets nothing by node name', async () => {
  const ha = transport({
    // Hyphen and underscore spellings of the same node count as the same sensor.
    devices: [device('live-m', 'lite-m'), device('stale-m', 'lite_m', { config_entries: ['esphome-entry'] })],
    entities: [],
    registryComplete: false,
    esphome: ['esphome.lite_m_get_build_flags', 'esphome.lite_m_set_update_manifest'],
  });
  const result = await new FirmwareServiceResolver({ readTransport: ha, esphomeEntries }).resolve('stale-m');
  assert.equal(result.ok, false);
  assert.deepEqual(result.services, {});
  assert.equal(result.code, 'HA_UNAVAILABLE');
  assert.match(result.message ?? '', /Try again shortly/);
  assert.equal(firmwareServiceStorage.get('stale-m'), null);
});

test('empty registry with duplicates sharing a node name: the entry is reported as ambiguous', async () => {
  const ha = transport({
    devices: [device('live-n', 'lite_n'), device('stale-n', 'lite_n')],
    entities: [],
    esphome: ['esphome.lite_n_get_build_flags', 'esphome.lite_n_set_update_manifest'],
  });
  const result = await new FirmwareServiceResolver({ readTransport: ha, esphomeEntries }).resolve('stale-n');
  assert.equal(result.ok, false);
  assert.deepEqual(result.services, {});
  assert.equal(result.code, 'SERVICES_NOT_FOUND');
  assert.match(result.message ?? '', /duplicate/);
  assert.match(result.message ?? '', /Re-sync Entities/);
  assert.equal(firmwareServiceStorage.get('stale-n'), null);
});

test('incomplete registry without a duplicate: the node-name lookup still works', async () => {
  const ha = transport({
    devices: [device('dev-o', 'lite_o'), device('dev-other-o', 'lite_other')],
    entities: [],
    registryComplete: false,
    esphome: ['esphome.lite_o_get_build_flags', 'esphome.lite_o_set_update_manifest'],
  });
  const result = await new FirmwareServiceResolver({ readTransport: ha, esphomeEntries }).resolve('dev-o');
  assert.equal(result.ok, true);
  assert.equal(result.code, undefined);
  assert.equal(result.services.getBuildFlags, 'esphome.lite_o_get_build_flags');
});

test('device-target services resolve even when the registry is incomplete and a duplicate exists', async () => {
  const ha = transport({
    devices: [device('live-p', 'lite_p'), device('stale-p', 'lite_p')],
    entities: [],
    registryComplete: false,
    forTarget: { 'live-p': ['esphome.lite_p_get_build_flags', 'esphome.lite_p_set_update_manifest'] },
    esphome: ['esphome.lite_p_get_build_flags', 'esphome.lite_p_set_update_manifest'],
  });
  const resolver = new FirmwareServiceResolver({ readTransport: ha, esphomeEntries });
  const live = await resolver.resolve('live-p');
  assert.equal(live.ok, true);
  assert.equal(live.code, undefined);
  assert.equal(live.services.setUpdateManifest, 'esphome.lite_p_set_update_manifest');
  const stale = await resolver.resolve('stale-p');
  assert.equal(stale.ok, false);
});

test('a moved mapping missing only set_update_manifest gets the firmware message, not re-sync', async () => {
  await deviceMappingStorage.saveMapping(
    mapping('moved-q', {
      reassignedFrom: 'old-q',
      needsResync: true,
      serviceMappings: { getBuildFlags: 'esphome.lite_q_get_build_flags' },
    })
  );
  const ha = transport({
    devices: [device('moved-q', 'lite_q')],
    entities: [entity('binary_sensor.lounge_occupancy', 'moved-q')],
    esphome: ['esphome.lite_q_get_build_flags'],
  });
  const result = await new FirmwareServiceResolver({ readTransport: ha, esphomeEntries }).resolve('moved-q');
  assert.equal(result.ok, true);
  assert.equal(result.code, 'SERVICES_NOT_FOUND');
  assert.match(result.message ?? '', /set_update_manifest/);
  assert.match(result.message ?? '', /^[^]*Update the device firmware[^]*Re-sync Entities/);
});

test('a moved mapping without services: resolved for the new entry, otherwise the user is told to re-sync', async () => {
  await deviceMappingStorage.saveMapping(mapping('moved-h', { reassignedFrom: 'old-h', needsResync: true }));
  const missing = transport({
    devices: [device('moved-h', 'lite_h')],
    entities: [entity('binary_sensor.lounge_occupancy', 'moved-h')],
  });
  const failed = await new FirmwareServiceResolver({ readTransport: missing, esphomeEntries }).resolve('moved-h');
  assert.equal(failed.ok, false);
  assert.equal(failed.code, 'RESYNC_REQUIRED');
  assert.match(failed.message ?? '', /Re-sync Entities/);

  const registered = transport({
    devices: [device('moved-h', 'lite_h')],
    entities: [entity('binary_sensor.lounge_occupancy', 'moved-h')],
    esphome: ['esphome.lite_h_get_build_flags', 'esphome.lite_h_set_update_manifest'],
  });
  const ok = await new FirmwareServiceResolver({ readTransport: registered, esphomeEntries }).resolve('moved-h');
  assert.equal(ok.ok, true);
  const saved = deviceMappingStorage.getMapping('moved-h');
  assert.equal(saved?.serviceMappings?.getBuildFlags, 'esphome.lite_h_get_build_flags');
  // The re-sync flag is about entity references too; on-demand service resolution leaves it alone.
  assert.equal(saved?.needsResync, true);
  assert.equal(saved?.reassignedFrom, 'old-h');
});

test('refresh drops a stale saved entry for a device without a mapping when nothing resolves', async () => {
  firmwareServiceStorage.save('dev-i', { getBuildFlags: 'esphome.gone_get_build_flags' });
  const ha = transport({ devices: [device('dev-i', 'lite_i')], entities: [entity('binary_sensor.i', 'dev-i')] });
  const resolver = new FirmwareServiceResolver({ readTransport: ha, esphomeEntries });
  const result = await resolver.resolve('dev-i', { refresh: true });
  assert.equal(result.ok, false);
  assert.equal(firmwareServiceStorage.get('dev-i'), null);
});

test('without a service lookup (REST transport) the reason is HA_UNAVAILABLE, not missing services', async () => {
  const ha = {
    ...transport({
      devices: [device('dev-r', 'lite_r')],
      entities: [entity('binary_sensor.r', 'dev-r')],
      esphome: ['esphome.lite_r_get_build_flags'],
    }),
    activeTransport: 'rest' as const,
  };
  const result = await new FirmwareServiceResolver({ readTransport: ha, esphomeEntries }).resolve('dev-r');
  assert.equal(result.ok, false);
  assert.equal(result.code, 'HA_UNAVAILABLE');
  assert.equal(firmwareServiceStorage.get('dev-r'), null);
});

test('unknown device and missing Home Assistant connection report a reason', async () => {
  const ha = transport({ devices: [] });
  const notFound = await new FirmwareServiceResolver({ readTransport: ha, esphomeEntries }).resolve('nope');
  assert.equal(notFound.code, 'DEVICE_NOT_FOUND');
  const noHa = await new FirmwareServiceResolver({}).resolve('nope');
  assert.equal(noHa.code, 'HA_UNAVAILABLE');
});

test('FirmwareService.resolveService resolves on demand when the device has no mapping', async () => {
  const ha = transport({
    devices: [device('dev-j', 'lite_j')],
    entities: [entity('binary_sensor.j', 'dev-j')],
    esphome: ['esphome.lite_j_get_build_flags', 'esphome.lite_j_set_update_manifest'],
  });
  const service = new FirmwareService({
    config: {} as never,
    serviceResolver: new FirmwareServiceResolver({ readTransport: ha, esphomeEntries }),
  });
  assert.deepEqual(await service.resolveService('dev-j', 'getBuildFlags'), {
    key: 'getBuildFlags',
    domain: 'esphome',
    service: 'lite_j_get_build_flags',
  });
  assert.deepEqual(await service.resolveService('dev-j', 'setUpdateManifest'), {
    key: 'setUpdateManifest',
    domain: 'esphome',
    service: 'lite_j_set_update_manifest',
  });
  assert.equal(deviceMappingStorage.hasMapping('dev-j'), false);
});

test('POST /api/firmware/:deviceId/services/resolve returns services or the reason', async (t) => {
  const ha = transport({
    devices: [device('dev-k', 'lite_k'), device('dev-l', 'lite_l')],
    entities: [entity('binary_sensor.k', 'dev-k'), entity('binary_sensor.l', 'dev-l')],
    esphome: ['esphome.lite_k_get_build_flags', 'esphome.lite_k_set_update_manifest'],
  });
  const app = express();
  app.use(express.json());
  app.use(
    '/api/firmware',
    createFirmwareRouter({
      config: {} as never,
      writeClient: {} as never,
      serviceResolver: new FirmwareServiceResolver({ readTransport: ha, esphomeEntries }),
    })
  );
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/firmware`;

  const okRes = await fetch(`${base}/dev-k/services/resolve`, { method: 'POST' });
  assert.equal(okRes.status, 200);
  const ok = (await okRes.json()) as { ok: boolean; services: Record<string, string> };
  assert.equal(ok.ok, true);
  assert.equal(ok.services.getBuildFlags, 'esphome.lite_k_get_build_flags');

  const failRes = await fetch(`${base}/dev-l/services/resolve`, { method: 'POST' });
  assert.equal(failRes.status, 200);
  const fail = (await failRes.json()) as { ok: boolean; code: string; message: string };
  assert.equal(fail.ok, false);
  assert.equal(fail.code, 'SERVICES_NOT_FOUND');
  assert.ok(fail.message.length > 0);
});
