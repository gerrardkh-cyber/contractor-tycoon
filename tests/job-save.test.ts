// Order 014 §4: the house job's own save, under its own key.
//
// Order 015 changed the shape of what is saved, so the version moved with it:
// a save written by 014 is refused rather than read as if it were a 015 one.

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
  const STAGE_SEC = rules.time.firstJob.stageSec;

  /** Order 015 §3-5 put the cap at a whole day. */
  it('replays at most twenty-four of them', () => {
    expect(cap).toBe(24 * 60 * 60);
    expect(offlineSecondsFor(0, cap * 1000)).toEqual({ sec: cap, capped: false });
    expect(offlineSecondsFor(0, cap * 2000)).toEqual({ sec: cap, capped: true });
  });

  it('builds on while nobody is watching, and the cards pile up', () => {
    const storage = memoryStorage();
    // A seeded roll, saved and restored: the replay has to use the state that
    // was written down, which is the whole reason the roll is serialisable.
    saveJob(startJob(createCompany()), createRng(1), 0, storage);

    // Four stages' worth of being away.
    const awayMs = STAGE_SEC * 4 * 1000;
    const saved = readJobSave(storage);
    expect(saved).not.toBe(null);
    const back = applyOffline(saved!, awayMs);

    expect(back.fresh).toBe(false);
    expect(back.offlineSec).toBe(STAGE_SEC * 4);
    // The house went up on its own, and four claims went in behind it.
    expect(back.state.stage).toBe(4);
    expect(back.state.claims).toHaveLength(4);
    // Order 017 §1: and four debts to the people who built them, each paid
    // either out of its own claim or on its date - never before the work.
    expect(back.state.buildSpent + stageCost(back.state.contract) * back.state.payables.length)
      .toBe(stageCost(back.state.contract) * 4);
    // And objections were waiting in the tray, holding money the client has.
    expect(back.state.cards.length).toBeGreaterThan(0);
    expect(heldTotal(back.state)).toBeGreaterThan(0);
  });

  /**
   * Order 015 §3-4: the money is not forfeited any more. Order 016 §2 then put
   * a floor under the waiting: a day away over a finished house comes back to
   * a job the client has closed out itself, with the fee at its cap and every
   * penny of the claim either banked or signed away - none of it written off.
   */
  it('comes back to a job the client closed out itself, with nothing written off', () => {
    const storage = memoryStorage();
    saveJob(startJob(createCompany()), constantRng(TWO_CARDS), 0, storage);
    const back = applyOffline(readJobSave(storage)!, cap * 1000);

    expect(back.state.phase).toBe('settled');
    expect(back.state.forcedHandover).toBe(true);
    expect(back.state.cards).toHaveLength(0);
    expect(back.state.lateFeePaid).toBe(Math.round(back.state.contract * rules.time.lateCapShare));
    // Order 016 §2-1: what was in the tray was taken as accepted, so the
    // contract is all there - some banked, the rest given away.
    expect(back.state.received + back.state.cut).toBe(back.state.contract);
    expect(back.state.cut).toBeGreaterThan(0);
    expect(heldTotal(back.state)).toBe(0);
  });

  it('arrives where watching it would have', () => {
    const storage = memoryStorage();
    const live = advance(startJob(createCompany()), 200, createRng(9));
    saveJob(startJob(createCompany()), createRng(9), 0, storage);
    const back = applyOffline(readJobSave(storage)!, 200 * 1000);
    expect(back.state).toEqual(live);
  });

  /** Order 015 §3-3: a claim from the last job is part of what is saved. */
  it('carries a defect claim through the save', () => {
    const storage = memoryStorage();
    const owing = {
      ...createCompany(),
      defectsDue: [{ templateId: 'rebar-cover', amount: 6600, dueInSec: 10 }],
    };
    saveJob(owing, createRng(3), 0, storage);
    expect(readJobSave(storage)?.state.defectsDue).toEqual(owing.defectsDue);
  });
});
