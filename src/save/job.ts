// Saving the named house job, and playing back the time the tab was away.
//
// Order 014 §4: the same idea as the save next door - a timestamp, the roll's
// own state, and the hours since replayed through advance() - but under its
// own key and its own version, so the old game's save and this one can sit in
// the same browser without either reading the other's.

import { advance, createCompany, createRng, rules, type JobState, type Rng } from '../site';

export const JOB_SAVE_KEY = 'contractor-tycoon:job';
/**
 * Order 017 took out the field 016 had added - whether the stage in hand was
 * paid for - and put in the two the money now runs on: what the subcontractors
 * are owed, and whether they have stopped work. A 016 save has neither, so
 * reading one would give a site that owes nobody anything for work it has
 * already had done. The version goes up and a 016 save is refused: the company
 * starts again.
 */
export const JOB_SAVE_VERSION = 4;

export interface JobSaveData {
  version: number;
  savedAtMs: number;
  rngState: number;
  state: JobState;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface JobLoadResult {
  state: JobState;
  rng: Rng;
  /** Seconds actually replayed. 0 for a fresh company. */
  offlineSec: number;
  /** True when the real gap was longer than the cap and was clipped. */
  offlineCapped: boolean;
  fresh: boolean;
}

export function defaultStorage(): StorageLike | null {
  return (globalThis as { localStorage?: StorageLike }).localStorage ?? null;
}

export function serialise(state: JobState, rng: Rng, nowMs: number): JobSaveData {
  return { version: JOB_SAVE_VERSION, savedAtMs: nowMs, rngState: rng.getState(), state };
}

export function saveJob(
  state: JobState,
  rng: Rng,
  nowMs: number,
  storage: StorageLike | null = defaultStorage(),
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(JOB_SAVE_KEY, JSON.stringify(serialise(state, rng, nowMs)));
    return true;
  } catch {
    // Private browsing, or a full quota. The game carries on unsaved.
    return false;
  }
}

export function readJobSave(storage: StorageLike | null = defaultStorage()): JobSaveData | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(JOB_SAVE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as JobSaveData;
    if (parsed.version !== JOB_SAVE_VERSION) return null;
    if (!parsed.state || typeof parsed.state.phase !== 'string') return null;
    return parsed;
  } catch {
    return null;
  }
}

/** Seconds of being away to replay, clipped to the cap in src/data. */
export function offlineSecondsFor(savedAtMs: number, nowMs: number): { sec: number; capped: boolean } {
  const rawSec = Math.max(0, (nowMs - savedAtMs) / 1000);
  const cap = rules.offline.maxSec;
  return { sec: Math.min(rawSec, cap), capped: rawSec > cap };
}

/**
 * Plays a save forward to now. The stages run and the cards pile up exactly as
 * they would have been watched - which is the whole point: the building never
 * stops because nobody is looking at it.
 */
export function applyOffline(saved: JobSaveData, nowMs: number): JobLoadResult {
  const rng = createRng(0);
  rng.setState(saved.rngState);
  const { sec, capped } = offlineSecondsFor(saved.savedAtMs, nowMs);
  return {
    state: sec > 0 ? advance(saved.state, sec, rng) : saved.state,
    rng,
    offlineSec: sec,
    offlineCapped: capped,
    fresh: false,
  };
}

export function loadJob(
  nowMs: number,
  seed: number,
  storage: StorageLike | null = defaultStorage(),
): JobLoadResult {
  const saved = readJobSave(storage);
  if (!saved) {
    return {
      state: createCompany(),
      rng: createRng(seed),
      offlineSec: 0,
      offlineCapped: false,
      fresh: true,
    };
  }
  return applyOffline(saved, nowMs);
}

export function clearJobSave(storage: StorageLike | null = defaultStorage()): void {
  storage?.removeItem(JOB_SAVE_KEY);
}
