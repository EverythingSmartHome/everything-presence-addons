import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { createDevicesRouter, type DevicesRouterDependencies } from './devices';
import type { IHaReadTransport } from '../ha/readTransport';

const readTransport = {
  activeTransport: 'websocket',
  isConnected: true,
  listDevices: async () => [],
  listDevicesDetailed: async () => ({ devices: [], complete: true }),
  listAreaRegistry: async () => [],
  listEntityRegistry: async () => [],
  listEntityRegistryDetailed: async () => ({ entries: [], complete: true }),
} as unknown as IHaReadTransport;

const startApp = async (reassignment: DevicesRouterDependencies['reassignment'], reconcileWaitMs: number) => {
  const app = express();
  app.use(express.json());
  app.use(
    '/api/devices',
    createDevicesRouter({
      readTransport,
      writeClient: {} as DevicesRouterDependencies['writeClient'],
      profileLoader: {} as DevicesRouterDependencies['profileLoader'],
      esphomeEntries: { getEsphomeEntryIds: async () => new Set<string>() },
      reassignment,
      reconcileWaitMs,
    })
  );
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
};

test('GET /api/devices answers when the reassignment check never finishes', { timeout: 5000 }, async () => {
  let calls = 0;
  const app = await startApp(
    {
      reconcileThrottled: () => {
        calls += 1;
        return new Promise(() => undefined);
      },
    },
    100
  );
  try {
    const res = await fetch(`${app.base}/api/devices`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { devices: [] });
    assert.equal(calls, 1);
  } finally {
    await app.close();
  }
});

test('GET /api/devices waits for a reassignment check that finishes in time', { timeout: 5000 }, async () => {
  const order: string[] = [];
  const app = await startApp(
    {
      reconcileThrottled: async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        order.push('reconciled');
        return [];
      },
    },
    2000
  );
  try {
    const res = await fetch(`${app.base}/api/devices`);
    order.push('responded');
    assert.equal(res.status, 200);
    assert.deepEqual(order, ['reconciled', 'responded']);
  } finally {
    await app.close();
  }
});
