import assert from 'node:assert/strict';
import test from 'node:test';
import type { EntityRegistryEntry } from '../ha/types';
import type { IHaReadTransport } from '../ha/readTransport';
import type { DeviceProfileLoader } from './deviceProfiles';
import {
  EntityDiscoveryService,
  objectIdFromNewFormatUniqueId,
  toEsphomeObjectId,
  EntitylessDeviceError,
  NonEsphomeDeviceError,
  type EntityMatchResult,
} from './entityDiscovery';

type MatchTemplateFn = (
  templateKey: string,
  template: string,
  allEntities: EntityRegistryEntry[],
  entitiesByDomain: Map<string, EntityRegistryEntry[]>,
  isOptional?: boolean,
  options?: { zoneType?: 'regular' | 'entry' | 'exclusion' }
) => EntityMatchResult;

const entity = (overrides: Partial<EntityRegistryEntry> & { entity_id: string }): EntityRegistryEntry => ({
  name: null,
  platform: 'esphome',
  device_id: 'device-id',
  disabled_by: null,
  hidden_by: null,
  ...overrides,
});

const match = (
  templateKey: string,
  template: string,
  entities: EntityRegistryEntry[],
  options?: { zoneType?: 'regular' | 'entry' | 'exclusion' }
): EntityMatchResult => {
  const service = new EntityDiscoveryService({} as IHaReadTransport, {} as DeviceProfileLoader);
  const byDomain = new Map<string, EntityRegistryEntry[]>();
  for (const e of entities) {
    const domain = e.entity_id.split('.')[0];
    byDomain.set(domain, [...(byDomain.get(domain) ?? []), e]);
  }
  const matchTemplate = (service as unknown as { matchTemplate: MatchTemplateFn }).matchTemplate.bind(service);
  return matchTemplate(templateKey, template, entities, byDomain, false, options);
};

test('matches a renamed entity via registry original_object_id', () => {
  const result = match('presence', 'binary_sensor.${name}_occupancy', [
    entity({
      entity_id: 'binary_sensor.prasenzmelder_esszimmer',
      original_object_id: 'everything_presence_lite_abc123_occupancy',
    }),
    entity({
      entity_id: 'binary_sensor.everything_presence_lite_abc123_pir',
      original_object_id: 'everything_presence_lite_abc123_pir',
    }),
  ]);

  assert.equal(result.matchedEntityId, 'binary_sensor.prasenzmelder_esszimmer');
  assert.equal(result.matchConfidence, 'exact');
});

test('original_object_id match outranks an unrelated entity_id suffix match', () => {
  const result = match('presence', 'binary_sensor.${name}_occupancy', [
    entity({
      entity_id: 'binary_sensor.prasenzmelder_esszimmer',
      original_object_id: 'everything_presence_lite_abc123_occupancy',
    }),
    entity({
      entity_id: 'binary_sensor.kitchen_occupancy',
      original_object_id: 'everything_presence_lite_abc123_mmwave',
    }),
  ]);

  assert.equal(result.matchedEntityId, 'binary_sensor.prasenzmelder_esszimmer');
});

test('falls back to unique_id suffix when original_object_id is absent', () => {
  const result = match('presence', 'binary_sensor.${name}_occupancy', [
    entity({
      entity_id: 'binary_sensor.prasenzmelder_esszimmer',
      unique_id: 'aabbccddeeff_occupancy',
    }),
  ]);

  assert.equal(result.matchedEntityId, 'binary_sensor.prasenzmelder_esszimmer');
  assert.equal(result.matchConfidence, 'exact');
});

test('renamed zone entities are excluded from base presence templates via original_object_id', () => {
  const result = match('presence', 'binary_sensor.${name}_occupancy', [
    entity({
      entity_id: 'binary_sensor.esszimmer_tisch',
      original_object_id: 'everything_presence_lite_abc123_zone_1_occupancy',
    }),
    entity({
      entity_id: 'binary_sensor.prasenzmelder_esszimmer',
      original_object_id: 'everything_presence_lite_abc123_occupancy',
    }),
  ]);

  assert.equal(result.matchedEntityId, 'binary_sensor.prasenzmelder_esszimmer');
});

test('entities without registry ids still match on entity_id suffix', () => {
  const result = match('presence', 'binary_sensor.${name}_occupancy', [
    entity({ entity_id: 'binary_sensor.everything_presence_lite_abc123_occupancy' }),
  ]);

  assert.equal(result.matchedEntityId, 'binary_sensor.everything_presence_lite_abc123_occupancy');
  assert.equal(result.matchConfidence, 'exact');
});

