import WebSocket from 'ws';
import { v4 as uuidv4 } from 'uuid';
import { logger } from '../logger';
import { EntityRegistryEntry, HaWsMessage } from './types';
import { RestReadTransport } from './restReadTransport';
import { isSslVerificationDisabled } from './haHttp';
import {
  IHaReadTransport,
  ReadTransportConfig,
  EntityState,
  DeviceRegistryEntry,
  AreaRegistryEntry,
  EntityRegistryReadResult,
  DeviceRegistryReadResult,
  StateChangeCallback,
  HaTarget,
} from './readTransport';

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (reason?: unknown) => void;
}

/** Timing knobs; production uses the defaults, tests shorten them. */
export interface WsReadTransportOptions {
  /** How long call() waits for an authenticated connection before failing (REST fallbacks then apply). */
  readyTimeoutMs?: number;
  /** How long a sent request waits for its response. */
  requestTimeoutMs?: number;
  /** Delay before reconnecting after the socket closes. */
  reconnectDelayMs?: number;
  /** Time limit for the WebSocket handshake plus authentication. */
  connectionTimeoutMs?: number;
}

const DEFAULT_READY_TIMEOUT_MS = 10_000;
const DEFAULT_REQUEST_TIMEOUT_MS = 10_000;
const DEFAULT_RECONNECT_DELAY_MS = 5_000;
const DEFAULT_CONNECTION_TIMEOUT_MS = 10_000;

interface Subscription {
  id: string;
  entityIds: Set<string>; // Empty = all entities
  callback: StateChangeCallback;
  haSubscriptionId?: number;
  activationPromise?: Promise<void> | null;
}

/**
 * WebSocket-based read transport for Home Assistant.
 *
 * Provides real-time state updates and efficient bulk queries
 * via the Home Assistant WebSocket API.
 */
export class WsReadTransport implements IHaReadTransport {
  readonly activeTransport = 'websocket' as const;

  private readonly config: ReadTransportConfig;
  private socket?: WebSocket;
  private nextId = 1;
  private pending = new Map<number, PendingRequest>();
  private subscriptions = new Map<string, Subscription>();
  private readyPromise: Promise<void>;
  private setReady!: () => void;
  private rejectReady!: (reason?: unknown) => void;
  /**
   * Whether readyPromise has settled. On close a new promise replaces it only once it has
   * settled, so callers waiting during one outage (which may see several failed reconnects,
   * each closing a socket) are all released by the next auth_ok.
   */
  private readySettled = false;
  private _isConnected = false;
  /** When the connection was lost (construction time before the first auth_ok); null while connected. */
  private _disconnectedSince: number | null = Date.now();
  private reconnectTimeout?: NodeJS.Timeout;
  private restFallback?: RestReadTransport;
  private readonly readyTimeoutMs: number;
  private readonly requestTimeoutMs: number;
  private readonly reconnectDelayMs: number;
  private readonly connectionTimeoutMs: number;

  constructor(config: ReadTransportConfig, options: WsReadTransportOptions = {}) {
    this.config = config;
    this.readyTimeoutMs = options.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS;
    this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.reconnectDelayMs = options.reconnectDelayMs ?? DEFAULT_RECONNECT_DELAY_MS;
    this.connectionTimeoutMs = options.connectionTimeoutMs ?? DEFAULT_CONNECTION_TIMEOUT_MS;
    this.readyPromise = this.createReadyPromise();
  }

  get isConnected(): boolean {
    return this._isConnected;
  }

  get disconnectedSince(): number | null {
    return this._disconnectedSince;
  }

  private getRestFallback(): RestReadTransport {
    if (!this.restFallback) {
      this.restFallback = new RestReadTransport(this.config);
    }
    return this.restFallback;
  }

  private createReadyPromise(): Promise<void> {
    this.readySettled = false;
    const promise = new Promise<void>((resolve, reject) => {
      this.setReady = resolve;
      this.rejectReady = reject;
    });
    // A rejection (auth_invalid) with nobody waiting must not become an unhandled rejection.
    promise.catch(() => undefined);
    return promise;
  }

