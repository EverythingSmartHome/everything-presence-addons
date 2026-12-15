/**
 * Why a firmware check cannot run for a device, in words the firmware dialog shows.
 *
 * The check calls the device's ESPHome build-flags service through its stored
 * device mapping. When the mapping or that service mapping is missing, the dialog
 * must say so and point to Re-sync Entities, instead of sitting on its idle text.
 */

export type FirmwareServiceKey = 'getBuildFlags' | 'setUpdateManifest';

const SERVICE_NAMES: Record<FirmwareServiceKey, string> = {
  getBuildFlags: 'get_build_flags',
  setUpdateManifest: 'set_update_manifest',
};

type MappingLike = { serviceMappings?: Record<string, string> } | null | undefined;

/** Null when the service is mapped; otherwise the reason to show. */
export const firmwareServiceProblem = (
  mapping: MappingLike,
  serviceKey: FirmwareServiceKey,
  label: string,
): string | null => {
  if (!mapping) {
    return (
      'No entity mapping is stored for this device, so its firmware services cannot be found. ' +
      'Run Re-sync Entities for this device in Settings, then check for updates again.'
    );
  }
  const service = mapping.serviceMappings?.[serviceKey];
  if (typeof service === 'string' && service.trim()) return null;
  return (
    `${label} service (${SERVICE_NAMES[serviceKey]}) is not mapped for this device. ` +
    'Run Re-sync Entities for this device in Settings and confirm the firmware services, then check for updates again.'
  );
};