test('a single zone off-delay entity is not mapped to other zone slots', () => {
  const entities = [entity({ entity_id: 'number.everything_presence_lite_abc123_zone_4_occupancy_off_delay' })];

  for (const zone of [1, 2, 3]) {
    const result = match(`zone${zone}OffDelay`, `number.\${name}_zone_${zone}_occupancy_off_delay`, entities);
    assert.equal(result.matchedEntityId, null, `zone ${zone} should stay unmapped`);
    assert.equal(result.matchConfidence, 'none');
  }

  const zone4 = match('zone4OffDelay', 'number.${name}_zone_4_occupancy_off_delay', entities);
  assert.equal(zone4.matchedEntityId, 'number.everything_presence_lite_abc123_zone_4_occupancy_off_delay');
  assert.equal(zone4.matchConfidence, 'exact');
});

test('a missing zone occupancy sensor does not fall back to the base occupancy sensor', () => {
  const result = match('zone1Occupancy', 'binary_sensor.${name}_zone_1_occupancy', [
    entity({ entity_id: 'binary_sensor.everything_presence_lite_abc123_occupancy' }),
  ]);

  assert.equal(result.matchedEntityId, null);
  assert.equal(result.matchConfidence, 'none');
});

test('non-indexed templates still use the last-word suffix fallback', () => {
  const result = match('offDelay', 'number.${name}_occupancy_off_delay', [
    entity({ entity_id: 'number.everything_presence_lite_abc123_mmwave_off_delay' }),
  ]);

  assert.equal(result.matchedEntityId, 'number.everything_presence_lite_abc123_mmwave_off_delay');
  assert.equal(result.matchConfidence, 'suffix');
});

test('zone off-delay entities map one-to-one when all zones are present', () => {
  const entities = [1, 2, 3, 4].map((zone) =>
    entity({ entity_id: `number.everything_presence_lite_abc123_zone_${zone}_occupancy_off_delay` })
  );

  for (const zone of [1, 2, 3, 4]) {
    const result = match(`zone${zone}OffDelay`, `number.\${name}_zone_${zone}_occupancy_off_delay`, entities);
    assert.equal(result.matchedEntityId, `number.everything_presence_lite_abc123_zone_${zone}_occupancy_off_delay`);
    assert.equal(result.matchConfidence, 'exact');
  }
});

// New-format ESPHome unique_ids end in the display name ("<mac>/0/<type>/Display Name") and
// original_object_id is empty, so renamed entities must match via the normalised unique_id tail.
const MAC = 'aabbccddeeff';

test('new-format unique_id maps renamed polygon zone and exclusion entities', () => {
  const entities = [
    entity({ entity_id: 'text.my_zone_polygon', unique_id: `${MAC}/0/text_info/Polygon Zone 2` }),
    entity({ entity_id: 'text.other_zone_polygon', unique_id: `${MAC}/0/text_info/Polygon Zone 1` }),
    entity({ entity_id: 'text.sofa_mask', unique_id: `${MAC}/0/text_info/Polygon Exclusion 1` }),
  ];

  const zone2 = match('polygonZone2', 'text.${name}_polygon_zone_2', entities);
  assert.equal(zone2.matchedEntityId, 'text.my_zone_polygon');
  assert.equal(zone2.matchConfidence, 'exact');

  const zone1 = match('polygonZone1', 'text.${name}_polygon_zone_1', entities);
  assert.equal(zone1.matchedEntityId, 'text.other_zone_polygon');

  const exclusion1 = match('polygonExclusion1', 'text.${name}_polygon_exclusion_1', entities);
  assert.equal(exclusion1.matchedEntityId, 'text.sofa_mask');
  assert.equal(exclusion1.matchConfidence, 'exact');
});

test('new-format unique_id maps renamed general and zone off-delay entities to the right slots', () => {
  const entities = [
    entity({ entity_id: 'number.hallway_timeout', unique_id: `${MAC}/0/number/Occupancy Off Delay` }),
    entity({ entity_id: 'number.desk_timeout', unique_id: `${MAC}/0/number/Zone 1 Occupancy Off Delay` }),
  ];

  const general = match('offDelay', 'number.${name}_occupancy_off_delay', entities);
  assert.equal(general.matchedEntityId, 'number.hallway_timeout');
  assert.equal(general.matchConfidence, 'exact');

  const zone1 = match('zone1OffDelay', 'number.${name}_zone_1_occupancy_off_delay', entities);
  assert.equal(zone1.matchedEntityId, 'number.desk_timeout');
  assert.equal(zone1.matchConfidence, 'exact');

  const zone2 = match('zone2OffDelay', 'number.${name}_zone_2_occupancy_off_delay', entities);
  assert.equal(zone2.matchedEntityId, null);
});

