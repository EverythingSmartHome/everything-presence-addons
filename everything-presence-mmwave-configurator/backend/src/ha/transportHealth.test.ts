import assert from 'node:assert/strict';
import test from 'node:test';
import {
  evaluateReadTransportHealth,
  ReadTransportHealthChecker,
  WS_UNHEALTHY_AFTER_MS,
  HA_PROBE_CACHE_MS,
} from './transportHealth';

const NOW = 1_000_000_000;
const LONG_AGO = NOW - WS_UNHEALTHY_AFTER_MS - 1;

test('no transport (no Home Assistant dependencies) is healthy', () => {
  assert.deepEqual(evaluateReadTransportHealth(undefined, NOW), { healthy: true });
});

test('the REST transport is always healthy', () => {
  assert.equal(
    evaluateReadTransportHealth({ activeTransport: 'rest', disconnectedSince: NOW - 60 * 60_000 }, NOW, undefined, true)
      .healthy,
    true
  );
});

test('a connected WebSocket is healthy', () => {
  assert.deepEqual(evaluateReadTransportHealth({ activeTransport: 'websocket', disconnectedSince: null }, NOW), {
    healthy: true,
  });
});

test('a WebSocket stays healthy through a normal restart-length outage', () => {
  const health = evaluateReadTransportHealth({ activeTransport: 'websocket', disconnectedSince: NOW - 90_000 }, NOW);
  assert.deepEqual(health, { healthy: true, disconnectedForMs: 90_000 });
  assert.equal(
    evaluateReadTransportHealth(
      { activeTransport: 'websocket', disconnectedSince: NOW - WS_UNHEALTHY_AFTER_MS },
      NOW,
      undefined,
      true
    ).healthy,
    true
  );
});

test('past the window, the WebSocket is unhealthy only when Home Assistant is reachable', () => {
  const transport = { activeTransport: 'websocket' as const, disconnectedSince: LONG_AGO };
  assert.deepEqual(evaluateReadTransportHealth(transport, NOW, undefined, true), {
    healthy: false,
    disconnectedForMs: WS_UNHEALTHY_AFTER_MS + 1,
    exceededWindow: true,
  });
  assert.equal(evaluateReadTransportHealth(transport, NOW, undefined, false).healthy, true);
  assert.equal(evaluateReadTransportHealth(transport, NOW).healthy, true);
});

const checker = (
  disconnectedSince: number | null,
  probe: () => Promise<boolean>,
  clock: { now: number },
  probeTimeoutMs = 1000
) =>
  new ReadTransportHealthChecker({ activeTransport: 'websocket', disconnectedSince }, probe, {
    now: () => clock.now,
    probeTimeoutMs,
  });

test('checker: disconnected past the window with Home Assistant reachable is unhealthy', async () => {
  const clock = { now: NOW };
  const health = await checker(LONG_AGO, async () => true, clock).check();
  assert.equal(health.healthy, false);
  assert.equal(health.disconnectedForMs, WS_UNHEALTHY_AFTER_MS + 1);
});

test('checker: a failing, rejecting or timed-out probe reports healthy', async () => {
  const clock = { now: NOW };
  assert.equal((await checker(LONG_AGO, async () => false, clock).check()).healthy, true);
  assert.equal(
    (await checker(LONG_AGO, async () => { throw new Error('ECONNREFUSED'); }, clock).check()).healthy,
    true
  );
  const started = Date.now();
  const hanging = await checker(LONG_AGO, () => new Promise<boolean>(() => undefined), clock, 50).check();
  assert.equal(hanging.healthy, true);
  assert.ok(Date.now() - started < 1000, 'answered after the probe timeout');
});

test('checker: within the window it is healthy without probing', async () => {
  const clock = { now: NOW };
  let probes = 0;
  const probe = async () => {
    probes += 1;
    return true;
  };
  assert.equal((await checker(NOW - 90_000, probe, clock).check()).healthy, true);
  assert.equal((await checker(null, probe, clock).check()).healthy, true);
  assert.equal(probes, 0);
});

test('checker: probe results are cached and only one probe runs at a time', async () => {
  const clock = { now: NOW };
  let probes = 0;
  let release!: (value: boolean) => void;
  const probe = () => {
    probes += 1;
    return new Promise<boolean>((resolve) => {
      release = resolve;
    });
  };
  const health = checker(LONG_AGO, probe, clock);

  // Concurrent checks share the probe in flight.
  const first = health.check();
  const second = health.check();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(probes, 1);
  release(true);
  assert.equal((await first).healthy, false);
  assert.equal((await second).healthy, false);

  // Within the cache window the result is reused.
  clock.now = NOW + HA_PROBE_CACHE_MS - 1;
  assert.equal((await health.check()).healthy, false);
  assert.equal(probes, 1);

  // After it, a new probe runs.
  clock.now = NOW + HA_PROBE_CACHE_MS + 1;
  const third = health.check();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(probes, 2);
  release(false);
  assert.equal((await third).healthy, true);
});
