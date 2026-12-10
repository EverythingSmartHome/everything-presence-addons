import assert from 'node:assert/strict';
import test from 'node:test';
import type { DeviceRegistryEntry, IHaReadTransport } from '../ha/readTransport';
import type { EntityRegistryEntry } from '../ha/types';
import { DeviceDiscoveryService, type DeviceDiscoveryStoredData } from './deviceDiscovery';
import type { EsphomeEntryLookup } from './esphomeOwnership';

type Device = DeviceRegistryEntry & { connections?: Array<[string, string]> };

const device = (overrides: Partial<Device> & { id: string }): Device => ({
  name: 'Everything Presence Lite abc123',
  name_by_user: null,
  manufacturer: 'Everything Smart Technology',
  model: 'Everything Presence Lite',
  sw_version: '1.4.2 (ESPHome 2026.10.0)',
  hw_version: null,
  serial_number: null,
  area_id: null,
  disabled_by: null,
  config_entries: ['entry-1'],
  identifiers: [['esphome', 'everything-presence-lite-abc123']],
  ...overrides,
});

const entity = (entityId: string, deviceId: string, overrides: Partial<EntityRegistryEntry> = {}): EntityRegistryEntry => ({
  entity_id: entityId,
  name: null,
  platform: 'esphome',
  device_id: deviceId,
  disabled_by: null,
  hidden_by: null,
  ...overrides,
});

const transport = (
  devices: Device[],
  registry: EntityRegistryEntry[] | (() => Promise<EntityRegistryEntry[]>),
  complete = true
): IHaReadTransport => {
  const read = typeof registry === 'function' ? registry : async () => registry;
  return {
    listDevices: async () => devices,
    listAreaRegistry: async () => [],
    listEntityRegistry: read,
    listEntityRegistryDetailed: async () => ({ entries: await read(), complete }),
  } as unknown as IHaReadTransport;
};

const stored = (mapped: string[] = [], backedUp: string[] = []): DeviceDiscoveryStoredData => ({
  hasMapping: (deviceId) => mapped.includes(deviceId),
  listBackupDeviceIds: () => new Set(backedUp),
});

test('hides an orphaned duplicate entry next to the live entry for the same device', async () => {
  const live = device({ id: 'live', name_by_user: 'Esszimmer', sw_version: '1.4.2 (ESPHome 2026.10.0)' });
  const stale = device({ id: 'stale', sw_version: '1.3.0 (ESPHome 2025.5.0)' });
  const service = new DeviceDiscoveryService(
    transport([stale, live], [entity('binary_sensor.esszimmer_occupancy', 'live')]),
    stored()
  );

  const result = await service.discover();

  assert.deepEqual(result.map((d) => d.id), ['live']);
  assert.equal(result[0].name, 'Esszimmer');
  assert.equal(result[0].hasEntities, true);
});

test('de-duplicates by MAC connection, preferring the entry with entities', async () => {
  const live = device({
    id: 'live',
    identifiers: [['esphome', 'renamed-node']],
    connections: [['mac', 'AA:BB:CC:DD:EE:FF']],
  });
  const stale = device({
    id: 'stale',
    identifiers: [['esphome', 'old-node']],
    connections: [['mac', 'aabbccddeeff']],
    sw_version: '1.5.0',
  });
  const service = new DeviceDiscoveryService(
    transport([stale, live], [entity('sensor.x', 'live')]),
    stored(['stale'])
  );

  const result = await service.discover();

  assert.deepEqual(result.map((d) => d.id), ['live']);
});

test('prefers the newest firmware when duplicate entries both have entities', async () => {
  const older = device({ id: 'older', sw_version: '1.3.0' });
  const newer = device({ id: 'newer', sw_version: '1.4.2 (ESPHome 2026.10.0)' });
  const service = new DeviceDiscoveryService(
    transport([older, newer], [entity('sensor.a', 'older'), entity('sensor.b', 'newer')]),
    stored()
  );

  const result = await service.discover();

  assert.deepEqual(result.map((d) => d.id), ['newer']);
});

test('excludes a disabled device-registry entry', async () => {
  const enabled = device({ id: 'enabled', identifiers: [['esphome', 'node-a']] });
  const disabled = device({ id: 'disabled', identifiers: [['esphome', 'node-b']], disabled_by: 'user' });
  const service = new DeviceDiscoveryService(
    transport([enabled, disabled], [entity('sensor.a', 'enabled'), entity('sensor.b', 'disabled')]),
    stored(['disabled'])
  );

  const result = await service.discover();

  assert.deepEqual(result.map((d) => d.id), ['enabled']);
});

