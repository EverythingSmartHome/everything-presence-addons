// @ts-nocheck -- Node's built-in runner supplies these modules; frontend production types stay dependency-free.
import assert from 'node:assert/strict';
import test from 'node:test';
import { discoveryMappingsToFlat } from './discoveryFlatMappings.ts';

const zoneSet = (prefix: string) => ({
  beginX: `number.${prefix}_begin_x`,
  endX: `number.${prefix}_end_x`,
  beginY: `number.${prefix}_begin_y`,
  endY: `number.${prefix}_end_y`,
});

test('flattens exclusionZoneConfigEntities produced by discovery', () => {
  const flat = discoveryMappingsToFlat({
    exclusionZoneConfigEntities: {
      exclusion1: zoneSet('exclusion_1'),
      exclusion2: zoneSet('exclusion_2'),
    },
  });

  assert.deepEqual(flat, {
    exclusion1BeginX: 'number.exclusion_1_begin_x',
    exclusion1EndX: 'number.exclusion_1_end_x',
    exclusion1BeginY: 'number.exclusion_1_begin_y',
    exclusion1EndY: 'number.exclusion_1_end_y',
    exclusion2BeginX: 'number.exclusion_2_begin_x',
    exclusion2EndX: 'number.exclusion_2_end_x',
    exclusion2BeginY: 'number.exclusion_2_begin_y',
    exclusion2EndY: 'number.exclusion_2_end_y',
  });
});

test('still accepts the legacy exclusionZoneEntities key', () => {
  const flat = discoveryMappingsToFlat({
    exclusionZoneEntities: { exclusion1: zoneSet('legacy_1') },
  });

  assert.equal(flat.exclusion1BeginX, 'number.legacy_1_begin_x');
  assert.equal(flat.exclusion1EndY, 'number.legacy_1_end_y');
});

test('exclusionZoneConfigEntities wins over the legacy key for the same field', () => {
  const flat = discoveryMappingsToFlat({
    exclusionZoneEntities: {
      exclusion1: { beginX: 'number.legacy_begin_x', endX: 'number.legacy_end_x' },
    },
    exclusionZoneConfigEntities: {
      exclusion1: { beginX: 'number.config_begin_x' },
    },
  });

  assert.equal(flat.exclusion1BeginX, 'number.config_begin_x');
  assert.equal(flat.exclusion1EndX, 'number.legacy_end_x');
});

test('flattens zone, entry, polygon, target and settings groups', () => {
  const flat = discoveryMappingsToFlat({
    presenceEntity: 'binary_sensor.ep_occupancy',
    maxDistance: 'number.ep_max_distance',
    zoneConfigEntities: { zone1: zoneSet('zone_1'), zone4: { beginX: 'number.zone_4_begin_x' } },
    entryZoneConfigEntities: { entry2: { endY: 'number.entry_2_end_y' } },
    polygonZoneEntities: { zone1: 'text.polygon_zone_1', zone3: 'text.polygon_zone_3' },
    polygonExclusionEntities: { exclusion1: 'text.polygon_exclusion_1' },
    polygonEntryEntities: { entry2: 'text.polygon_entry_2' },
    trackingTargets: {
      target1: { x: 'sensor.target_1_x', y: 'sensor.target_1_y', speed: 'sensor.target_1_speed' },
    },
    settingsEntities: { installationAngle: 'number.ep_installation_angle' },
  });

  assert.deepEqual(flat, {
    presenceEntity: 'binary_sensor.ep_occupancy',
    maxDistance: 'number.ep_max_distance',
    zone1BeginX: 'number.zone_1_begin_x',
    zone1EndX: 'number.zone_1_end_x',
    zone1BeginY: 'number.zone_1_begin_y',
    zone1EndY: 'number.zone_1_end_y',
    zone4BeginX: 'number.zone_4_begin_x',
    entry2EndY: 'number.entry_2_end_y',
    polygonZone1: 'text.polygon_zone_1',
    polygonZone3: 'text.polygon_zone_3',
    polygonExclusion1: 'text.polygon_exclusion_1',
    polygonEntry2: 'text.polygon_entry_2',
    target1X: 'sensor.target_1_x',
    target1Y: 'sensor.target_1_y',
    target1Speed: 'sensor.target_1_speed',
    installationAngle: 'number.ep_installation_angle',
  });
});

test('skips metadata keys and top-level strings that are not entity IDs', () => {
  const flat = discoveryMappingsToFlat({
    discoveredAt: '2026.01.01T00:00:00Z',
    autoMatchedCount: 12,
    manuallyMappedCount: 1,
    deviceName: 'Living room',
    presenceEntity: 'binary_sensor.ep_occupancy',
  });

  assert.deepEqual(flat, { presenceEntity: 'binary_sensor.ep_occupancy' });
});

test('skips empty entity IDs in every group', () => {
  const flat = discoveryMappingsToFlat({
    presenceEntity: '',
    zoneConfigEntities: { zone1: { beginX: '', endX: 'number.zone_1_end_x' } },
    exclusionZoneConfigEntities: { exclusion1: { beginX: '' }, exclusion2: null },
    entryZoneConfigEntities: { entry1: { beginX: '' } },
    polygonZoneEntities: { zone1: '' },
    polygonExclusionEntities: { exclusion1: '' },
    polygonEntryEntities: { entry1: '' },
    trackingTargets: { target1: { x: '' } },
    settingsEntities: { maxDistance: '' },
  });

  assert.deepEqual(flat, { zone1EndX: 'number.zone_1_end_x' });
});
