/**
 * Helpers for reporting polygon zone slots (polygonZoneN / polygonExclusionN /
 * polygonEntryN) that have no entity mapped.
 *
 * Polygon slots are `required: false` in the device profiles because older
 * firmware has no polygon support. Once a device does support polygons, though,
 * an unmatched slot means zones drawn in it can't be saved, so it must be
 * reported like a missing required entity.
 */

export type PolygonSlotFamily = 'polygon' | 'polygonExclusion' | 'polygonEntry';

const POLYGON_SLOT_FAMILIES: ReadonlySet<string> = new Set<PolygonSlotFamily>([
  'polygon',
  'polygonExclusion',
  'polygonEntry',
]);

/** Minimal shape of a profile entity definition needed here. */
export interface PolygonSlotDefinition {
  category?: string;
  zoneType?: string;
}

export interface UnmappedPolygonSlotOptions {
  /**
   * The device firmware only supports polygon zones (see isPolygonOnlyDevice).
   * Zone and exclusion slots are then expected even when none is mapped.
   */
  polygonOnly?: boolean;
}

export const getPolygonSlotFamily = (def: PolygonSlotDefinition | undefined): PolygonSlotFamily | null => {
  if (!def || def.category !== 'zone' || !def.zoneType) return null;
  return POLYGON_SLOT_FAMILIES.has(def.zoneType) ? (def.zoneType as PolygonSlotFamily) : null;
};

/**
 * Return the polygon slot keys from the profile that have no mapping, in profile order.
 *
 * - Zone and exclusion slots are reported when any zone or exclusion slot is
 *   mapped, or when the firmware is polygon-only.
 * - Entry slots are reported only when an entry slot is mapped (not every
 *   firmware with polygon zones has polygon entry zones).
 * - Profiles without polygon slots (e.g. EP1) report nothing.
 */
export const getUnmappedPolygonSlotKeys = (
  profileEntities: Record<string, PolygonSlotDefinition> | undefined | null,
  isMapped: (key: string) => boolean,
  options: UnmappedPolygonSlotOptions = {},
): string[] => {
  if (!profileEntities) return [];

  const slots: Array<{ key: string; family: PolygonSlotFamily; mapped: boolean }> = [];
  for (const [key, def] of Object.entries(profileEntities)) {
    const family = getPolygonSlotFamily(def);
    if (!family) continue;
    slots.push({ key, family, mapped: isMapped(key) });
  }
  if (slots.length === 0) return [];

  const zoneSupported =
    options.polygonOnly === true ||
    slots.some((s) => s.mapped && (s.family === 'polygon' || s.family === 'polygonExclusion'));
  const entrySupported = slots.some((s) => s.mapped && s.family === 'polygonEntry');

  return slots
    .filter((s) => {
      if (s.mapped) return false;
      return s.family === 'polygonEntry' ? entrySupported : zoneSupported;
    })
    .map((s) => s.key);
};
