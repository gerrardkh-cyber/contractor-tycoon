// How fast the clock runs. Order 015 §3-5.
//
// This is plumbing, not a rule: it decides how many seconds of game time one
// second of real time is handed to src/site, and nothing else. Every length in
// the game is measured in those seconds - the stages, the fifteen-second
// correction, the completion date, the fee for being late, the defect window -
// so they all move together and no rule changes.

import { rules } from '../site';

/**
 * Reads the speed out of a query string.
 *
 *   ?speed=N  N seconds of game time a second, for any N above zero.
 *   ?fast=1   what order 014 shipped, and still the same thing as ?speed=10.
 *
 * Anything unreadable is real time, because a mistyped address should give the
 * player the game rather than nothing.
 */
export function speedFrom(search: string): number {
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(search);
  } catch {
    return 1;
  }

  const asked = Number(params.get('speed'));
  if (Number.isFinite(asked) && asked > 0) return asked;
  if (params.get('fast') === '1') return rules.fast.multiplier;
  return 1;
}

/** The speed this page was opened at. */
export function speedFromLocation(): number {
  try {
    return speedFrom(globalThis.location?.search ?? '');
  } catch {
    return 1;
  }
}
