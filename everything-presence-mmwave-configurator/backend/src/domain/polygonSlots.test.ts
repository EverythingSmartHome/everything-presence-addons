import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { getUnmappedPolygonSlotKeys, type PolygonSlotDefinition } from './polygonSlots';
import { markUnmatchedPolygonSlots, type EntityMatchResult } from './entityDiscovery';

const loadProfileEntities = (file: string): Record<string, PolygonSlotDefinition> => {
  const profilePath = path.resolve(__dirname, '../../../config/device-profiles', file);
  const profile = JSON.parse(fs.readFileSync(profilePath, 'utf8')) as { entities?: Record<string, PolygonSlotDefinition> };
  return profile.entities ?? {};
};

const epl = loadProfileEntities('everything_presence_lite.json');
const epp = loadProfileEntities('everything_presence_pro.json');
const ep1 = loadProfileEntities('everything_presence_one.json');

const mappedOnly = (...keys: string[]) => {
  const set = new Set(keys);
  return (key: string) => set.has(key);
};

test('reports the other zone and exclusion slots when only Polygon Zone 4 is mapped (#439)', () => {
  assert.deepEqual(getUnmappedPolygonSlotKeys(epl, mappedOnly('polygonZone4')), [
    'polygonZone1',
    'polygonZone2',
    'polygonZone3',
    'polygonExclusion1',
    'polygonExclusion2',
  ]);
});

test('a mapped exclusion slot also marks zone slots as supported', () => {
  assert.deepEqual(getUnmappedPolygonSlotKeys(epp, mappedOnly('polygonExclusion1')), [
    'polygonZone1',
    'polygonZone2',
    'polygonZone3',
    'polygonZone4',
    'polygonExclusion2',
  ]);
});

test('entry slots are reported only when an entry slot is mapped', () => {
  assert.deepEqual(getUnmappedPolygonSlotKeys(epl, mappedOnly('polygonEntry2')), ['polygonEntry1']);
  assert.deepEqual(
    getUnmappedPolygonSlotKeys(epl, mappedOnly('polygonZone1', 'polygonZone2', 'polygonZone3', 'polygonZone4', 'polygonExclusion1', 'polygonExclusion2')),
    [],
  );
});

test('polygon-only firmware expects zone and exclusion slots even when none is mapped', () => {
  assert.deepEqual(getUnmappedPolygonSlotKeys(epl, mappedOnly(), { polygonOnly: true }), [
    'polygonZone1',
    'polygonZone2',
    'polygonZone3',
    'polygonZone4',
    'polygonExclusion1',
    'polygonExclusion2',
  ]);
});

test('nothing is reported when the device shows no polygon support', () => {
  assert.deepEqual(getUnmappedPolygonSlotKeys(epl, mappedOnly('presence')), []);
});

test('EP1 has no polygon slots and reports nothing', () => {
  assert.deepEqual(getUnmappedPolygonSlotKeys(ep1, mappedOnly(), { polygonOnly: true }), []);
  assert.deepEqual(getUnmappedPolygonSlotKeys(undefined, mappedOnly()), []);
});

const result = (templateKey: string, matchedEntityId: string | null): EntityMatchResult => ({
  templateKey,
  templatePattern: null,
  matchedEntityId,
  matchConfidence: matchedEntityId ? 'exact' : 'none',
  isOptional: true,
  candidates: [],
});

test('markUnmatchedPolygonSlots flags unmatched supported slots as not optional', () => {
  const results = [
    result('polygonZone1', null),
    result('polygonZone4', 'text.lounge_polygon_zone_4'),
    result('polygonEntry1', null),
    result('co2', null),
  ];
  const flagged = markUnmatchedPolygonSlots(results, epl);
  assert.ok(flagged.includes('polygonZone1'));
  const byKey = Object.fromEntries(results.map((r) => [r.templateKey, r]));
  assert.equal(byKey.polygonZone1.isOptional, false);
  assert.equal(byKey.polygonZone1.polygonSlotUnmatched, true);
  assert.equal(byKey.polygonZone4.isOptional, true, 'matched slots are untouched');
  assert.equal(byKey.polygonZone4.polygonSlotUnmatched, undefined);
  assert.equal(byKey.polygonEntry1.isOptional, true, 'entry slots stay optional when no entry slot matched');
  assert.equal(byKey.co2.isOptional, true, 'non-polygon optional entities stay optional');
});

test('markUnmatchedPolygonSlots leaves results alone when no polygon slot matched', () => {
  const results = [result('polygonZone1', null), result('polygonZone2', null)];
  assert.deepEqual(markUnmatchedPolygonSlots(results, epl), []);
  assert.ok(results.every((r) => r.isOptional && r.polygonSlotUnmatched === undefined));
});
