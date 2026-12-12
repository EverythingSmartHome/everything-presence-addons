import assert from 'node:assert/strict';
import test from 'node:test';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocketServer, WebSocket } from 'ws';
import { WsReadTransport } from './wsReadTransport';

const WS_DEVICES = [{ id: 'ws-device', name: 'From WebSocket' }];
const REST_DEVICES = [{ id: 'rest-device', name: 'From REST' }];

/**
 * A minimal Home Assistant on one port: the WebSocket API (auth, device registry list) and
 * the REST endpoints the REST fallback uses. `failUpgrades` answers that many WebSocket
 * handshakes with a 502, as the Supervisor proxy does while Home Assistant restarts.
 */
interface FakeHa {
  baseUrl: string;
  upgradeAttempts: number;
  failUpgrades: number;
  restRequests: string[];
  /** Drop every WebSocket client without a close frame (code 1006 on the client). */
  dropClients(): void;
  close(): Promise<void>;
}

const startFakeHa = async (): Promise<FakeHa> => {
  const restRequests: string[] = [];
  const server = http.createServer((req, res) => {
    restRequests.push(req.url ?? '');
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/api/') {
      res.end(JSON.stringify({ message: 'API running.' }));
    } else if (req.url === '/api/config/device_registry') {
      res.end(JSON.stringify(REST_DEVICES));
    } else {
      res.statusCode = 404;
      res.end(JSON.stringify({ message: 'Not found' }));
    }
  });
  const wss = new WebSocketServer({ noServer: true });
  const fake: FakeHa = {
    baseUrl: '',
    upgradeAttempts: 0,
    failUpgrades: 0,
    restRequests,
    dropClients: () => wss.clients.forEach((client) => client.terminate()),
    close: async () => {
      wss.clients.forEach((client) => client.terminate());
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };

  server.on('upgrade', (req, socket, head) => {
    fake.upgradeAttempts += 1;
    if (fake.failUpgrades > 0) {
      fake.failUpgrades -= 1;
      socket.end('HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
      return;
    }
    wss.handleUpgrade(req, socket, head, (client) => {
      client.send(JSON.stringify({ type: 'auth_required' }));
      client.on('message', (raw) => {
        const message = JSON.parse(raw.toString());
        if (message.type === 'auth') {
          client.send(JSON.stringify({ type: 'auth_ok' }));
        } else if (message.type === 'config/device_registry/list') {
          client.send(JSON.stringify({ id: message.id, type: 'result', success: true, result: WS_DEVICES }));
        }
      });
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  fake.baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return fake;
};

const waitFor = async (condition: () => boolean, timeoutMs = 3000): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for condition');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};

const withSslDefaults = async (run: () => Promise<void>): Promise<void> => {
  const originalVerify = process.env.VERIFY_SSL;
  delete process.env.VERIFY_SSL;
  try {
    await run();
  } finally {
    if (originalVerify === undefined) delete process.env.VERIFY_SSL;
    else process.env.VERIFY_SSL = originalVerify;
  }
};

test('a call made during an outage resolves after a failed reconnect (502) and a successful one', { timeout: 10000 }, () =>
  withSslDefaults(async () => {
    const ha = await startFakeHa();
    const transport = new WsReadTransport(
      { baseUrl: ha.baseUrl, token: 'token', mode: 'standalone' },
      { reconnectDelayMs: 100, readyTimeoutMs: 5000, connectionTimeoutMs: 2000 }
    );
    try {
      await transport.connect();
      assert.equal(transport.isConnected, true);
      assert.equal(transport.disconnectedSince, null);

      // Home Assistant goes away; the first reconnect attempt is answered with a 502.
      ha.failUpgrades = 1;
      ha.dropClients();
      await waitFor(() => !transport.isConnected);
      assert.equal(typeof transport.disconnectedSince, 'number');

      // Started before the failed handshake's error + close.
      const listing = transport.listDevicesDetailed();

      const result = await listing;
      assert.deepEqual(result, { devices: WS_DEVICES, complete: true });
      assert.equal(ha.upgradeAttempts, 3, 'initial connect, failed 502 attempt, successful reconnect');
      assert.equal(transport.isConnected, true);
      assert.equal(transport.disconnectedSince, null);
      assert.deepEqual(ha.restRequests, [], 'served by the reconnected WebSocket, not the REST fallback');

      // And requests made after the reconnect keep working.
      assert.deepEqual(await transport.listDevices(), WS_DEVICES);
    } finally {
      transport.disconnect();
      await ha.close();
    }
  })
);

test('waiting for readiness times out and the REST fallback answers', { timeout: 10000 }, () =>
  withSslDefaults(async () => {
    const ha = await startFakeHa();
    // Never connected over WebSocket, so it never becomes ready.
    const transport = new WsReadTransport(
      { baseUrl: ha.baseUrl, token: 'token', mode: 'standalone' },
      { readyTimeoutMs: 100 }
    );
    try {
      const started = Date.now();
      const result = await transport.listDevicesDetailed();
      assert.deepEqual(result, { devices: REST_DEVICES, complete: false });
      assert.ok(Date.now() - started < 3000, 'resolved shortly after the readiness timeout');
      assert.ok(ha.restRequests.includes('/api/config/device_registry'));

      // Methods without a REST fallback reject instead of hanging.
      await assert.rejects(transport.getServicesByDomain('esphome'), /not ready/);
      await assert.rejects(transport.updateEntityRegistryName('sensor.a', 'A'), /not ready/);
    } finally {
      transport.disconnect();
      await ha.close();
    }
  })
);

test('auth_invalid releases waiting callers without an unhandled rejection', { timeout: 10000 }, () =>
  withSslDefaults(async () => {
    const server = http.createServer();
    const wss = new WebSocketServer({ server });
    wss.on('connection', (client: WebSocket) => {
      client.send(JSON.stringify({ type: 'auth_required' }));
      client.on('message', () => client.send(JSON.stringify({ type: 'auth_invalid', message: 'bad token' })));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const transport = new WsReadTransport(
      { baseUrl, token: 'bad', mode: 'standalone' },
      { readyTimeoutMs: 5000, reconnectDelayMs: 60_000 }
    );
    try {
      const waiting = transport.getServicesByDomain('esphome');
      await assert.rejects(transport.connect(), /Auth invalid/);
      await assert.rejects(waiting, /Auth invalid/);
    } finally {
      transport.disconnect();
      wss.clients.forEach((client) => client.terminate());
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  })
);
