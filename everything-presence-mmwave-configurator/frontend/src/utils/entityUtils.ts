import type { EntityMappings } from '../api/types';

/**
 * Extract entity name prefix from a known entity mapping.
 * e.g., "binary_sensor.everything_presence_lite_285460_occupancy" -> "everything_presence_lite_285460"
 */
export const extractPrefixFromEntity = (entityId: string, knownSuffix: string): string | null => {
  // Remove domain prefix (e.g., "binary_sensor.")
  const withoutDomain = entityId.replace(/^[^.]+\./, '');
  // Remove known suffix to get the device prefix
  if (withoutDomain.endsWith(knownSuffix)) {
    return withoutDomain.slice(0, -knownSuffix.length);
  }
  return null;
};

/**
 * Derive entity prefix from entityMappings by looking at known entities.
 * This is more reliable than entityNamePrefix which may be corrupted.
 *
 * Use this instead of room.entityNamePrefix when constructing entity IDs
 * to avoid issues with corrupted prefix values.
 */
export const deriveEntityPrefix = (mappings: EntityMappings | undefined): string | null => {
  if (!mappings) return null;

  // Try to extract from presenceEntity (most reliable - always present)
  if (mappings.presenceEntity) {
    const prefix = extractPrefixFromEntity(mappings.presenceEntity, '_occupancy');
    if (prefix) return prefix;
  }

  // Try maxDistanceEntity
  if (mappings.maxDistanceEntity) {
    const prefix = extractPrefixFromEntity(mappings.maxDistanceEntity, '_max_distance');
    if (prefix) return prefix;
  }

  // Try installationAngleEntity
  if (mappings.installationAngleEntity) {
    const prefix = extractPrefixFromEntity(mappings.installationAngleEntity, '_installation_angle');
    if (prefix) return prefix;
  }

  // Try trackingTargetCountEntity
  if (mappings.trackingTargetCountEntity) {
    const prefix = extractPrefixFromEntity(mappings.trackingTargetCountEntity, '_zone_1_target_count');
    if (prefix) return prefix;
  }

  // Try polygonZonesEnabledEntity
  if (mappings.polygonZonesEnabledEntity) {
    const prefix = extractPrefixFromEntity(mappings.polygonZonesEnabledEntity, '_polygon_zones');
    if (prefix) return prefix;
  }

  return null;
};

/**
 * Get the effective entity prefix for a room.
 * First tries to derive from entityMappings, then falls back to entityNamePrefix.
 */
export const getEffectiveEntityPrefix = (
  entityMappings: EntityMappings | undefined,
  entityNamePrefix: string | undefined
): string | null => {
  const derived = deriveEntityPrefix(entityMappings);
  return derived || entityNamePrefix || null;
};

/** Device-mapping keys (canonical first, then legacy alias) and the entity suffix each one carries. */
const MAPPING_PREFIX_SOURCES: Array<{ keys: string[]; suffix: string }> = [
  { keys: ['presenceEntity', 'presence'], suffix: '_occupancy' },
  { keys: ['maxDistanceEntity', 'maxDistance'], suffix: '_max_distance' },
  { keys: ['installationAngleEntity', 'installationAngle'], suffix: '_installation_angle' },
  { keys: ['polygonZonesEnabledEntity', 'polygonZonesEnabled'], suffix: '_polygon_zones' },
  { keys: ['zone1BeginX'], suffix: '_zone_1_begin_x' },
  { keys: ['zone1Occupancy', 'zone1OccupancyEntity'], suffix: '_zone_1_occupancy' },
  { keys: ['zone1TargetCount', 'zone1TargetCountEntity'], suffix: '_zone_1_target_count' },
];

/**
 * Derive the entity prefix from a stored device mapping's own entity ids
 * (`DeviceMapping.mappings`, keyed by profile entity key).
 * e.g. { presenceEntity: "binary_sensor.epl_abc_occupancy" } -> "epl_abc".
 */
