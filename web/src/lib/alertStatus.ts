// Whether avalanche alerts can warn you right now. The recorder checks the ground only while it's
// recording and only for fixes this good; without them the last result says nothing about where you are.

const USABLE_ACC_M = 40 // the recorder ignores fixes worse than this (MAX_ACCURACY_M)
const NO_FIX_MS = 30_000

/**
 * When the newest fix that was checked came in, given the one known before. `since`: when recording started
 * or resumed. Fixes from before that, while paused, were never checked.
 */
export function usableFixAt(before: number | null, s: { accuracyM: number | null; lastFixAgeS: number | null }, now: number, since = 0) {
  if (s.accuracyM == null || s.lastFixAgeS == null || s.accuracyM > USABLE_ACC_M) return before
  const at = now - s.lastFixAgeS * 1000
  return at >= since ? at : before
}

/** Why alerts can't warn you, or null when they can. */
export function alertsOff(paused: boolean, usableAt: number | null, now: number): string | null {
  if (paused) return 'Paused: no avalanche alerts until you resume'
  if (usableAt == null) return 'Avalanche alerts: waiting for GPS…'
  return now - usableAt > NO_FIX_MS ? 'No good GPS fix: avalanche alerts can’t warn you' : null
}
