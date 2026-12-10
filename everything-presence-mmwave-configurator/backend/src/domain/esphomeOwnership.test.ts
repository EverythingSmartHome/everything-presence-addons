import assert from 'node:assert/strict';
import test from 'node:test';
import { EsphomeConfigEntryLookup, isEsphomeDeviceRecord, resolveEsphomeOwnership } from './esphomeOwnership';

const record = (id: string, configEntries: string[], identifiers: Array<[string, string]> = []) => ({
  id,
  config_entries: configEntries,
  identifiers,
});

test('an esphome identifier or an ESPHome config entry makes a record ESPHome-owned', () => {
  assert.equal(isEsphomeDeviceRecord(record('a', ['x'], [['esphome', 'node']]), null), true);
  assert.equal(isEsphomeDeviceRecord(record('a', ['esp']), new Set(['esp'])), true);
  assert.equal(isEsphomeDeviceRecord(record('a', ['nmap']), new Set(['esp'])), false);
  assert.equal(isEsphomeDeviceRecord(record('a', ['nmap']), null), null);
});

test('ownership is ignored when the lookup claims no record is ESPHome', () => {
  const ownership = resolveEsphomeOwnership([record('a', ['x']), record('b', ['y'])], new Set(['esp']));
  assert.equal(ownership.get('a'), null);
  assert.equal(ownership.get('b'), null);
});

test('ownership is kept when at least one record is ESPHome', () => {
  const ownership = resolveEsphomeOwnership([record('a', ['esp']), record('b', ['nmap'])], new Set(['esp']));
  assert.equal(ownership.get('a'), true);
  assert.equal(ownership.get('b'), false);
});

test('the config entry lookup is cached and a failure yields null', async () => {
  let calls = 0;
  let now = 0;
  const ok = new EsphomeConfigEntryLookup({
    baseUrl: 'http://ha/api',
    token: 't',
    now: () => now,
    ttlMs: 1000,
    fetchImpl: async (url) => {
      calls += 1;
      assert.match(url, /\/config\/config_entries\/entry\?domain=esphome$/);
      return new Response(JSON.stringify([{ entry_id: 'esp', domain: 'esphome' }, { entry_id: 'nm', domain: 'nmap' }]));
    },
  });
  assert.deepEqual([...((await ok.getEsphomeEntryIds()) ?? [])], ['esp']);
  await ok.getEsphomeEntryIds();
  assert.equal(calls, 1);
  now = 2000;
  await ok.getEsphomeEntryIds();
  assert.equal(calls, 2);

  const failing = new EsphomeConfigEntryLookup({
    baseUrl: 'http://ha/api',
    token: 't',
    fetchImpl: async () => new Response('nope', { status: 500 }),
  });
  assert.equal(await failing.getEsphomeEntryIds(), null);
});