  private markReady(): void {
    if (this.readySettled) {
      // Settled earlier (rejected by auth_invalid with no close since): start over resolved.
      this.readyPromise = Promise.resolve();
    } else {
      this.setReady();
    }
    this.readySettled = true;
  }

  private markReadyFailed(err: Error): void {
    if (this.readySettled) return;
    this.rejectReady(err);
    this.readySettled = true;
  }

  // ─────────────────────────────────────────────────────────────────
  // Connection Management
  // ─────────────────────────────────────────────────────────────────

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      // Build WebSocket URL from base URL
      // HA WebSocket is at /api/websocket, so we keep /api in the path
      const base = this.config.baseUrl.replace(/\/api\/?$/, '');
      const wsBase = base.replace(/^http/, 'ws');
      const url = `${wsBase}/api/websocket`;

      logger.info({ url }, 'WsReadTransport: Connecting to HA WebSocket');

      const socket = new WebSocket(url, ...(
        isSslVerificationDisabled()
          ? [{ rejectUnauthorized: false }]
          : []
      ));
      this.socket = socket;
      // Events from a socket that is no longer this.socket (replaced, or dropped by disconnect())
      // must not change the state of the current connection.
      const isCurrent = () => this.socket === socket;
      let authenticated = false;

      const connectionTimeout = setTimeout(() => {
        if (!authenticated) {
          logger.error('WsReadTransport: Connection timeout');
          socket.close();
          reject(new Error('WebSocket connection timeout'));
        }
      }, this.connectionTimeoutMs);

      socket.on('open', () => {
        logger.info('WsReadTransport: WebSocket opened, awaiting auth_required');
      });

      socket.on('message', (raw: WebSocket.Data) => {
        if (!isCurrent()) return;
        let parsed: HaWsMessage;
        try {
          parsed = JSON.parse(raw.toString());
        } catch (err) {
          logger.warn({ err, raw: raw.toString() }, 'WsReadTransport: Failed to parse message');
          return;
        }

        if (parsed.type === 'auth_required') {
          logger.debug('WsReadTransport: Sending auth token');
          this.sendRaw({ type: 'auth', access_token: this.config.token });
          return;
        }

        if (parsed.type === 'auth_invalid') {
          const msg = (parsed as any).message || 'Unknown auth error';
          logger.error({ reason: msg }, 'WsReadTransport: Auth invalid');
          clearTimeout(connectionTimeout);
          // Release waiting callers now (they fall back to REST); the close that follows
          // starts a fresh pending ready promise for the next attempt.
          this.markReadyFailed(new Error(`Auth invalid: ${msg}`));
          socket.close();
          reject(new Error(`Auth invalid: ${msg}`));
          return;
        }

        if (parsed.type === 'auth_ok') {
          logger.info('WsReadTransport: Authenticated successfully');
          clearTimeout(connectionTimeout);
          authenticated = true;
          this._isConnected = true;
          this._disconnectedSince = null;
          this.markReady();
          resolve();
          this.reactivateSubscriptions();
          return;
        }

        // Handle pending request responses
        if ('id' in parsed && this.pending.has(parsed.id)) {
          const pending = this.pending.get(parsed.id);
          if (pending) {
            this.pending.delete(parsed.id);
            pending.resolve(parsed);
          }
          return;
        }

        // Handle subscription events
        if (parsed.type === 'event') {
          this.handleEventMessage(parsed as any);
        }
      });

      socket.on('error', (err) => {
        logger.error({ err }, 'WsReadTransport: WebSocket error');
        if (!authenticated) {
          clearTimeout(connectionTimeout);
          reject(err);
        }
      });