test('excludes an entry whose entities are all disabled', async () => {
  const live = device({ id: 'live', identifiers: [['esphome', 'node-a']] });
  const dead = device({ id: 'dead', identifiers: [['esphome', 'node-b']] });
  const service = new DeviceDiscoveryService(
    transport([live, dead], [entity('sensor.a', 'live'), entity('sensor.b', 'dead', { disabled_by: 'integration' })]),
    stored()
  );

  const result = await service.discover();

  assert.deepEqual(result.map((d) => d.id), ['live']);
});

test('still lists a single device with entities but no mapping', async () => {
  const only = device({ id: 'only' });
  const service = new DeviceDiscoveryService(transport([only], [entity('sensor.a', 'only')]), stored());

  const result = await service.discover();

  assert.deepEqual(result.map((d) => d.id), ['only']);
  assert.equal(result[0].hasMapping, false);
  assert.equal(result[0].hasEntities, true);
});

test('keeps an entity-less entry that still has backups, sorted after live entries', async () => {
  const withBackups = device({ id: 'old-id', identifiers: [['esphome', 'node-old']] });
  const live = device({ id: 'live', identifiers: [['esphome', 'node-live']] });
  const service = new DeviceDiscoveryService(
    transport([withBackups, live], [entity('sensor.a', 'live')]),
    stored([], ['old-id'])
  );

  const result = await service.discover();

  assert.deepEqual(result.map((d) => d.id), ['live', 'old-id']);
  assert.equal(result[1].hasEntities, false);
});

test('keeps an entity-less entry that still has a mapping when it is not a duplicate', async () => {
  const mapped = device({ id: 'mapped', identifiers: [['esphome', 'node-old']] });
  const live = device({ id: 'live', identifiers: [['esphome', 'node-live']] });
  const service = new DeviceDiscoveryService(
    transport([mapped, live], [entity('sensor.a', 'live')]),
    stored(['mapped'])
  );

  const result = await service.discover();

  assert.deepEqual(result.map((d) => d.id), ['live', 'mapped']);
  assert.equal(result[1].hasMapping, true);
});

test('keeps a duplicate that holds backups so they stay reachable', async () => {
  const live = device({ id: 'live' });
  const stale = device({ id: 'stale', sw_version: '1.3.0' });
  const service = new DeviceDiscoveryService(
    transport([stale, live], [entity('sensor.a', 'live')]),
    stored(['stale'], ['stale'])
  );

  const result = await service.discover();

  assert.deepEqual(result.map((d) => d.id), ['live', 'stale']);
});

test('falls back to listing every Everything Presence device when the entity registry fails', async () => {
  const live = device({ id: 'live' });
  const stale = device({ id: 'stale', sw_version: '1.3.0' });
  const other = device({ id: 'other', manufacturer: 'Espressif' });
  const service = new DeviceDiscoveryService(
    transport([stale, live, other], async () => {
      throw new Error('registry unavailable');
    }),
    stored()
  );

  const result = await service.discover();

  assert.deepEqual(result.map((d) => d.id), ['stale', 'live']);
  assert.equal(result[0].hasEntities, undefined);
});

test('falls back to listing every device when the entity registry comes back empty', async () => {
  const live = device({ id: 'live' });
  const stale = device({ id: 'stale', sw_version: '1.3.0' });
  const service = new DeviceDiscoveryService(transport([stale, live], []), stored());

  const result = await service.discover();

  assert.deepEqual(result.map((d) => d.id), ['stale', 'live']);
});

test('keeps a device whose entities are missing from an incomplete registry read', async () => {
  const other = device({ id: 'other', identifiers: [['esphome', 'node-other']] });
  const target = device({ id: 'target', identifiers: [['esphome', 'node-target']] });
  // e.g. the REST template fallback skipped the chunk holding the target's entities
  const service = new DeviceDiscoveryService(
    transport([other, target], [entity('sensor.other_temperature', 'other')], false),
    stored(['target'])
  );

  const result = await service.discover();

  assert.deepEqual(result.map((d) => d.id), ['other', 'target']);
  assert.equal(result[1].hasEntities, undefined);
  assert.equal(result[1].hasMapping, true);
  assert.equal(result[0].hasEntities, undefined);
});

const entries = (ids: string[] | null): EsphomeEntryLookup => ({ getEsphomeEntryIds: async () => (ids ? new Set(ids) : null) });

// HA records the same sensor twice after splitting a device shared by ESPHome and Nmap:
// the ESPHome record keeps the entities, the Nmap record has a device_tracker and the MAC.
const esphomeRecord = (overrides: Partial<Device> = {}) =>
  device({
    id: 'esphome-record',
    identifiers: [],
    config_entries: ['esphome-entry'],
    connections: [['mac', 'aa:bb:cc:dd:ee:ff']],
    ...overrides,
  });