export const derivePrefixFromMappingEntities = (
  mappingEntities: Record<string, string> | null | undefined
): string | null => {
  if (!mappingEntities) return null;
  for (const { keys, suffix } of MAPPING_PREFIX_SOURCES) {
    for (const key of keys) {
      const entityId = mappingEntities[key];
      if (typeof entityId !== 'string' || !entityId) continue;
      const prefix = extractPrefixFromEntity(entityId, suffix);
      if (prefix) return prefix;
    }
  }
  return null;
};

/**
 * Resolve the best available entity prefix across room state, saved mappings,
 * and legacy device discovery fields. When none of those carries one (for example
 * a mapping moved to a new device record without its ESPHome node name, and a room
 * whose legacy entity mappings were set aside), the prefix is derived from the
 * device mapping's own entity ids.
 */
export const resolveEntityPrefix = (args: {
  entityMappings?: EntityMappings;
  entityNamePrefix?: string | null;
  mappingPrefix?: string | null;
  devicePrefix?: string | null;
  mappingEntities?: Record<string, string> | null;
}): string | null => {
  const derived = deriveEntityPrefix(args.entityMappings);
  const explicitPrefix = args.entityNamePrefix?.trim();
  const mappingPrefix = args.mappingPrefix?.trim();
  const devicePrefix = args.devicePrefix?.trim();

  return (
    derived ||
    explicitPrefix ||
    mappingPrefix ||
    devicePrefix ||
    derivePrefixFromMappingEntities(args.mappingEntities) ||
    null
  );
};

/**
 * The entity-name prefix to send with a device zone read or write, or null when
 * the request cannot be made. A device with a stored mapping is read through its
 * device id (the backend resolves zone entities from the mapping and ignores the
 * prefix), so a missing prefix does not block it; an empty string is sent instead.
 */
export const zoneRequestPrefix = (prefix: string | null | undefined, hasDeviceMapping: boolean): string | null => {
  const trimmed = prefix?.trim();
  if (trimmed) return trimmed;
  return hasDeviceMapping ? '' : null;
};

type ZoneEntityDefinition = { category?: string; zoneType?: string; coord?: string };

const RECT_ZONE_TYPES = new Set(['regular', 'exclusion', 'entry']);
const RECT_COORDS = new Set(['beginX', 'endX', 'beginY', 'endY']);

/**
 * Whether a device mapping holds an entity for every rectangle-zone coordinate the
 * profile defines. Only then is an empty zone read trustworthy (the device really has
 * no zones) rather than a sign that the zone entities could not be resolved.
 */
export const mappingHasEveryRectZoneKey = (
  mappingEntities: Record<string, string> | null | undefined,
  profileEntities: Record<string, ZoneEntityDefinition> | null | undefined
): boolean => {
  if (!mappingEntities || !profileEntities) return false;
  const zoneKeys = Object.entries(profileEntities)
    .filter(
      ([, def]) =>
        def?.category === 'zone' &&
        RECT_ZONE_TYPES.has(def.zoneType ?? '') &&
        RECT_COORDS.has(def.coord ?? '')
    )
    .map(([key]) => key);
  if (zoneKeys.length === 0) return false;
  return zoneKeys.every((key) => typeof mappingEntities[key] === 'string' && mappingEntities[key].length > 0);
};

/**
 * Whether rectangle zones read from the device may replace the room's stored zones:
 * only after a non-empty read, or when the mapping resolves every zone entity. An
 * empty read is otherwise kept out of storage so cached zones are not wiped.
 */
export const shouldPersistDeviceZones = (
  deviceZones: unknown[] | null | undefined,
  mappingEntities: Record<string, string> | null | undefined,
  profileEntities: Record<string, ZoneEntityDefinition> | null | undefined
): boolean => {
  if (!Array.isArray(deviceZones)) return false;
  if (deviceZones.length > 0) return true;
  return mappingHasEveryRectZoneKey(mappingEntities, profileEntities);
};
