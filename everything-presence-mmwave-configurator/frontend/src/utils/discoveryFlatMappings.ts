/**
 * Converts the nested EntityMappings produced by entity discovery into the flat
 * DeviceMapping `mappings` record that is stored per device
 * (e.g. zoneConfigEntities.zone1.beginX -> zone1BeginX).
 */
import type { EntityMappings } from '../api/types';

/** Top-level keys that are discovery metadata, not entity IDs. */
const METADATA_KEYS = new Set(['discoveredAt', 'autoMatchedCount', 'manuallyMappedCount']);

const capitalize = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1);

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object';

/**
 * Flattens a group of zone-like entity sets, e.g.
 * { zone1: { beginX: 'number.a' } } with prefix 'zone' -> { zone1BeginX: 'number.a' }.
 */
const flattenEntitySets = (group: unknown, prefix: string, out: Record<string, string>): void => {
  if (!isObject(group)) return;
  for (const [setKey, setData] of Object.entries(group)) {
    if (!isObject(setData)) continue;
    const index = setKey.replace(prefix, '');
    for (const [prop, entityId] of Object.entries(setData)) {
      if (typeof entityId === 'string' && entityId) {
        out[`${prefix}${index}${capitalize(prop)}`] = entityId;
      }
    }
  }
};

/**
 * Flattens a group of single polygon entities, e.g.
 * { zone1: 'text.a' } with source 'zone' and target 'polygonZone' -> { polygonZone1: 'text.a' }.
 */
const flattenPolygonGroup = (
  group: unknown,
  sourcePrefix: string,
  targetPrefix: string,
  out: Record<string, string>,
): void => {
  if (!isObject(group)) return;
  for (const [key, entityId] of Object.entries(group)) {
    if (typeof entityId === 'string' && entityId) {
      out[`${targetPrefix}${key.replace(sourcePrefix, '')}`] = entityId;
    }
  }
};

export function discoveryMappingsToFlat(mappings: EntityMappings): Record<string, string> {
  const flat: Record<string, string> = {};
  const source = mappings as Record<string, unknown>;

  // Capture every top-level string that looks like an entity ID (contains a dot).
  // This covers legacy keys (presenceEntity) and profile keys (maxDistance, polygonZonesEnabled).
  for (const [key, value] of Object.entries(source)) {
    if (METADATA_KEYS.has(key)) continue;
    if (typeof value === 'string' && value.includes('.')) {
      flat[key] = value;
    }
  }

  // Rectangular zones: zoneConfigEntities.zone1.beginX -> zone1BeginX
  flattenEntitySets(source.zoneConfigEntities, 'zone', flat);

  // Rectangular exclusion zones: exclusion1.beginX -> exclusion1BeginX.
  // Discovery produces `exclusionZoneConfigEntities`; `exclusionZoneEntities` is accepted as a
  // legacy fallback, with the config key winning for any field present in both.
  flattenEntitySets(source.exclusionZoneEntities, 'exclusion', flat);
  flattenEntitySets(source.exclusionZoneConfigEntities, 'exclusion', flat);

  // Entry zones: entryZoneConfigEntities.entry1.beginX -> entry1BeginX
  flattenEntitySets(source.entryZoneConfigEntities, 'entry', flat);

  // Polygon zones: zone1 -> polygonZone1, exclusion1 -> polygonExclusion1, entry1 -> polygonEntry1
  flattenPolygonGroup(source.polygonZoneEntities, 'zone', 'polygonZone', flat);
  flattenPolygonGroup(source.polygonExclusionEntities, 'exclusion', 'polygonExclusion', flat);
  flattenPolygonGroup(source.polygonEntryEntities, 'entry', 'polygonEntry', flat);

  // Tracking targets: trackingTargets.target1.x -> target1X
  flattenEntitySets(source.trackingTargets, 'target', flat);

  // Settings entities are stored under their own key (e.g. 'maxDistance') so
  // deviceEntityService.getSettingsGrouped() can find them.
  if (isObject(source.settingsEntities)) {
    for (const [settingKey, entityId] of Object.entries(source.settingsEntities)) {
      if (typeof entityId === 'string' && entityId) {
        flat[settingKey] = entityId;
      }
    }
  }

  return flat;
}
