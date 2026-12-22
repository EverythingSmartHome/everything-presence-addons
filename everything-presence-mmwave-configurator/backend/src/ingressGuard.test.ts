import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { WebSocket, WebSocketServer } from 'ws';
import { allowOnlyIngress, isFromAddress, SUPERVISOR_ADDRESS } from './ingressGuard';
import { attachWebSocketRoutes } from './routes/wsUpgrade';

test('isFromAddress matches only the Supervisor, in IPv4 or IPv4-mapped form', () => {
  assert.equal(isFromAddress('172.30.32.2', SUPERVISOR_ADDRESS), true);
  assert.equal(isFromAddress('::ffff:172.30.32.2', SUPERVISOR_ADDRESS), true);

  assert.equal(isFromAddress('172.30.32.1', SUPERVISOR_ADDRESS), false);
  assert.equal(isFromAddress('172.30.32.20', SUPERVISOR_ADDRESS), false);
  assert.equal(isFromAddress('::ffff:192.0.2.10', SUPERVISOR_ADDRESS), false);
  assert.equal(isFromAddress('127.0.0.1', SUPERVISOR_ADDRESS), false);
  assert.equal(isFromAddress('::1', SUPERVISOR_ADDRESS), false);
  assert.equal(isFromAddress(undefined, SUPERVISOR_ADDRESS), false);
});

/** Run `check` against a server that accepts only `allowed`. The client is always 127.0.0.1. */
const withGuardedServer = async (allowed: string, check: (host: string) => Promise<void>) => {
  const server = http.createServer((_req, res) => res.end('ok'));
  const wss = new WebSocketServer({ noServer: true });
  attachWebSocketRoutes(server, { '/ws': wss });
  allowOnlyIngress(server, allowed);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  try {
    await check(`127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    for (const ws of wss.clients) ws.terminate();
    wss.close();
    server.closeAllConnections();
    server.close();
  }
};

const openWebSocket = (url: string) =>
  new Promise<void>((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });

test('other addresses are refused for HTTP and WebSocket, whatever X-Forwarded-For says', async () => {
  await withGuardedServer(SUPERVISOR_ADDRESS, async (host) => {
    await assert.rejects(fetch(`http://${host}/`, { headers: { 'X-Forwarded-For': SUPERVISOR_ADDRESS } }));
    await assert.rejects(openWebSocket(`ws://${host}/ws`));
  });
});

test('the allowed address is served over HTTP and WebSocket', async () => {
  await withGuardedServer('127.0.0.1', async (host) => {
    assert.equal(await (await fetch(`http://${host}/`)).text(), 'ok');
    await openWebSocket(`ws://${host}/ws`);
  });
});
