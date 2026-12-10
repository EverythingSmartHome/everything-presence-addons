import assert from 'node:assert/strict';
import test from 'node:test';
import { RestReadTransport } from './restReadTransport';

type FetchHandler = (url: string, init?: RequestInit) => Response;

const withFetch = async (handler: FetchHandler, run: () => Promise<void>): Promise<void> => {
  const originalFetch = globalThis.fetch;
  const originalVerify = process.env.VERIFY_SSL;
  delete process.env.VERIFY_SSL;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) =>
    handler(String(input), init)) as typeof fetch;
  try {
    await run();
  } finally {
    globalThis.fetch = originalFetch;
    if (originalVerify === undefined) {
      delete process.env.VERIFY_SSL;
    } else {
      process.env.VERIFY_SSL = originalVerify;
    }
  }
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const transport = () =>
  new RestReadTransport({ baseUrl: 'http://ha.local:8123', token: 'token', mode: 'standalone' });

test('a /config/entity_registry 200 is a complete registry read', async () => {
  const entries = [{ entity_id: 'sensor.a', device_id: 'dev', platform: 'esphome', disabled_by: null, hidden_by: null, name: null }];
  await withFetch(
    (url) => (url.endsWith('/api/config/entity_registry') ? json(entries) : json({}, 404)),
    async () => {
      const result = await transport().listEntityRegistryDetailed();
      assert.equal(result.complete, true);
      assert.deepEqual(result.entries, entries);
    }
  );
});

test('the template fallback with a failing chunk reports an incomplete read', async () => {
  // More states than one template batch (200), so the fallback renders two chunks.
  const states = Array.from({ length: 250 }, (_, index) => ({
    entity_id: `sensor.entity_${index}`,
    state: 'on',
    attributes: {},
    last_changed: '',
    last_updated: '',
  }));
  let templateCalls = 0;
  await withFetch(
    (url, init) => {
      if (url.endsWith('/api/config/entity_registry')) return json({ message: 'Not found' }, 404);
      if (url.endsWith('/api/states')) return json(states);
      if (url.endsWith('/api/template')) {
        templateCalls += 1;
        if (templateCalls === 1) return new Response('error', { status: 500 });
        const template = JSON.parse(String(init?.body)).template as string;
        const ids = JSON.parse(template.match(/entity_ids = (\[.*?\]) %\}/s)?.[1] ?? '[]') as string[];
        return new Response(JSON.stringify(ids.map((id) => ({ entity_id: id, device_id: 'dev', disabled_by: null, hidden_by: null, platform: '' }))));
      }
      return json({}, 404);
    },
    async () => {
      const result = await transport().listEntityRegistryDetailed();
      assert.equal(templateCalls, 2);
      assert.equal(result.complete, false);
      assert.equal(result.entries.length, 50);
    }
  );
});

test('a failing registry request reports an incomplete, empty read', async () => {
  await withFetch(
    () => {
      throw new Error('network down');
    },
    async () => {
      const result = await transport().listEntityRegistryDetailed();
      assert.deepEqual(result, { entries: [], complete: false });
    }
  );
});