test('general off-delay template does not claim a zone off-delay entity by unique_id or original_name', () => {
  const byUniqueId = match('offDelay', 'number.${name}_occupancy_off_delay', [
    entity({ entity_id: 'number.desk_timeout', unique_id: `${MAC}/0/number/Zone 1 Occupancy Off Delay` }),
  ]);
  assert.equal(byUniqueId.matchedEntityId, null);
  assert.equal(byUniqueId.matchConfidence, 'none');

  const byOriginalName = match('offDelay', 'number.${name}_occupancy_off_delay', [
    entity({ entity_id: 'number.desk_timeout', original_name: 'Zone 1 Occupancy Off Delay' }),
  ]);
  assert.equal(byOriginalName.matchedEntityId, null);
  assert.equal(byOriginalName.matchConfidence, 'none');
});

test('a renamed zone off-delay entity is not picked by the general template via the last-word fallback', () => {
  const result = match('offDelay', 'number.${name}_occupancy_off_delay', [
    entity({ entity_id: 'number.desk_delay', unique_id: `${MAC}/0/number/Zone 1 Occupancy Off Delay` }),
  ]);
  assert.equal(result.matchedEntityId, null);
  assert.equal(result.matchConfidence, 'none');
});

test('original_name alone matches a renamed entity', () => {
  const result = match('polygonZone3', 'text.${name}_polygon_zone_3', [
    entity({ entity_id: 'text.kitchen_area', original_name: 'Polygon Zone 3', name: 'Kitchen Area' }),
    entity({ entity_id: 'text.lounge_area', original_name: 'Polygon Zone 2' }),
  ]);
  assert.equal(result.matchedEntityId, 'text.kitchen_area');
  assert.equal(result.matchConfidence, 'exact');
});

test('new-format unique_id satisfies the exclusion zone-type filter for a renamed entity', () => {
  const result = match(
    'exclusion1BeginX',
    'number.${name}_occupancy_mask_1_begin_x',
    [
      entity({ entity_id: 'number.sofa_left', unique_id: `${MAC}/0/number/Occupancy Mask 1 Begin X` }),
      entity({ entity_id: 'number.zone_left', unique_id: `${MAC}/0/number/Zone 1 Begin X` }),
    ],
    { zoneType: 'exclusion' }
  );
  assert.equal(result.matchedEntityId, 'number.sofa_left');
  assert.equal(result.matchConfidence, 'exact');
});

test('old-format unique_ids still match renamed entities by suffix', () => {
  const result = match('polygonZone2', 'text.${name}_polygon_zone_2', [
    entity({ entity_id: 'text.my_zone_polygon', unique_id: `${MAC}-text_info-polygon_zone_2` }),
    entity({ entity_id: 'text.other_polygon', unique_id: `${MAC}-text_info-polygon_zone_1` }),
  ]);
  assert.equal(result.matchedEntityId, 'text.my_zone_polygon');
  assert.equal(result.matchConfidence, 'exact');
});

test('general off-delay template does not claim a zone off-delay entity by old-format unique_id', () => {
  const result = match('offDelay', 'number.${name}_occupancy_off_delay', [
    entity({ entity_id: 'number.desk_timeout', unique_id: `${MAC}-number-zone_1_occupancy_off_delay` }),
    entity({ entity_id: 'number.hallway_timeout', unique_id: `${MAC}-number-occupancy_off_delay` }),
  ]);
  assert.equal(result.matchedEntityId, 'number.hallway_timeout');
  assert.equal(result.matchConfidence, 'exact');
});

test('unique_id normalisation helpers follow ESPHome object id rules', () => {
  assert.equal(objectIdFromNewFormatUniqueId(`${MAC}/0/text_info/Polygon Zone 1`), 'polygon_zone_1');
  assert.equal(objectIdFromNewFormatUniqueId(`${MAC}-text_info-polygon_zone_1`), null);
  assert.equal(objectIdFromNewFormatUniqueId(null), null);
  assert.equal(toEsphomeObjectId('  Pre-Set (A) '), 'pre_set_a');
});

