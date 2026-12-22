import type { Server } from 'http';
import { logger } from './logger';

/** The Supervisor's fixed address on the Home Assistant app network. */
export const SUPERVISOR_ADDRESS = '172.30.32.2';

/** Accepts the IPv4-mapped IPv6 form that a dual-stack listener reports. */
export const isFromAddress = (remoteAddress: string | undefined, allowed: string): boolean =>
  remoteAddress?.replace(/^::ffff:/i, '') === allowed;

/**
 * Accept connections only from the Supervisor, which proxies ingress and polls
 * the watchdog URL. The app runs on the host network with no login of its own,
 * so any other client would bypass Home Assistant's authentication. This checks
 * the socket, not X-Forwarded-For, and runs before any request is parsed, so it
 * covers the UI, the API and WebSocket upgrades.
 */
export const allowOnlyIngress = (httpServer: Server, allowed: string = SUPERVISOR_ADDRESS): void => {
  httpServer.on('connection', (socket) => {
    if (!isFromAddress(socket.remoteAddress, allowed)) {
      logger.debug({ remoteAddress: socket.remoteAddress }, 'Refused direct connection');
      socket.destroy();
    }
  });
};
