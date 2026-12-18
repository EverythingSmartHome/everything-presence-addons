/**
 * Whether the Troubleshooting card may offer "Reassign" for an orphaned mapping.
 *
 * A move never overwrites or merges into a mapping the target already has (the
 * backend refuses it), so the button is disabled, with the reason shown, when the
 * chosen target, or every eligible target, already has its own mapping.
 */

export interface ReassignCandidate {
  id: string;
  name: string;
  hasMapping: boolean;
}

export interface ReassignState {
  eligibleDevices: ReassignCandidate[];
  pendingReassignTo?: string;
}

/** Null when Reassign may run for `targetId`; otherwise why it is disabled. */
export const reassignDisabledReason = (
  reassignment: ReassignState | null | undefined,
  targetId: string,
): string | null => {
  if (!reassignment) return 'Nothing to move.';
  // An unfinished move can always be finished to its own destination.
  if (reassignment.pendingReassignTo && targetId === reassignment.pendingReassignTo) return null;
  const eligible = reassignment.eligibleDevices;
  if (eligible.length > 0 && eligible.every((device) => device.hasMapping)) {
    return eligible.length === 1
      ? `The only matching device, "${eligible[0].name}", already has its own mapping, so this data cannot be moved to it. ` +
          'Its mapping is never overwritten or merged. If that device works, this entry can be left as it is.'
      : 'Every matching device already has its own mapping, so this data cannot be moved. ' +
          'Existing mappings are never overwritten or merged.';
  }
  if (!targetId) return 'Choose a device to move it to.';
  const target = eligible.find((device) => device.id === targetId);
  if (target?.hasMapping) {
    return `"${target.name}" already has its own mapping, which is never overwritten. Choose another device.`;
  }
  return null;
};

/**
 * The default target for the picker: an unfinished move's destination, the user's
 * choice, the suggested device when it has no mapping, or the first unmapped device.
 */
export const defaultReassignTarget = (
  reassignment: ReassignState | null | undefined,
  chosen: string | undefined,
  suggestedDeviceId: string | undefined,
): string => {
  if (reassignment?.pendingReassignTo) return reassignment.pendingReassignTo;
  if (chosen) return chosen;
  const eligible = reassignment?.eligibleDevices ?? [];
  const suggested = eligible.find((device) => device.id === suggestedDeviceId);
  if (suggested && !suggested.hasMapping) return suggested.id;
  return eligible.find((device) => !device.hasMapping)?.id ?? suggestedDeviceId ?? '';
};
