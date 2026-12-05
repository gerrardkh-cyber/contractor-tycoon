// Order 014 §4: the house job's own save, under its own key.

import { describe, it, expect } from 'vitest';
import {
  JOB_SAVE_KEY,
  JOB_SAVE_VERSION,
  applyOffline,
  clearJobSave,
  loadJob,
  offlineSecondsFor,
  readJobSave,
  saveJob,
  type StorageLike,
} from '../src/save/job';
import { SAVE_KEY } from '../src/save';
import {
  advance,
  createCompany,
  createRng,
  heldTotal,
  rules,
  stageCost,
  startJob,
  type Rng,
} from '../src/site';

function memoryStorage(): StorageLike & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
  };
}

function constantRng(value: number): Rng {
  let state = 0;
  return { next: () => value, getState: () => state, setState: (next) => void (state = next) };
}

const TWO_CARDS = 0.999;

describe('where the job is kept', () => {
  it('is not where the old game is kept', () => {
    expect(JOB_SAVE_KEY).not.toBe(SAVE_KEY);
  });

  it('writes and reads itself back', () => {
    const storage = memoryStorage();
    const state = startJob(createCompany());
    const rng = createRng(42);
    rng.next();

    expect(saveJob(state, rng, 1000, storage)).toBe(true);
    const read = readJobSave(storage);
    expect(read?.version).toBe(JOB_SAVE_VERSION);
    expect(read?.savedAtMs).toBe(1000);
    expect(read?.rngState).toBe(rng.getState());
    expect(read?.state).toEqual(state);
  });

  it('refuses a save from another version, rather than guessing at it', () => {
    const storage = memoryStorage();
    storage.setItem(JOB_SAVE_KEY, JSON.stringify({ version: 999, savedAtMs: 0, rngState: 0, state: {} }));
    expect(readJobSave(storage)).toBe(null);
  });

  it('starts a company when there is nothing saved', () => {
    const result = loadJob(0, 7, memoryStorage());
    expect(result.fresh).toBe(true);
    expect(result.state.phase).toBe('offered');
    expect(result.offlineSec).toBe(0);
  });

  it('forgets on request', () => {
    const storage = memoryStorage();
    saveJob(createCompany(), createRng(1), 0, storage);
    clearJobSave(storage);
    expect(readJobSave(storage)).toBe(null);
  });
});

describe('the hours the tab was shut', () => {
  const cap = rules.offline.maxSec;

  it('replays at most eight of them', () => {
    expect(cap).toBe(28800);
    expect(offlineSecondsFor(0, cap * 1000)).toEqual({ sec: cap, capped: false });
    expect(offlineSecondsFor(0, cap * 2000)).toEqual({ sec: cap, capped: true });
  });

  it('builds on while nobody is watching, and the cards pile up', () => {
    const storage = memoryStorage();
    // A seeded roll, saved and restored: the replay has to use the state that
    // was written down, which is the whole reason the roll is serialisable.
    saveJob(startJob(createCompany()), createRng(1), 0, storage);

    // Four stages' worth of being away.
    const awayMs = rules.job.stageSec * 4 * 1000;
    const saved = readJobSave(storage);
    expect(saved).not.toBe(null);
    const back = applyOffline(saved!, awayMs);

    expect(back.fresh).toBe(false);
    expect(back.offlineSec).toBe(rules.job.stageSec * 4);
    // The house went up on its own, and four claims went in behind it.
    expect(back.state.stage).toBe(4);
    expect(back.state.claims).toHaveLength(4);
    expect(back.state.buildSpent).toBe(stageCost(back.state.contract) * 5);
    // And five objections were waiting in the tray, holding every penny of it.
    expect(back.state.cards).toHaveLength(5);
    expect(back.state.received).toBe(0);
    expect(heldTotal(back.state)).toBe(72000);
  });

  it('loses the held money if the deadline passes while the tab is shut', () => {
    const storage = memoryStorage();
    saveJob(startJob(createCompany()), constantRng(TWO_CARDS), 0, storage);
    const away = (rules.job.stageSec * 5 + rules.closeout.deadlineSec) * 1000;
    const back = applyOffline(readJobSave(storage)!, away);
    expect(back.state.phase).toBe('settled');
    expect(back.state.lost).toBeGreaterThan(0);
  });

  it('arrives where watching it would have', () => {
    const storage = memoryStorage();
    const live = advance(startJob(createCompany()), 200, createRng(9));
    saveJob(startJob(createCompany()), createRng(9), 0, storage);
    const back = applyOffline(readJobSave(storage)!, 200 * 1000);
    expect(back.state).toEqual(live);
  });
});
