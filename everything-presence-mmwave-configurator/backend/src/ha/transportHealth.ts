import { logger } from '../logger';
import type { IHaReadTransport } from './readTransport';

/**
 * How long the WebSocket read transport may stay disconnected before /api/health may report
 * unhealthy. Generous, so a normal Home Assistant restart (with its reconnect attempts)
 * never trips it.
 */
export const WS_UNHEALTHY_AFTER_MS = 5 * 60_000;
/** How long a Home Assistant reachability probe result is reused. */
export const HA_PROBE_CACHE_MS = 60_000;
/** Time limit for one reachability probe, so the health check always answers quickly. */
export const HA_PROBE_TIMEOUT_MS = 5_000;

export interface ReadTransportHealth {
  healthy: boolean;
  /** How long the WebSocket has been disconnected, when it is. */
  disconnectedForMs?: number;
  /** True when the WebSocket has been disconnected for longer than the window. */
  exceededWindow?: boolean;
}

type HealthTransport = Pick<IHaReadTransport, 'activeTransport' | 'disconnectedSince'>;

/**
 * Health of the read transport. Unhealthy only when the transport is a WebSocket that has
 * been disconnected for longer than thresholdMs while Home Assistant itself is reachable
 * (haReachable === true): HA is up but the WebSocket cannot recover. While HA is down, or
 * its reachability is unknown, the transport keeps retrying by itself, so it is healthy.
 */
export function evaluateReadTransportHealth(
  transport: HealthTransport | undefined,
  now: number = Date.now(),
  thresholdMs: number = WS_UNHEALTHY_AFTER_MS,
  haReachable?: boolean
): ReadTransportHealth {
  if (!transport || transport.activeTransport !== 'websocket') {
    return { healthy: true };
  }
  const since = transport.disconnectedSince;
  if (since === null || since === undefined) {
    return { healthy: true };
  }
  const disconnectedForMs = Math.max(0, now - since);
  if (disconnectedForMs <= thresholdMs) {
    return { healthy: true, disconnectedForMs };
  }
  return { healthy: haReachable !== true, disconnectedForMs, exceededWindow: true };
}

export interface ReadTransportHealthCheckerOptions {
  now?: () => number;
  thresholdMs?: number;
  probeCacheMs?: number;
  probeTimeoutMs?: number;
}

/**
 * Health check for /api/health. Probes Home Assistant (REST) only once the WebSocket has
 * been disconnected past the window; probe results are cached and only one probe runs at
 * a time. A failed or timed-out probe counts as "HA down", which is healthy.
 */
export class ReadTransportHealthChecker {
  private readonly now: () => number;
  private readonly thresholdMs: number;
  private readonly probeCacheMs: number;
  private readonly probeTimeoutMs: number;
  private cached?: { reachable: boolean; at: number };
  private inFlight?: Promise<boolean>;

  constructor(
    private readonly transport: HealthTransport | undefined,
    private readonly probe: () => Promise<boolean>,
    options: ReadTransportHealthCheckerOptions = {}
  ) {
    this.now = options.now ?? Date.now;
    this.thresholdMs = options.thresholdMs ?? WS_UNHEALTHY_AFTER_MS;
    this.probeCacheMs = options.probeCacheMs ?? HA_PROBE_CACHE_MS;
    this.probeTimeoutMs = options.probeTimeoutMs ?? HA_PROBE_TIMEOUT_MS;
  }

  async check(): Promise<ReadTransportHealth> {
    const base = evaluateReadTransportHealth(this.transport, this.now(), this.thresholdMs);
    if (!base.exceededWindow) {
      return base;
    }
    const reachable = await this.haReachable();
    return evaluateReadTransportHealth(this.transport, this.now(), this.thresholdMs, reachable);
  }

  private haReachable(): Promise<boolean> {
    if (this.cached && this.now() - this.cached.at < this.probeCacheMs) {
      return Promise.resolve(this.cached.reachable);
    }
    if (this.inFlight) {
      return this.inFlight;
    }
    this.inFlight = this.runProbe().then((reachable) => {
      this.cached = { reachable, at: this.now() };
      this.inFlight = undefined;
      return reachable;
    });
    return this.inFlight;
  }

  private runProbe(): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        logger.debug({ timeoutMs: this.probeTimeoutMs }, 'Health check: Home Assistant probe timed out');
        resolve(false);
      }, this.probeTimeoutMs);
      let probing: Promise<boolean>;
      try {
        probing = this.probe();
      } catch (err) {
        probing = Promise.reject(err);
      }
      probing.then(
        (reachable) => {
          clearTimeout(timer);
          if (!reachable) logger.debug('Health check: Home Assistant not reachable');
          resolve(reachable === true);
        },
        (err) => {
          clearTimeout(timer);
          logger.debug({ err }, 'Health check: Home Assistant probe failed');
          resolve(false);
        }
      );
    });
  }
}