      socket.on('close', (code, reason) => {
        clearTimeout(connectionTimeout);
        if (!authenticated) {
          // No-op when 'error' already rejected this attempt.
          reject(new Error('WebSocket closed before authentication'));
        }
        if (!isCurrent()) {
          logger.debug({ code }, 'WsReadTransport: Ignoring close of a replaced socket');
          return;
        }
        logger.warn({ code, reason: reason.toString() }, 'WsReadTransport: WebSocket closed');
        this._isConnected = false;
        if (this._disconnectedSince === null) {
          this._disconnectedSince = Date.now();
        }
        // In-flight activations fail with the pending requests below and clear their own
        // activationPromise; reactivateSubscriptions() resubscribes after the next auth_ok.
        this.subscriptions.forEach((subscription) => {
          subscription.haSubscriptionId = undefined;
        });
        const pending = Array.from(this.pending.values());
        this.pending.clear();
        pending.forEach((p) => p.reject(new Error('WebSocket connection closed')));

        // Keep one pending ready promise across the repeated closes of an outage (a failed
        // handshake emits 'error' then 'close'), so callers that started waiting earlier are
        // released by the next auth_ok. Replace it only once it has settled.
        if (this.readySettled) {
          this.readyPromise = this.createReadyPromise();
        }

        if (this.reconnectTimeout) {
          clearTimeout(this.reconnectTimeout);
        }
        this.reconnectTimeout = setTimeout(() => {
          this.reconnectTimeout = undefined;
          if (!isCurrent()) return;
          logger.info('WsReadTransport: Attempting reconnect');
          this.connect().catch((err) => {
            logger.error({ err }, 'WsReadTransport: Reconnect failed');
          });
        }, this.reconnectDelayMs);
      });
    });
  }

  disconnect(): void {
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = undefined;
    }
    const socket = this.socket;
    // Cleared first, so this socket's close event is treated as stale (no reconnect).
    this.socket = undefined;
    socket?.close();
    if (this._isConnected) {
      this._disconnectedSince = Date.now();
    }
    this._isConnected = false;
    const pending = Array.from(this.pending.values());
    this.pending.clear();
    pending.forEach((p) => p.reject(new Error('WebSocket transport disconnected')));
    this.subscriptions.forEach((subscription) => {
      subscription.haSubscriptionId = undefined;
      subscription.activationPromise = null;
    });
  }

  async waitUntilReady(): Promise<void> {
    return this.readyPromise;
  }

  // ─────────────────────────────────────────────────────────────────
  // Discovery
  // ─────────────────────────────────────────────────────────────────

  async listDevices(): Promise<DeviceRegistryEntry[]> {
    try {
      const response = (await this.call({
        type: 'config/device_registry/list',
      })) as HaWsMessage & { result?: DeviceRegistryEntry[] };

      if (response.type === 'result' && (response as any).success) {
        return (response as any).result ?? [];
      }

      logger.warn({ response }, 'WsReadTransport: Unexpected response when listing devices');
      return [];
    } catch (err) {
      logger.warn({ err }, 'WsReadTransport: listDevices failed, falling back to REST');
      const restTransport = this.getRestFallback();
      await restTransport.waitUntilReady();
      return restTransport.listDevices();
    }
  }

  /**
   * Only a successful config/device_registry/list call is complete. An unexpected response
   * or a fallback to REST is reported as incomplete.
   */
  async listDevicesDetailed(): Promise<DeviceRegistryReadResult> {
    try {
      const response = (await this.call({
        type: 'config/device_registry/list',
      })) as HaWsMessage & { result?: DeviceRegistryEntry[] };
      if (response.type === 'result' && (response as any).success) {
        const result = (response as any).result;
        return Array.isArray(result) ? { devices: result, complete: true } : { devices: [], complete: false };
      }
      logger.warn({ response }, 'WsReadTransport: Unexpected response when listing devices');
      return { devices: [], complete: false };
    } catch (err) {
      logger.warn({ err }, 'WsReadTransport: listDevicesDetailed failed, falling back to REST');
      try {
        const restTransport = this.getRestFallback();
        await restTransport.waitUntilReady();
        const { devices } = await restTransport.listDevicesDetailed();
        return { devices, complete: false };
      } catch (fallbackErr) {
        logger.warn({ err: fallbackErr }, 'WsReadTransport: REST device registry fallback failed');
        return { devices: [], complete: false };
      }
    }
  }

  async listEntityRegistry(): Promise<EntityRegistryEntry[]> {
    try {
      const response = (await this.call({
        type: 'config/entity_registry/list',
      })) as HaWsMessage & { result?: EntityRegistryEntry[] };

      if (response.type === 'result' && (response as any).success) {
        return (response as any).result ?? [];
      }

      logger.warn({ response }, 'WsReadTransport: Unexpected response when listing entities');
      return [];
    } catch (err) {
      logger.warn({ err }, 'WsReadTransport: listEntityRegistry failed, falling back to REST');
      const restTransport = this.getRestFallback();
      await restTransport.waitUntilReady();
      return restTransport.listEntityRegistry();
    }
  }

  /**
   * Only a successful config/entity_registry/list call is complete. An unexpected response
   * or a fallback to REST is reported as incomplete.
   */
  async listEntityRegistryDetailed(): Promise<EntityRegistryReadResult> {
    try {
      const response = (await this.call({
        type: 'config/entity_registry/list',
      })) as HaWsMessage & { result?: EntityRegistryEntry[] };

      if (response.type === 'result' && (response as any).success) {
        const result = (response as any).result;
        return { entries: Array.isArray(result) ? result : [], complete: Array.isArray(result) };
      }

      logger.warn({ response }, 'WsReadTransport: Unexpected response when listing entities');
      return { entries: [], complete: false };
    } catch (err) {
      logger.warn({ err }, 'WsReadTransport: listEntityRegistry failed, falling back to REST');
      try {
        const restTransport = this.getRestFallback();
        await restTransport.waitUntilReady();
        const { entries } = await restTransport.listEntityRegistryDetailed();
        return { entries, complete: false };
      } catch (fallbackErr) {
        logger.warn({ err: fallbackErr }, 'WsReadTransport: REST entity registry fallback failed');
        return { entries: [], complete: false };
      }
    }
  }

  async updateEntityRegistryName(entityId: string, name: string | null): Promise<void> {
    const response = await this.call({
      type: 'config/entity_registry/update',
      entity_id: entityId,
      name,
    }) as HaWsMessage;
    if (response.type !== 'result' || !response.success) {
      const message = (response as any).error?.message ?? 'Home Assistant rejected the registry update';
      throw new Error(message);
    }
  }

  async listAreaRegistry(): Promise<AreaRegistryEntry[]> {
    try {
      const response = (await this.call({
        type: 'config/area_registry/list',
      })) as HaWsMessage & { result?: AreaRegistryEntry[] };

      if (response.type === 'result' && (response as any).success) {
        return (response as any).result ?? [];
      }

      logger.warn({ response }, 'WsReadTransport: Unexpected response when listing areas');
      return [];
    } catch (err) {
      logger.warn({ err }, 'WsReadTransport: listAreaRegistry failed, falling back to REST');
      const restTransport = this.getRestFallback();
      await restTransport.waitUntilReady();
      return restTransport.listAreaRegistry();
    }
  }

  async getServicesForTarget(target: HaTarget, expandGroup: boolean = true): Promise<string[]> {
    const response = (await this.call({
      type: 'get_services_for_target',
      target,
      expand_group: expandGroup,
    })) as HaWsMessage & { result?: string[] };

    if (response.type === 'result' && (response as any).success) {
      return (response as any).result ?? [];
    }

    logger.warn({ response }, 'WsReadTransport: Unexpected response when listing services for target');
    return [];
  }

  async getServicesByDomain(domain: string): Promise<string[]> {
    const response = (await this.call({
      type: 'get_services',
    })) as HaWsMessage & { result?: Record<string, Record<string, unknown>> };

    if (response.type === 'result' && (response as any).success) {
      const allServices = (response as any).result ?? {};
      const domainServices: string[] = [];

      if (allServices[domain]) {
        for (const serviceName of Object.keys(allServices[domain])) {
          domainServices.push(`${domain}.${serviceName}`);
        }
      }

      return domainServices.sort();
    }

    logger.warn({ response, domain }, 'WsReadTransport: Unexpected response when listing services');
    return [];
  }

  // ─────────────────────────────────────────────────────────────────
  // State Queries
  // ─────────────────────────────────────────────────────────────────

  async getState(entityId: string): Promise<EntityState | null> {
    try {
      const states = await this.getStates([entityId]);
      return states.get(entityId) ?? null;
    } catch (err) {
      logger.warn({ err, entityId }, 'WsReadTransport: getState failed, falling back to REST');
      const restTransport = this.getRestFallback();
      await restTransport.waitUntilReady();
      return restTransport.getState(entityId);
    }
  }

  async getStates(entityIds: string[]): Promise<Map<string, EntityState>> {
    try {
      const allStates = await this.getAllStates();
      const result = new Map<string, EntityState>();

      const entityIdSet = new Set(entityIds);
      for (const state of allStates) {
        if (entityIdSet.has(state.entity_id)) {
          result.set(state.entity_id, state);
        }
      }

      return result;
    } catch (err) {
      logger.warn(
        { err, entityCount: entityIds.length },
        'WsReadTransport: getStates failed, falling back to REST'
      );
      const restTransport = this.getRestFallback();
      await restTransport.waitUntilReady();
      return restTransport.getStates(entityIds);
    }
  }

  async getAllStates(): Promise<EntityState[]> {
    try {
      const response = (await this.call({
        type: 'get_states',
      })) as HaWsMessage & { result?: EntityState[] };

      if (response.type === 'result' && (response as any).success) {
        return (response as any).result ?? [];
      }

      logger.warn({ response }, 'WsReadTransport: Unexpected response when getting states');
      return [];
    } catch (err) {
      logger.warn({ err }, 'WsReadTransport: getAllStates failed, falling back to REST');
      const restTransport = this.getRestFallback();
      await restTransport.waitUntilReady();
      return restTransport.getAllStates();
    }
  }

  // ─────────────────────────────────────────────────────────────────
  // Real-time Subscriptions
  // ─────────────────────────────────────────────────────────────────

  subscribeToStateChanges(entityIds: string[], callback: StateChangeCallback): string {
    const subscriptionId = uuidv4();

    this.subscriptions.set(subscriptionId, {
      id: subscriptionId,
      entityIds: new Set(entityIds),
      callback,
      activationPromise: null,
    });

    const subscription = this.subscriptions.get(subscriptionId);
    if (subscription) {
      void this.activateSubscription(subscription);
    }

    logger.debug(
      { subscriptionId, entityCount: entityIds.length },
      'WsReadTransport: Created state subscription'
    );

    return subscriptionId;
  }

  unsubscribe(subscriptionId: string): void {
    const subscription = this.subscriptions.get(subscriptionId);
    if (subscription?.haSubscriptionId !== undefined) {
      void this.deactivateSubscription(subscription);
    }
    this.subscriptions.delete(subscriptionId);
    logger.debug({ subscriptionId }, 'WsReadTransport: Removed state subscription');
  }

  unsubscribeAll(): void {
    for (const subscription of this.subscriptions.values()) {
      if (subscription.haSubscriptionId !== undefined) {
        void this.deactivateSubscription(subscription);
      }
    }
    this.subscriptions.clear();
    logger.debug('WsReadTransport: Removed all state subscriptions');
  }

  private reactivateSubscriptions(): void {
    for (const subscription of this.subscriptions.values()) {
      void this.activateSubscription(subscription);
    }
  }

  private async activateSubscription(subscription: Subscription): Promise<void> {
    if (subscription.haSubscriptionId !== undefined) return;
    if (subscription.activationPromise) return subscription.activationPromise;

    subscription.activationPromise = (async () => {
      // call() waits (bounded) for readiness; if that times out, reactivateSubscriptions() retries on auth_ok.
      const response = subscription.entityIds.size === 0
        ? (await this.call({
          type: 'subscribe_events',
          event_type: 'state_changed',
        })) as HaWsMessage & { success?: boolean; id?: number }
        : (await this.call({
          type: 'subscribe_trigger',
          trigger: Array.from(subscription.entityIds).map((entityId) => ({
            platform: 'state',
            entity_id: entityId,
          })),
        })) as HaWsMessage & { success?: boolean; id?: number };

      subscription.haSubscriptionId =
        response.type === 'result' && typeof response.id === 'number'
          ? response.id
          : undefined;
      logger.info(
        {
          subscriptionId: subscription.id,
          entityCount: subscription.entityIds.size,
          mode: subscription.entityIds.size === 0 ? 'all-events' : 'targeted-triggers',
        },
        'WsReadTransport: Activated state subscription'
      );
    })()
      .catch((err) => {
        logger.error(
          { err, subscriptionId: subscription.id, entityCount: subscription.entityIds.size },
          'WsReadTransport: Failed to activate state subscription'
        );
      })
      .finally(() => {
        subscription.activationPromise = null;
      });

    return subscription.activationPromise;
  }

  private async deactivateSubscription(subscription: Subscription): Promise<void> {
    if (subscription.haSubscriptionId === undefined) {
      subscription.activationPromise = null;
      return;
    }

    try {
      await this.call({
        type: 'unsubscribe_events',
        subscription: subscription.haSubscriptionId,
      });
      logger.info({ subscriptionId: subscription.id }, 'WsReadTransport: Deactivated state subscription');
    } catch (err) {
      logger.warn({ err, subscriptionId: subscription.id }, 'WsReadTransport: Failed to deactivate state subscription');
    } finally {
      subscription.haSubscriptionId = undefined;
      subscription.activationPromise = null;
    }
  }

  private handleEventMessage(parsed: any): void {
    const subscription = typeof parsed.id === 'number'
      ? Array.from(this.subscriptions.values()).find((candidate) => candidate.haSubscriptionId === parsed.id)
      : undefined;

    if (!subscription) {
      return;
    }

    if (parsed.event?.event_type === 'state_changed') {
      this.handleStateChanged(subscription, parsed.event.data);
      return;
    }

    const trigger = parsed.event?.variables?.trigger;
    const entityId = trigger?.entity_id;
    const oldState = trigger?.from_state ?? null;
    const newState = trigger?.to_state ?? null;

    if (typeof entityId === 'string') {
      this.dispatchStateChange(subscription, entityId, newState, oldState);
    }
  }

  private handleStateChanged(subscription: Subscription, data: {
    entity_id: string;
    old_state: EntityState | null;
    new_state: EntityState | null;
  }): void {
    const { entity_id, old_state, new_state } = data;

    this.dispatchStateChange(subscription, entity_id, new_state, old_state);
  }

  private dispatchStateChange(
    subscription: Subscription,
    entityId: string,
    newState: EntityState | null,
    oldState: EntityState | null
  ): void {
    if (subscription.entityIds.size > 0 && !subscription.entityIds.has(entityId)) {
      return;
    }

    try {
      subscription.callback(entityId, newState, oldState);
    } catch (err) {
      logger.error({ err, subscriptionId: subscription.id }, 'WsReadTransport: Subscription callback error');
    }
  }

  // ─────────────────────────────────────────────────────────────────
  // Internal Helpers
  // ─────────────────────────────────────────────────────────────────

  private sendRaw(payload: unknown): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      logger.warn('WsReadTransport: Socket not open, dropping message');
      return;
    }
    this.socket.send(JSON.stringify(payload));
  }

  /** Wait for an authenticated connection, failing after timeoutMs instead of waiting forever. */
  private waitForReady(timeoutMs: number): Promise<void> {
    const ready = this.readyPromise;
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`WebSocket not ready after ${timeoutMs} ms`));
      }, timeoutMs);
      ready.then(
        () => {
          clearTimeout(timer);
          resolve();
        },
        (err) => {
          clearTimeout(timer);
          reject(err);
        }
      );
    });
  }

  private async call(command: Record<string, unknown>): Promise<unknown> {
    await this.waitForReady(this.readyTimeoutMs);
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      throw new Error('WebSocket not open');
    }
    const id = this.nextId++;

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error('WS request timed out'));
        }
      }, this.requestTimeoutMs);
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (reason) => {
          clearTimeout(timer);
          reject(reason);
        },
      });
      this.sendRaw({ id, ...command });
    });
  }
}
