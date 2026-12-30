import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { DeviceMapping } from '../config/deviceMappingStorage';
import type { EntityRegistryEntry } from '../ha/types';

// Storage modules read DATA_DIR at import time, so load them lazily.
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'mapping-utils-'));

/* eslint-disable @typescript-eslint/no-var-requires */
const { normalizeMappingKeys } = require('./mappingUtils') as typeof import('./mappingUtils');
const { deviceMappingStorage } = require('../config/deviceMappingStorage') as typeof import('../config/deviceMappingStorage');
const { deviceEntityService } = require('./deviceEntityService') as typeof import('./deviceEntityService');
const { diagnoseMappings } = require('../debug/mappingDiagnostics') as typeof import('../debug/mappingDiagnostics');

const AP = 'binary_sensor.lounge_epl_assumed_present';
const APR = 'sensor.lounge_epl_assumed_present_remaining';
const TTC = 'sensor.lounge_epl_zone_1_target_count';

test('normalizeMappingKeys mirrors assumed-present *Entity keys into the keys Live Tracking reads', () => {
  const normalized = normalizeMappingKeys({
    assumedPresentEntity: AP,
    assumedPresentRemainingEntity: APR,
  });
  assert.equal(normalized.assumedPresent, AP);
  assert.equal(normalized.assumedPresentRemaining, APR);
  assert.equal(normalized.assumedPresentEntity, AP);
  assert.equal(normalized.assumedPresentRemainingEntity, APR);
});

test('normalizeMappingKeys adds the canonical assumed-present *Entity keys from the aliases', () => {
  const normalized = normalizeMappingKeys({
    assumedPresent: AP,
    assumedPresentRemaining: APR,
  });
  assert.equal(normalized.assumedPresentEntity, AP);
  assert.equal(normalized.assumedPresentRemainingEntity, APR);
});

test('normalizeMappingKeys pairs trackingTargetCount with trackingTargetCountEntity both ways', () => {
  assert.equal(normalizeMappingKeys({ trackingTargetCount: TTC }).trackingTargetCountEntity, TTC);
  assert.equal(normalizeMappingKeys({ trackingTargetCountEntity: TTC }).trackingTargetCount, TTC);
});

test('normalizeMappingKeys keeps an existing alias value', () => {
  const normalized = normalizeMappingKeys({ assumedPresentEntity: AP, assumedPresent: 'binary_sensor.other' });
  assert.equal(normalized.assumedPresent, 'binary_sensor.other');
  assert.equal(normalized.assumedPresentEntity, AP);
});

const storedMapping = (mappings: Record<string, string>): DeviceMapping => ({
  deviceId: 'epl1',
  profileId: 'everything_presence_lite',
  deviceName: 'Lounge EPL',
  discoveredAt: '2026-01-01T00:00:00Z',
  lastUpdated: '2026-01-01T00:00:00Z',
  confirmedByUser: true,
  autoMatchedCount: 3,
  manuallyMappedCount: 0,
  mappings,
  unmappedEntities: [],
});

test('getEntityId resolves assumedPresent keys from a stored mapping that only has *Entity keys', () => {
  const dir = deviceMappingStorage.getDevicesDirectory();
  fs.mkdirSync(dir, { recursive: true });
  // Write the file directly so the stored JSON holds only the canonical keys.
  fs.writeFileSync(
    path.join(dir, 'epl1.json'),
    JSON.stringify(
      storedMapping({
        assumedPresentEntity: AP,
        assumedPresentRemainingEntity: APR,
        trackingTargetCount: TTC,
      })
    )
  );

  assert.equal(deviceEntityService.getEntityId('epl1', 'assumedPresent'), AP);
  assert.equal(deviceEntityService.getEntityId('epl1', 'assumedPresentRemaining'), APR);
  assert.equal(deviceEntityService.getEntityId('epl1', 'trackingTargetCountEntity'), TTC);
});

test('mapping diagnostics report each assumed-present mapping once after normalization', () => {
  const reg = (entity_id: string): EntityRegistryEntry => ({
    entity_id,
    name: null,
    platform: 'esphome',
    device_id: 'epl1',
    disabled_by: null,
    hidden_by: null,
  });
  const mapping = storedMapping(
    normalizeMappingKeys({
      assumedPresentEntity: AP,
      assumedPresentRemainingEntity: APR,
      trackingTargetCount: TTC,
    })
  );
  const result = diagnoseMappings({ mappings: [mapping], registry: [reg(AP), reg(APR), reg(TTC)] });
  const keys = result.devices[0].entities.map((e) => e.key).sort();
  assert.deepEqual(keys, ['assumedPresentEntity', 'assumedPresentRemainingEntity', 'trackingTargetCountEntity']);
});
