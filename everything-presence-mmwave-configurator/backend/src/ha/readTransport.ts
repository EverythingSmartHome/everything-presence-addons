import { EntityRegistryEntry } from './types';

/**
 * Area registry entry from Home Assistant
 */
export interface AreaRegistryEntry {
  area_id: string;
  name: string;
  picture: string | null;
  aliases: string[];
  floor_id: string | null;
  icon: string | null;
  labels: string[];
}

/**
 * Entity state as returned by Home Assistant
 */
export interface EntityState {
  entity_id: string;
  state: string;
  attributes: Record<string, unknown>;
  last_changed: string;
  last_updated: string;
}

/**
 * Device registry entry from Home Assistant
 */
export interface DeviceRegistryEntry {
  id: string;
  name: string | null;
  name_by_user: string | null;
  manufacturer: string | null;
  model: string | null;
  sw_version: string | null;
  hw_version: string | null;
  serial_number: string | null;
  area_id: string | null;
  disabled_by: string | null;
  config_entries: string[];
  identifiers: Array<[string, string]>;
  /** e.g. [['mac', 'aa:bb:cc:dd:ee:ff']]; absent from some fallbacks. */
  connections?: Array<[string, string]> | null;
}

/**
 * Device registry read with a completeness flag (see IHaReadTransport.listDevicesDetailed).
 */
export interface DeviceRegistryReadResult {
  devices: DeviceRegistryEntry[];
  complete: boolean;
}

/**
 * Entity registry read with a completeness flag (see IHaReadTransport.listEntityRegistryDetailed).
 */
export interface EntityRegistryReadResult {
  entries: EntityRegistryEntry[];
  complete: boolean;
}

/**
 * Target selector for triggers/conditions/services
 */
export interface HaTarget {
  entity_id?: string[];
  device_id?: string[];
  area_id?: string[];
  label_id?: string[];
}

/**
 * Callback for state change events
 */
export type StateChangeCallback = (
  entityId: string,
  newState: EntityState | null,
  oldState: EntityState | null
) => void;

/**
 * Interface for reading from Home Assistant.
 * Implementations: WebSocket (real-time) or REST (polling fallback).
 */
export interface IHaReadTransport {
  /**
   * The currently active transport type
   */
  readonly activeTransport: 'websocket' | 'rest';

  /**
   * Whether the transport is currently connected
   */
  readonly isConnected: boolean;

  /**
   * When the connection was lost (ms since epoch), or null while connected.
   * Only transports that hold a connection (WebSocket) report it.
   */
  readonly disconnectedSince?: number | null;

  // ─────────────────────────────────────────────────────────────────
  // Discovery
  // ─────────────────────────────────────────────────────────────────

  /**
   * List all devices from the device registry
   */
  listDevices(): Promise<DeviceRegistryEntry[]>;

  /**
   * List the device registry and say whether the result is authoritative.
   * `complete` is true only for a full registry read (WebSocket
   * config/device_registry/list, or REST /config/device_registry 200). The
   * template fallback only sees devices that have states, so it, transport
   * fallbacks and errors report `complete: false`: callers must not conclude
   * from them that a device no longer exists. Never throws.
   */
  listDevicesDetailed(): Promise<DeviceRegistryReadResult>;

  /**
   * List all entities from the entity registry
   */
  listEntityRegistry(): Promise<EntityRegistryEntry[]>;

  /**
   * List the entity registry and say whether the result is authoritative.
   * `complete` is true only for a full registry read (WebSocket
   * config/entity_registry/list, or REST /config/entity_registry 200). Template
   * fallbacks, transport fallbacks and errors report `complete: false`, so callers
   * must not conclude from them that a device has no entities. Never throws.
   */
  listEntityRegistryDetailed(): Promise<EntityRegistryReadResult>;

  /** Update the user-facing registry name without changing the entity ID. */
  updateEntityRegistryName(entityId: string, name: string | null): Promise<void>;

  /**
   * List all areas from the area registry
   */
  listAreaRegistry(): Promise<AreaRegistryEntry[]>;

