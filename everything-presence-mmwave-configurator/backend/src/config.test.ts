import assert from 'node:assert/strict';
import test, { afterEach, beforeEach } from 'node:test';
import { loadConfig } from './config';

const originalEnv = process.env;

beforeEach(() => {
  process.env = {};
});

afterEach(() => {
  process.env = originalEnv;
});

test('under the Supervisor, direct access is off unless the option is on', () => {
  process.env.SUPERVISOR_TOKEN = 'token';
  assert.equal(loadConfig().directAccess, false);
  process.env.DIRECT_ACCESS = 'false';
  assert.equal(loadConfig().directAccess, false);
  process.env.DIRECT_ACCESS = 'true';
  assert.equal(loadConfig().directAccess, true);
});

test('standalone Docker always allows direct access', () => {
  process.env.HA_BASE_URL = 'http://homeassistant.local:8123';
  process.env.HA_LONG_LIVED_TOKEN = 'token';
  assert.equal(loadConfig().directAccess, true);
  process.env.DIRECT_ACCESS = 'false';
  assert.equal(loadConfig().directAccess, true);
});
