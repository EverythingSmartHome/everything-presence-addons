// @ts-nocheck -- Node's built-in runner supplies these modules; frontend production types stay dependency-free.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  derivePrefixFromMappingEntities,
  mappingHasEveryRectZoneKey,
  resolveEntityPrefix,
  shouldPersistDeviceZones,
  zoneRequestPrefix,
} from './entityUtils.ts';

// A mapping moved to a new device record: no esphomeNodeName, and the room's
// legacy entityMappings were set aside, so neither carries a prefix.
const movedMapping = {
  deviceId: 'live',
  profileId: 'everything_presence_lite',
  esphomeNodeName: undefined,
  mappings: {
    presenceEntity: 'binary_sensor.everything_presence_lite_abc123_occupancy',
    zone1BeginX: 'number.everything_presence_lite_abc123_zone_1_begin_x',
  },
};
const roomWithoutEntityMappings = { id: 'room', deviceId: 'live', entityMappings: undefined, entityNamePrefix: undefined };

const prefixFor = (mapping, room, devicePrefix) =>
  zoneRequestPrefix(
    resolveEntityPrefix({
      entityMappings: room.entityMappings,
      entityNamePrefix: room.entityNamePrefix,
      mappingPrefix: mapping?.esphomeNodeName,
      devicePrefix,
      mappingEntities: mapping?.mappings,
    }),
    Boolean(mapping),
  );

test('a mapping without esphomeNodeName and a room without entityMappings still load zones', () => {
  // Derived from the mapping's own entity ids.
  assert.equal(prefixFor(movedMapping, roomWithoutEntityMappings), 'everything_presence_lite_abc123');
});

test('a stored mapping allows rectangle and polygon reads even when no prefix can be derived', () => {
  const renamed = { ...movedMapping, mappings: { presenceEntity: 'binary_sensor.esszimmer' } };
  // '' (not null): the request is made and the backend reads through the device id.
  assert.equal(prefixFor(renamed, roomWithoutEntityMappings), '');
  assert.equal(prefixFor({ ...movedMapping, mappings: {} }, roomWithoutEntityMappings), '');
});

test('without a stored mapping or any prefix, zones are not read', () => {
  assert.equal(prefixFor(null, roomWithoutEntityMappings), null);
});

test('an existing prefix still wins over the mapping-derived one', () => {
  assert.equal(
    prefixFor({ ...movedMapping, esphomeNodeName: 'node_name' }, roomWithoutEntityMappings),
    'node_name',
  );
  assert.equal(
    prefixFor(movedMapping, { ...roomWithoutEntityMappings, entityNamePrefix: 'room_prefix' }),
    'room_prefix',
  );
  assert.equal(prefixFor(null, roomWithoutEntityMappings, 'device_prefix'), 'device_prefix');
});

test('derivePrefixFromMappingEntities accepts legacy alias keys and ignores unknown suffixes', () => {
  assert.equal(derivePrefixFromMappingEntities({ presence: 'binary_sensor.epl_occupancy' }), 'epl');
  assert.equal(derivePrefixFromMappingEntities({ presenceEntity: 'binary_sensor.renamed' }), null);
  assert.equal(derivePrefixFromMappingEntities(undefined), null);
});

const profileEntities = {
  zone1BeginX: { category: 'zone', zoneType: 'regular', coord: 'beginX' },
  zone1EndX: { category: 'zone', zoneType: 'regular', coord: 'endX' },
  zone1BeginY: { category: 'zone', zoneType: 'regular', coord: 'beginY' },
  zone1EndY: { category: 'zone', zoneType: 'regular', coord: 'endY' },
  polygonZone1: { category: 'zone', zoneType: 'polygon' },
  presenceEntity: { category: 'sensor' },
};
const fullZoneMapping = {
  zone1BeginX: 'number.epl_zone_1_begin_x',
  zone1EndX: 'number.epl_zone_1_end_x',
  zone1BeginY: 'number.epl_zone_1_begin_y',
  zone1EndY: 'number.epl_zone_1_end_y',
};

test('an empty zone read does not overwrite cached zones unless the mapping has every zone key', () => {
  // Empty read, mapping lacks zone keys (e.g. cleared by a move): keep the stored zones.
  assert.equal(shouldPersistDeviceZones([], movedMapping.mappings, profileEntities), false);
  assert.equal(shouldPersistDeviceZones([], undefined, profileEntities), false);
  assert.equal(shouldPersistDeviceZones([], fullZoneMapping, undefined), false);
  // Empty read with every zone entity mapped: the device really has no zones.
  assert.equal(shouldPersistDeviceZones([], fullZoneMapping, profileEntities), true);
  // A non-empty read is always stored.
  assert.equal(shouldPersistDeviceZones([{ id: 'Zone 1' }], undefined, undefined), true);
  assert.equal(shouldPersistDeviceZones(undefined, fullZoneMapping, profileEntities), false);
});

test('mappingHasEveryRectZoneKey ignores polygon keys and needs at least one zone key', () => {
  assert.equal(mappingHasEveryRectZoneKey(fullZoneMapping, profileEntities), true);
  assert.equal(mappingHasEveryRectZoneKey({ ...fullZoneMapping, zone1EndY: '' }, profileEntities), false);
  assert.equal(mappingHasEveryRectZoneKey(fullZoneMapping, { presenceEntity: { category: 'sensor' } }), false);
});