  /**
   * List services applicable to a target (WebSocket only in HA).
   */
  getServicesForTarget(target: HaTarget, expandGroup?: boolean): Promise<string[]>;

  /**
   * List all services for a given domain registered in Home Assistant.
   * Used for manual service selection when auto-discovery fails.
   * @param domain - Service domain (e.g., "esphome", "light", "switch")
   * @returns Array of fully qualified service names (e.g., "esphome.device_get_build_flags")
   */
  getServicesByDomain(domain: string): Promise<string[]>;

  // ─────────────────────────────────────────────────────────────────
  // State Queries
  // ─────────────────────────────────────────────────────────────────

  /**
   * Get the current state of a single entity
   */
  getState(entityId: string): Promise<EntityState | null>;

  /**
   * Get the current states of multiple entities (bulk query)
   */
  getStates(entityIds: string[]): Promise<Map<string, EntityState>>;

  /**
   * Get all states (use with caution - can be large)
   */
  getAllStates(): Promise<EntityState[]>;

  // ─────────────────────────────────────────────────────────────────
  // Real-time Subscriptions
  // ─────────────────────────────────────────────────────────────────

  /**
   * Subscribe to state changes for specific entities.
   * For WebSocket: Uses HA's state_changed events
   * For REST: Uses polling
   *
   * @param entityIds - Entity IDs to subscribe to (empty = all)
   * @param callback - Called when state changes
   * @returns Subscription ID for unsubscribing
   */
  subscribeToStateChanges(
    entityIds: string[],
    callback: StateChangeCallback
  ): string;

  /**
   * Unsubscribe from state changes
   */
  unsubscribe(subscriptionId: string): void;

  /**
   * Unsubscribe all subscriptions
   */
  unsubscribeAll(): void;

  // ─────────────────────────────────────────────────────────────────
  // Connection Management
  // ─────────────────────────────────────────────────────────────────

  /**
   * Connect to Home Assistant
   */
  connect(): Promise<void>;

  /**
   * Disconnect from Home Assistant
   */
  disconnect(): void;

  /**
   * Wait until the transport is ready
   */
  waitUntilReady(): Promise<void>;
}

/**
 * Configuration for creating a read transport
 */
export interface ReadTransportConfig {
  baseUrl: string;
  token: string;
  mode: 'supervisor' | 'standalone';
}

/**
 * Options for the transport factory
 */
export interface TransportFactoryOptions {
  /**
   * Timeout for WebSocket connection test (ms)
   * @default 5000
   */
  wsConnectionTimeout?: number;

  /**
   * Whether to prefer WebSocket even if REST is available
   * @default true
   */
  preferWebSocket?: boolean;

  /**
   * Polling interval for REST transport (ms)
   * @default 1000
   */
  restPollingInterval?: number;
}

/**
 * Read the device registry with its completeness flag, treating any failure
 * (including a transport without the method) as an incomplete, empty read.
 */
export async function readDevicesDetailed(
  transport: Partial<Pick<IHaReadTransport, 'listDevicesDetailed'>>
): Promise<DeviceRegistryReadResult> {
  try {
    if (typeof transport.listDevicesDetailed !== 'function') {
      return { devices: [], complete: false };
    }
    const result = await transport.listDevicesDetailed();
    if (!result || !Array.isArray(result.devices)) {
      return { devices: [], complete: false };
    }
    return { devices: result.devices, complete: result.complete === true };
  } catch {
    return { devices: [], complete: false };
  }
}

/**
 * Read the entity registry with its completeness flag, treating any failure
 * (including a transport without the method) as an incomplete, empty read.
 */
export async function readEntityRegistryDetailed(
  transport: Partial<Pick<IHaReadTransport, 'listEntityRegistryDetailed'>>
): Promise<EntityRegistryReadResult> {
  try {
    if (typeof transport.listEntityRegistryDetailed !== 'function') {
      return { entries: [], complete: false };
    }
    const result = await transport.listEntityRegistryDetailed();
    if (!result || !Array.isArray(result.entries)) {
      return { entries: [], complete: false };
    }
    return { entries: result.entries, complete: result.complete === true };
  } catch {
    return { entries: [], complete: false };
  }
}
