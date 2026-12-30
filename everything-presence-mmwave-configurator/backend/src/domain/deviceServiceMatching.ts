import type { DeviceRegistryEntry, IHaReadTransport } from '../ha/readTransport';
import { extractEsphomeNodeName } from './everythingPresenceDevices';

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
 * The ESPHome node name of a device record. Every firmware-service decision gets the node
 * name here, so its source (today the device-registry identifier) can be changed in one place.
 */
export const esphomeNodeNameFor = (device: DeviceRegistryEntry | undefined): string | undefined =>
  (device && extractEsphomeNodeName(device)) || undefined;

/**
 * Node-name spellings a device's services may use: the ESPHome identifier as stored, and the
 * same name with hyphens as underscores. Each candidate is only accepted when Home Assistant
 * actually lists that service, so an extra spelling can never invent a service.
 */
export const nodeVariants = (node: string | undefined): string[] =>
  node ? [...new Set([node, node.replace(/-/g, '_')])] : [];

/** The only action names a known service key may have for a device with this node name. */
export const expectedServiceNames = (key: string, node: string | undefined): string[] => {
  const suffix = KNOWN_SERVICE_SUFFIXES[key];
  if (!suffix) return [];
  return nodeVariants(node).map((variant) => `esphome.${variant}${suffix}`);
};

/** Whether `service` is exactly this node's action for a known key (`esphome.<node><suffix>`). */
export const isOwnKnownService = (key: string, service: string | undefined, node: string | undefined): boolean =>
  typeof service === 'string' && expectedServiceNames(key, node).includes(service);

export interface MatchDeviceServicesOptions {
  /**
   * Whether this node's action may be confirmed from the esphome domain list. When false
   * (no positive evidence that this record is the right one), only an exact name that Home
   * Assistant lists for the device id is accepted. Defaults to true.
   */
  domainFallback?: boolean;
}

/**
 * Resolve the known ESPHome services of ONE device. A known service is accepted only when it is
 * exactly `esphome.<node><suffix>` for this device's own node name (as stored, or with hyphens
 * as underscores) AND Home Assistant lists it: for the device id (`getServicesForTarget`), or,
 * when `domainFallback` allows, in the esphome domain. Matching by suffix alone is never done:
 * `get_services_for_target` can return other devices' ESPHome actions (#441). Without a node
 * name nothing is resolved.
 *
 * The caller decides whether the device may use the domain list at all (e.g. not a stale
 * duplicate entry). Never throws: lookups that fail count as "no services".
 */
export const matchDeviceServices = async (
  transport: ServiceLookupTransport | undefined,
  deviceId: string,
  nodeName: string | undefined,
  options: MatchDeviceServicesOptions = {}
): Promise<DeviceServiceMatch> => {
  const domainFallback = options.domainFallback ?? true;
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
  for (const key of Object.keys(KNOWN_SERVICE_SUFFIXES)) {
    const candidates = expectedServiceNames(key, nodeName);
    const viaTarget = candidates.find((service) => forTarget.includes(service));
    if (viaTarget) {
      serviceMappings[key] = viaTarget;
      continue;
    }
    if (!domainFallback) continue;
    for (const candidate of candidates) {
      if ((await domain()).includes(candidate)) {
        serviceMappings[key] = candidate;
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
