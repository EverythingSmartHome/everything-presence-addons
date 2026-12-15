// @ts-nocheck -- Node's built-in runner supplies these modules; frontend production types stay dependency-free.
import assert from 'node:assert/strict';
import test from 'node:test';
import { firmwareServiceProblem } from './firmwareServiceCheck.ts';

test('a mapped build-flags service lets the firmware check run', () => {
  const mapping = { serviceMappings: { getBuildFlags: 'esphome.epl_get_build_flags' } };
  assert.equal(firmwareServiceProblem(mapping, 'getBuildFlags', 'Build flags'), null);
});

test('a missing mapping is explained and points to Re-sync Entities', () => {
  const message = firmwareServiceProblem(null, 'getBuildFlags', 'Build flags');
  assert.match(message, /No entity mapping is stored/);
  assert.match(message, /Re-sync Entities/);
});

test('a missing build-flags service is named and points to Re-sync Entities', () => {
  for (const mapping of [{}, { serviceMappings: {} }, { serviceMappings: { getBuildFlags: '  ' } }]) {
    const message = firmwareServiceProblem(mapping, 'getBuildFlags', 'Build flags');
    assert.match(message, /Build flags service \(get_build_flags\) is not mapped/);
    assert.match(message, /Re-sync Entities/);
  }
});