const nmapRecord = (overrides: Partial<Device> = {}) =>
  device({
    id: 'nmap-record',
    name_by_user: 'Esszimmer',
    identifiers: [],
    config_entries: ['nmap-entry'],
    connections: [['mac', 'AA:BB:CC:DD:EE:FF']],
    sw_version: '9.9.9',
    ...overrides,
  });

test('ESPHome + Nmap split: only the ESPHome record is listed', async () => {
  const service = new DeviceDiscoveryService(
    transport(
      [nmapRecord(), esphomeRecord()],
      [entity('device_tracker.esszimmer', 'nmap-record'), entity('binary_sensor.epl_occupancy', 'esphome-record')]
    ),
    stored(['nmap-record']),
    { esphomeEntries: entries(['esphome-entry']) }
  );

  const result = await service.discover();

  assert.deepEqual(result.map((d) => d.id), ['esphome-record']);
  assert.equal(result[0].isEsphomeDevice, true);
});

test('a non-ESPHome record holding backups is kept, last, and marked', async () => {
  const service = new DeviceDiscoveryService(
    transport(
      [nmapRecord(), esphomeRecord()],
      [entity('device_tracker.esszimmer', 'nmap-record'), entity('binary_sensor.epl_occupancy', 'esphome-record')]
    ),
    stored([], ['nmap-record']),
    { esphomeEntries: entries(['esphome-entry']) }
  );

  const result = await service.discover();

  assert.deepEqual(result.map((d) => d.id), ['esphome-record', 'nmap-record']);
  assert.equal(result[1].isEsphomeDevice, false);
});

test('a tie with missing versions is won by the ESPHome record', async () => {
  // Lookup failed: the ESPHome record is only known by its identifier, the other is unknown.
  const service = new DeviceDiscoveryService(
    transport(
      [
        nmapRecord({ sw_version: null }),
        esphomeRecord({ sw_version: null, identifiers: [['esphome', 'everything-presence-lite-abc123']] }),
      ],
      [entity('device_tracker.esszimmer', 'nmap-record'), entity('binary_sensor.epl_occupancy', 'esphome-record')]
    ),
    stored(),
    { esphomeEntries: entries(null) }
  );

  const result = await service.discover();

  assert.deepEqual(result.map((d) => d.id), ['esphome-record']);
});

test('a newer version on the non-ESPHome record never wins', async () => {
  const service = new DeviceDiscoveryService(
    transport(
      [nmapRecord({ sw_version: '9.9.9' }), esphomeRecord({ sw_version: null })],
      [entity('device_tracker.esszimmer', 'nmap-record'), entity('binary_sensor.epl_occupancy', 'esphome-record')]
    ),
    stored([], ['nmap-record']),
    { esphomeEntries: entries(['esphome-entry']) }
  );

  const result = await service.discover();

  assert.equal(result[0].id, 'esphome-record');
});

test('ownership lookup failure falls back to listing every Everything Presence record', async () => {
  const service = new DeviceDiscoveryService(
    transport(
      [
        device({ id: 'a', identifiers: [], config_entries: ['esphome-entry'] }),
        device({ id: 'b', identifiers: [], config_entries: ['nmap-entry'] }),
      ],
      [entity('sensor.a', 'a'), entity('device_tracker.b', 'b')]
    ),
    stored(),
    {
      esphomeEntries: {
        getEsphomeEntryIds: async () => {
          throw new Error('lookup failed');
        },
      },
    }
  );

  const result = await service.discover();

  assert.deepEqual(result.map((d) => d.id), ['a', 'b']);
  assert.equal(result[0].isEsphomeDevice, undefined);
});

test('a lookup that claims no record is ESPHome is ignored rather than hiding every device', async () => {
  const service = new DeviceDiscoveryService(
    transport([device({ id: 'a', identifiers: [], config_entries: ['x'] })], [entity('sensor.a', 'a')]),
    stored(),
    { esphomeEntries: entries(['some-other-entry']) }
  );

  const result = await service.discover();

  assert.deepEqual(result.map((d) => d.id), ['a']);
});

test('does not de-duplicate on an incomplete registry read', async () => {
  const live = device({ id: 'live' });
  const stale = device({ id: 'stale', sw_version: '1.3.0' });
  const service = new DeviceDiscoveryService(
    transport([stale, live], [entity('sensor.a', 'live')], false),
    stored()
  );

  const result = await service.discover();

  assert.deepEqual(result.map((d) => d.id), ['stale', 'live']);
});
