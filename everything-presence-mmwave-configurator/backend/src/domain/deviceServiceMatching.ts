import type { IHaReadTransport } from '../ha/readTransport';

/** Service mapping keys the add-on resolves per device, by ESPHome service suffix. */
export const KNOWN_SERVICE_SUFFIXES: Record<string, string> = {
  getBuildFlags: '_get_build_flags',
  setUpdateManifest: '_set_update_manifest',
};

export type ServiceLookupTransport = Partial<
  Pick<IHaReadTransport, 'getServicesForTarget' | 'getServicesByDomain' | 'activeTransport'>
>;

export interface DeviceServiceMatch {
  /** Known service keys resolved for the device. */
  serviceMappings: Record<string, string>;
  /**
   * Whether Home Assistant's services could be read at all. False when the transport has no
   * service lookup (REST) or every lookup failed: then "no services" proves nothing.
   */
  servicesKnown: boolean;
  /** Whether a fully qualified service belongs to this device (by device target or its own node name). */
  ownsService(service: string): Promise<boolean>;
}

/**
 * Node-name spellings a device's services may use: the ESPHome identifier as stored, and the
 * same name with hyphens as underscores. Each candidate is only accepted when Home Assistant
 * actually lists that service, so an extra spelling can never invent a service.
 */
const nodeVariants = (node: string | undefined): string[] =>
  node ? [...new Set([node, node.replace(/-/g, '_')])] : [];

/**
 * Resolve the known ESPHome services of ONE device, scoped to that device:
 * 1. services Home Assistant lists for the device id (`getServicesForTarget`), matched by suffix;
 * 2. otherwise `esphome.<node><suffix>`, only when that service exists in the esphome domain.
 *
 * `nodeName` must come from this device's own registry record, and the caller decides whether
 * the device may use the node-name fallback at all (e.g. not for another integration's record
 * or a stale entry without entities). Services are never taken from another device (#441).
 * Never throws: lookups that fail count as "no services".
 */
export const matchDeviceServices = async (
  transport: ServiceLookupTransport | undefined,
  deviceId: string,
  nodeName: string | undefined
): Promise<DeviceServiceMatch> => {
  const lookupSupported =
    Boolean(transport) &&
    transport?.activeTransport !== 'rest' &&
    (typeof transport?.getServicesForTarget === 'function' || typeof transport?.getServicesByDomain === 'function');
  let lookupSucceeded = false;

  let forTarget: string[] = [];
  if (lookupSupported && typeof transport?.getServicesForTarget === 'function') {
    try {
      forTarget = (await transport.getServicesForTarget({ device_id: [deviceId] })) ?? [];
      lookupSucceeded = true;
    } catch {
      forTarget = [];
    }
  }
  let domainServices: string[] | null = null;
  const domain = async (): Promise<string[]> => {
    if (domainServices === null) {
      domainServices = [];
      if (lookupSupported && typeof transport?.getServicesByDomain === 'function') {
        try {
          domainServices = (await transport.getServicesByDomain('esphome')) ?? [];
          lookupSucceeded = true;
        } catch {
          domainServices = [];
        }
      }
    }
    return domainServices;
  };
  // Without a successful device-target read, the domain read decides whether services are known.
  if (lookupSupported && !lookupSucceeded) await domain();
  const nodes = nodeVariants(nodeName);

  const serviceMappings: Record<string, string> = {};
  for (const [key, suffix] of Object.entries(KNOWN_SERVICE_SUFFIXES)) {
    const viaTarget = forTarget.find((service) => service.endsWith(suffix));
    if (viaTarget) {
      serviceMappings[key] = viaTarget;
      continue;
    }
    for (const node of nodes) {
      const viaNode = `esphome.${node}${suffix}`;
      if ((await domain()).includes(viaNode)) {
        serviceMappings[key] = viaNode;
        break;
      }
    }
  }

  const ownsService = async (service: string): Promise<boolean> => {
    if (forTarget.includes(service)) return true;
    if (!nodes.some((node) => service.startsWith(`esphome.${node}_`))) return false;
    return (await domain()).includes(service);
  };

  return { serviceMappings, servicesKnown: lookupSupported && lookupSucceeded, ownsService };
};