type DiscoverServiceFn = (
  deviceId: string,
  esphomeNodeName: string | undefined,
  suffix: string,
  logLabel: string
) => Promise<string | null>;

const serviceDiscovery = (registry: EntityRegistryEntry[], complete = true) => {
  const transport = {
    getServicesForTarget: async () => [],
    getServicesByDomain: async () => ['esphome.everything_presence_lite_abc123_get_build_flags'],
    listEntityRegistry: async () => registry,
    listEntityRegistryDetailed: async () => ({ entries: registry, complete }),
  } as unknown as IHaReadTransport;
  const service = new EntityDiscoveryService(transport, {} as DeviceProfileLoader);
  return (service as unknown as { discoverServiceBySuffix: DiscoverServiceFn }).discoverServiceBySuffix.bind(service);
};

test('Method 2 does not map node-name services to a device with no entities', async () => {
  const discover = serviceDiscovery([entity({ entity_id: 'sensor.live_temperature', device_id: 'live-device' })]);

  const result = await discover('stale-device', 'everything_presence_lite_abc123', '_get_build_flags', 'getBuildFlags');

  assert.equal(result, null);
});

test('Method 2 maps node-name services to a device that has entities', async () => {
  const discover = serviceDiscovery([entity({ entity_id: 'sensor.live_temperature', device_id: 'live-device' })]);

  const result = await discover('live-device', 'everything_presence_lite_abc123', '_get_build_flags', 'getBuildFlags');

  assert.equal(result, 'esphome.everything_presence_lite_abc123_get_build_flags');
});

test('Method 2 still maps node-name services when the registry read is incomplete', async () => {
  const discover = serviceDiscovery(
    [entity({ entity_id: 'sensor.other_temperature', device_id: 'other-device' })],
    false
  );

  const result = await discover('target-device', 'everything_presence_lite_abc123', '_get_build_flags', 'getBuildFlags');

  assert.equal(result, 'esphome.everything_presence_lite_abc123_get_build_flags');
});

const discoveryWithRegistry = (complete: boolean) => {
  const registry = [entity({ entity_id: 'sensor.live_temperature', device_id: 'live-device' })];
  const transport = {
    listEntityRegistry: async () => registry,
    listEntityRegistryDetailed: async () => ({ entries: registry, complete }),
    // Fails the first step after the entity-less guard, so the test stops there.
    listDevices: async () => {
      throw new Error('devices unavailable');
    },
  } as unknown as IHaReadTransport;
  const profileLoader = { getProfileById: () => ({ id: 'everything-presence-lite' }) } as unknown as DeviceProfileLoader;
  return new EntityDiscoveryService(transport, profileLoader);
};

test('discoverEntities refuses a device with no entity-registry entries', async () => {
  const service = discoveryWithRegistry(true);

  await assert.rejects(service.discoverEntities('stale-device', 'everything-presence-lite'), EntitylessDeviceError);
});

test('discoverEntities does not refuse a device when the registry read is incomplete', async () => {
  const service = discoveryWithRegistry(false);

  await assert.rejects(service.discoverEntities('target-device', 'everything-presence-lite'), /devices unavailable/);
});

test('discoverEntities refuses a record that belongs to another integration', async () => {
  const registry = [
    entity({ entity_id: 'device_tracker.epl', device_id: 'nmap-record' }),
    entity({ entity_id: 'sensor.epl_temperature', device_id: 'esphome-record' }),
  ];
  const ep = { manufacturer: 'Everything Smart Technology', identifiers: [] as Array<[string, string]> };
  const transport = {
    listEntityRegistry: async () => registry,
    listEntityRegistryDetailed: async () => ({ entries: registry, complete: true }),
    listDevices: async () => [
      { ...ep, id: 'nmap-record', config_entries: ['nmap-entry'] },
      { ...ep, id: 'esphome-record', config_entries: ['esphome-entry'] },
    ],
  } as unknown as IHaReadTransport;
  const profileLoader = { getProfileById: () => ({ id: 'everything-presence-lite' }) } as unknown as DeviceProfileLoader;
  const service = new EntityDiscoveryService(transport, profileLoader, {
    getEsphomeEntryIds: async () => new Set(['esphome-entry']),
  });

  await assert.rejects(service.discoverEntities('nmap-record', 'everything-presence-lite'), NonEsphomeDeviceError);
});
