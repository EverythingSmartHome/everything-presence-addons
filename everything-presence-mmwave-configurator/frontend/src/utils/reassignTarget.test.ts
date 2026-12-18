// @ts-nocheck -- Node's built-in runner supplies these modules; frontend production types stay dependency-free.
import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultReassignTarget, reassignDisabledReason } from './reassignTarget.ts';

const mapped = { id: 'live', name: 'Everything Presence Lite', hasMapping: true };
const unmapped = { id: 'other', name: 'Kitchen EPL', hasMapping: false };

test('Reassign is disabled, with a reason, when the only eligible target is already mapped', () => {
  const reassignment = { eligibleDevices: [mapped] };
  const target = defaultReassignTarget(reassignment, undefined, 'live');
  const reason = reassignDisabledReason(reassignment, target);
  assert.match(reason, /only matching device, "Everything Presence Lite", already has its own mapping/);
});

test('Reassign is disabled when every eligible target is already mapped', () => {
  const reassignment = { eligibleDevices: [mapped, { ...mapped, id: 'b', name: 'B' }] };
  assert.match(reassignDisabledReason(reassignment, 'live'), /Every matching device already has its own mapping/);
});

test('an unmapped target is chosen by default and can be reassigned to', () => {
  const reassignment = { eligibleDevices: [mapped, unmapped] };
  const target = defaultReassignTarget(reassignment, undefined, 'live');
  assert.equal(target, 'other');
  assert.equal(reassignDisabledReason(reassignment, target), null);
  assert.match(reassignDisabledReason(reassignment, 'live'), /already has its own mapping/);
});

test('an unfinished move can always be finished to its destination', () => {
  const reassignment = { eligibleDevices: [mapped], pendingReassignTo: 'live' };
  assert.equal(defaultReassignTarget(reassignment, 'other', undefined), 'live');
  assert.equal(reassignDisabledReason(reassignment, 'live'), null);
});
