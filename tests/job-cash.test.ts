// Order 016 §6-1: the rules order 016 added.
//
// Four of them, and they lean on each other:
//
//   §1 a stage that cannot be paid for does not start, and the site stands
//      still until a payment lands. No borrowing.
//   §2 when the fee for being late can grow no further, the client closes the
//      job out itself, so a site standing still is never a site standing
//      still for ever.
//   §3 what the client thinks of us is in the price of the next job.
//   §4 one wording, once a job.
//
// The test that matters most is the one in §1-4: whatever state the company is
// in, pressing accept and nothing else has to get the job finished. Accepting
// costs no cash, so it is the one answer that is always open - and that is
// what keeps the game from ever reaching a wall it cannot be played off.

import { describe, it, expect } from 'vitest';
import {
  act,
  advance,
  canAct,
  capReachedAfterSec,
  cardTemplates,
  contractAdjustShare,
  contractFor,
  contractMultiplierFor,
  createCompany,
  createRng,
  isStalled,
  lateFee,
  nextJob,
  overrunSec,
  rules,
  showsStallNote,
  stageCost,
  stageCount,
  stageSecOf,
  startJob,
  wasForcedHandover,
  type JobState,
  type Rng,
} from '../src/site';
import { applyOffline, readJobSave, saveJob, type StorageLike } from '../src/save/job';

/** Always the same number: forces one branch of every roll. */
function constantRng(value: number): Rng {
  let state = 0;
  return {
    next: () => value,
    getState: () => state,
    setState: (next: number) => void (state = next),
  };
}

const TWO_CARDS = 0.999;
const NO_CARDS = 0;

const STAGE_SEC = rules.time.firstJob.stageSec;
const COST = stageCost(rules.job.contract);

function started(): JobState {
  return startJob(createCompany());
}

function memoryStorage(): StorageLike {
  const held = new Map<string, string>();
  return {
    getItem: (key) => held.get(key) ?? null,
    setItem: (key, value) => void held.set(key, value),
    removeItem: (key) => void held.delete(key),
  };
}

/**
 * A site that has run out of money. The first stage is paid for out of the
 * opening cash; the second is the one that cannot start, because the first
 * stage's payment is sitting behind a card.
 */
function stalledSite(cash = 0): JobState {
  const broke: JobState = { ...started(), cash };
  const state = advance(broke, STAGE_SEC, constantRng(TWO_CARDS));
  expect(state.phase).toBe('building');
  return state;
}

// ---------------------------------------------------------------------------
// §1 the money stops the building
// ---------------------------------------------------------------------------

describe('a stage that cannot be paid for', () => {
  it('does not start, and takes nothing out of the cash it has', () => {
    const state = stalledSite();
    expect(isStalled(state)).toBe(true);
    expect(state.stage).toBe(1);
    expect(state.stageElapsedSec).toBe(0);
    // Order 016 §1-4: no part payment and no debt. One stage was paid for and
    // that is all that has been spent.
    expect(state.buildSpent).toBe(COST);
    expect(state.cash).toBe(0);
    expect(state.stallCount).toBe(1);
  });

  it('leaves the work exactly where it was, however long it stands there', () => {
    const state = advance(stalledSite(), STAGE_SEC * 4, constantRng(TWO_CARDS));
    expect(isStalled(state)).toBe(true);
    expect(state.stage).toBe(1);
    expect(state.stageElapsedSec).toBe(0);
    expect(state.claims).toHaveLength(1);
    // One stall, not one a step: the count is of times it stopped.
    expect(state.stallCount).toBe(1);
    expect(state.stalledSec).toBe(STAGE_SEC * 4);
  });

  it('lets the completion date run on regardless', () => {
    const base = stalledSite();
    const state = advance(base, STAGE_SEC * 4, constantRng(TWO_CARDS));
    // Order 016 §1-3: standing still is not an excuse. The clock is the clock.
    expect(state.elapsedSec).toBe(base.elapsedSec + STAGE_SEC * 4);

    const late = advance(base, rules.time.firstJob.deadlineSec, constantRng(TWO_CARDS));
    expect(overrunSec(late)).toBeGreaterThan(0);
    expect(lateFee(late)).toBeGreaterThan(0);
  });

  it('starts the moment the cash is there, with no button to press', () => {
    const stalled = stalledSite();
    const funded: JobState = { ...stalled, cash: COST };
    const state = advance(funded, 1, constantRng(TWO_CARDS));

    expect(isStalled(state)).toBe(false);
    expect(state.cash).toBe(0);
    expect(state.buildSpent).toBe(COST * 2);
    // And it is building, not merely paid up: the second is on the clock.
    expect(state.stageElapsedSec).toBe(1);
  });

  it('starts again on the payment an accepted objection lets go', () => {
    // A pound short, so the money a card is holding is what makes the
    // difference - which is the whole of order 016 §1-2.
    const stalled = stalledSite(COST - 1);
    expect(isStalled(stalled)).toBe(true);
    expect(stalled.cards.length).toBeGreaterThan(0);

    // The claim is let go when the last card against it goes, so the accept
    // that pays for the stage is the accept that empties that stage's cards.
    let after = stalled;
    for (const card of [...stalled.cards]) {
      after = act(after, card.uid, 'accept', constantRng(NO_CARDS)).state;
    }
    expect(after.received).toBeGreaterThan(0);
    // Paid, and under way, inside the one call - not on the next frame.
    expect(isStalled(after)).toBe(false);
    expect(after.buildSpent).toBe(COST * 2);
  });

  it('is explained once, the first time a company ever sees it', () => {
    const stalled = stalledSite();
    expect(showsStallNote(stalled)).toBe(true);
    // Not while the money is there.
    expect(showsStallNote(started())).toBe(false);

    // A second stall, in the same job, has nothing more to teach.
    const twice: JobState = { ...stalled, stallCount: 2 };
    expect(showsStallNote(twice)).toBe(false);
    // Nor has a first stall in a company that has stalled before.
    const again: JobState = { ...stalled, stallsBefore: 1 };
    expect(showsStallNote(again)).toBe(false);
  });

  it('carries what the company has learnt into the next job', () => {
    const settled = advance(stalledSite(), rules.offline.maxSec, constantRng(TWO_CARDS));
    expect(settled.phase).toBe('settled');
    expect(settled.stallCount).toBeGreaterThan(0);
    expect(nextJob(settled).stallsBefore).toBe(settled.stallsBefore + settled.stallCount);
  });
});

// ---------------------------------------------------------------------------
// §1-4 the way out always exists
// ---------------------------------------------------------------------------

describe('accepting, and nothing else', () => {
  it('is open whatever the cash is', () => {
    const stalled = stalledSite();
    for (const card of stalled.cards) {
      expect(canAct(stalled, card, 'accept')).toBe(true);
      // The other two are not: one costs money, and this one is unexplained.
      expect(canAct(stalled, card, 'fix')).toBe(false);
    }
  });

  /**
   * Order 016 §1-4, written out as a test because it is the promise the whole
   * of §1 rests on: there is no state of the company from which the job cannot
   * be finished. Accept costs nothing, so it can always be pressed; it lets
   * the held payment go, which pays for the next stage; and if the player
   * never presses anything at all, §2 ends the job instead.
   */
  it('finishes the job from any state the company can be in', () => {
    const cashes = [0, 1, COST - 1, COST, COST * 3, rules.job.startCash];
    const trusts = [rules.trust.min, rules.trust.start, rules.trust.max];

    for (let seed = 1; seed <= 12; seed += 1) {
      for (const cash of cashes) {
        for (const trust of trusts) {
          const rng = createRng(seed);
          let state: JobState = { ...startJob({ ...createCompany(), trust }), cash };

          const step = stageSecOf(state) / 4;
          const budget =
            stageSecOf(state) * stageCount() + rules.time.firstJob.deadlineSec + capReachedAfterSec(state);
          const steps = Math.ceil(budget / step) + 4;

          for (let taken = 0; taken < steps && state.phase !== 'settled'; taken += 1) {
            for (const card of [...state.cards]) {
              state = act(state, card.uid, 'accept', rng).state;
            }
            if (state.phase === 'settled') break;
            state = advance(state, step, rng);
          }

          const where = `seed ${seed}, cash ${cash}, trust ${trust}`;
          expect(state.phase, where).toBe('settled');
          // And nothing was written off on the way: every claim that was
          // raised was either banked or signed away.
          const claimed = state.claims.reduce((sum, claim) => sum + claim.amount, 0);
          expect(state.received + state.cut, where).toBe(claimed);
          expect(state.cash, where).toBeGreaterThanOrEqual(0);
        }
      }
    }
  });
});

/**
 * Where the device in order 016 §1-4 reaches, and where it stops.
 *
 * Accepting a card lets its claim go, and that payment is what buys the next
 * stage - but accepting also takes a cut off the very claim that has to pay.
 * One progress payment is 18% of the contract and one stage costs 15.8%, so
 * there is 2.2% of room; an accepted cut is 1.6% to 2.4% a card. At the floor,
 * therefore, whether the site starts moving again comes down to arithmetic,
 * and these two tests hold both sides of it where they are.
 *
 * docs/HANDOFF.md 016 reports what this means for a company that has run its
 * cash down to that floor. It is an open question, not a settled rule.
 */
describe('what one released claim can buy', () => {
  /** A later job with exactly one stage cost in hand, built to its first claim. */
  function atTheFloor(): JobState {
    const offered = nextJob({ ...createCompany(), phase: 'settled' });
    const running = startJob({ ...offered, cash: stageCost(offered.contract) });
    expect(running.cash).toBe(0);
    // The middle trust band reads 0/1/2 off 0.25/0.45/0.30, so a roll in the
    // second slice is exactly one card.
    const state = advance(running, stageSecOf(running), constantRng(0.5));
    expect(state.cards).toHaveLength(1);
    expect(isStalled(state)).toBe(true);
    return state;
  }

  /** The same state with the one card's cut set to a chosen figure. */
  function withCut(state: JobState, acceptCut: number): JobState {
    return { ...state, cards: state.cards.map((card) => ({ ...card, acceptCut })) };
  }

  const FLOOR = atTheFloor();
  const COST_OF_STAGE = stageCost(FLOOR.contract);
  const PROGRESS = FLOOR.claims[0]!.progress;

  it('is less room than the dearest card on the deck would take', () => {
    // $18,000 against $15,800 on the given numbers: $2,200 of room, where a
    // single accepted cut runs to $2,400. That is the whole of the difficulty.
    const room = PROGRESS - COST_OF_STAGE;
    expect(room).toBeGreaterThan(0);
    const dearest = Math.max(...cardTemplates.map((card) => card.acceptCutShare));
    expect(room).toBeLessThan(Math.round(FLOOR.contract * dearest));
  });

  it('starts the site again when that leaves enough for the next stage', () => {
    const card = FLOOR.cards[0]!;
    const state = withCut(FLOOR, PROGRESS - COST_OF_STAGE);
    const after = act(state, card.uid, 'accept', constantRng(NO_CARDS)).state;
    expect(after.received).toBe(COST_OF_STAGE);
    expect(isStalled(after)).toBe(false);
    expect(after.cash).toBe(0);
  });

  it('leaves it standing when the cut has eaten the difference', () => {
    const card = FLOOR.cards[0]!;
    const state = withCut(FLOOR, PROGRESS - COST_OF_STAGE + 1);
    const after = act(state, card.uid, 'accept', constantRng(NO_CARDS)).state;
    expect(after.cards).toHaveLength(0);
    // The money came in - nothing is written off - and it is still a pound
    // short of the stage it has to pay for.
    expect(after.cash).toBe(COST_OF_STAGE - 1);
    expect(isStalled(after)).toBe(true);
    // And with nothing left in the tray there is nothing more to accept, so
    // order 016 §2 is what ends this job.
    const closed = advance(after, rules.offline.maxSec, constantRng(NO_CARDS));
    expect(closed.phase).toBe('settled');
    expect(wasForcedHandover(closed)).toBe(true);
    expect(closed.claims).toHaveLength(1);
  });

  it('is never there at all below one stage cost, because nothing is claimed', () => {
    const offered = nextJob({ ...createCompany(), phase: 'settled' });
    const running = startJob({ ...offered, cash: stageCost(offered.contract) - 1 });
    expect(isStalled(running)).toBe(true);
    expect(running.buildSpent).toBe(0);

    const closed = advance(running, rules.offline.maxSec, constantRng(TWO_CARDS));
    expect(closed.claims).toHaveLength(0);
    expect(closed.cards).toHaveLength(0);
    expect(closed.received).toBe(0);
    expect(wasForcedHandover(closed)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// §2 the client closes the job out itself
// ---------------------------------------------------------------------------

describe('the client closing the job out', () => {
  function toTheCap(state: JobState, rng: Rng = constantRng(TWO_CARDS)): JobState {
    return advance(state, rules.time.firstJob.deadlineSec + capReachedAfterSec(state), rng);
  }

  it('happens exactly when the fee can grow no further', () => {
    const base = started();
    const until = rules.time.firstJob.deadlineSec + capReachedAfterSec(base) - base.elapsedSec;

    const justBefore = advance(base, until - 1, constantRng(TWO_CARDS));
    expect(justBefore.phase).toBe('awaiting');
    expect(wasForcedHandover(justBefore)).toBe(false);

    const atTheCap = advance(base, until, constantRng(TWO_CARDS));
    expect(atTheCap.phase).toBe('settled');
    expect(wasForcedHandover(atTheCap)).toBe(true);
  });

  it('takes every card still standing as accepted, and says which', () => {
    const waiting = advance(started(), STAGE_SEC * stageCount(), constantRng(TWO_CARDS));
    expect(waiting.cards.length).toBeGreaterThan(0);
    const standing = waiting.cards.map((card) => card.templateId);

    const closed = toTheCap(started());
    expect(closed.cards).toHaveLength(0);
    expect(closed.cut).toBeGreaterThan(0);
    // Order 016 §2-2: in the cause list, so the account says what it cost.
    const accepted = closed.settled.filter((entry) => entry.action === 'accept');
    expect(accepted.length).toBeGreaterThanOrEqual(standing.length);
    expect(closed.lateFeePaid).toBe(Math.round(closed.contract * rules.time.lateCapShare));
  });

  it('still pays for the work that was done, and writes nothing off', () => {
    const closed = toTheCap(started());
    // Every stage was built here, so the whole contract is accounted for.
    expect(closed.claims).toHaveLength(stageCount());
    expect(closed.received + closed.cut).toBe(closed.contract);
  });

  it('earns the client no confidence: a forced handover is a late one', () => {
    const closed = toTheCap(started());
    expect(closed.trust).toBe(rules.trust.start);
  });

  it('ends a job whose site never got going', () => {
    // No cash at all, so stage two never starts and no further claim is ever
    // raised. Without §2 this job would stand here for the rest of time.
    const closed = advance(stalledSite(), rules.offline.maxSec, constantRng(TWO_CARDS));
    expect(closed.phase).toBe('settled');
    expect(wasForcedHandover(closed)).toBe(true);
    expect(closed.claims).toHaveLength(1);
    // Paid for the one stage that was built, and not a penny for the other four.
    expect(closed.received + closed.cut).toBe(closed.claims[0]!.amount);
    expect(nextJob(closed).phase).toBe('offered');
  });

  it('happens the same way while the tab was shut', () => {
    const storage = memoryStorage();
    saveJob(started(), createRng(5), 0, storage);
    const away = applyOffline(readJobSave(storage)!, (rules.time.firstJob.deadlineSec + 600) * 1000);

    const watched = advance(started(), rules.time.firstJob.deadlineSec + 600, createRng(5));
    expect(away.state).toEqual(watched);
    expect(away.state.phase).toBe('settled');
  });

  it('lands in the same place whether it is watched or not', () => {
    for (let seed = 1; seed <= 20; seed += 1) {
      const away = toTheCap(started(), createRng(seed));

      let watched = started();
      const rng = createRng(seed);
      const step = STAGE_SEC / 8;
      const steps = Math.ceil(
        (rules.time.firstJob.deadlineSec + capReachedAfterSec(watched)) / step,
      );
      for (let taken = 0; taken < steps; taken += 1) watched = advance(watched, step, rng);

      expect(watched.phase, `seed ${seed}`).toBe('settled');
      expect(watched.forcedHandover, `seed ${seed}`).toBe(away.forcedHandover);
      expect(watched.received, `seed ${seed}`).toBe(away.received);
      expect(watched.cut, `seed ${seed}`).toBe(away.cut);
      expect(watched.lateFeePaid, `seed ${seed}`).toBe(away.lateFeePaid);
    }
  });
});

// ---------------------------------------------------------------------------
// §3 trust is in the price
// ---------------------------------------------------------------------------

describe('what the client thinks of us', () => {
  const standard = rules.job.contract;

  it('is worth a tenth either way, and nothing in the middle', () => {
    expect(contractFor(rules.trust.min)).toBe(Math.round(standard * 0.9));
    expect(contractFor(rules.trust.start)).toBe(standard);
    expect(contractFor(rules.trust.max)).toBe(Math.round(standard * 1.1));
  });

  it('reads the band at its edges, not past them', () => {
    const bands = rules.trust.contractByTrust;
    for (const band of bands) {
      expect(contractMultiplierFor(band.maxTrust)).toBe(band.multiplier);
    }
    // 39 is the low band and 40 is the middle one; 69 the middle and 70 the top.
    expect(contractMultiplierFor(39)).toBeLessThan(contractMultiplierFor(40));
    expect(contractMultiplierFor(69)).toBeLessThan(contractMultiplierFor(70));
  });

  it('prices the job the client offers, not the one just finished', () => {
    for (const trust of [rules.trust.min, 39, 40, 69, 70, rules.trust.max]) {
      const settled: JobState = { ...createCompany(), phase: 'settled', trust };
      expect(nextJob(settled).contract).toBe(contractFor(trust));
      expect(nextJob(settled).trust).toBe(trust);
    }
  });

  it('starts a new company at the standard price, whatever happens later', () => {
    expect(createCompany().contract).toBe(standard);
    expect(createCompany().trust).toBe(rules.trust.start);
  });

  it('moves the construction cost with it, so the margin does not change', () => {
    for (const trust of [rules.trust.min, rules.trust.start, rules.trust.max]) {
      const offered: JobState = { ...createCompany(), phase: 'settled', trust };
      const job = nextJob(offered);
      const build = stageCost(job.contract) * stageCount();
      expect(build / job.contract).toBeCloseTo(rules.job.buildCostShare, 4);
    }
  });

  it('tells the player why, before a spade goes in', () => {
    const dearer: JobState = { ...createCompany(), trust: rules.trust.max };
    const cheaper: JobState = { ...createCompany(), trust: rules.trust.min };
    expect(contractAdjustShare(dearer)).toBeCloseTo(0.1, 6);
    expect(contractAdjustShare(cheaper)).toBeCloseTo(-0.1, 6);
    expect(contractAdjustShare(createCompany())).toBe(0);
  });

  it('pays and claims against this job own contract, not the standard one', () => {
    const offered: JobState = { ...createCompany(), phase: 'settled', trust: rules.trust.max };
    const running = startJob(nextJob(offered));
    // The second job runs on the slow clock, which is the point of order 015 §3-5.
    const done = advance(running, stageSecOf(running) * stageCount(), constantRng(NO_CARDS));
    expect(done.phase).toBe('settled');
    expect(done.contract).toBeGreaterThan(standard);
    expect(done.received).toBe(done.contract);
  });
});

// ---------------------------------------------------------------------------
// §4 one wording, once a job
// ---------------------------------------------------------------------------

describe('the wording of an objection', () => {
  /** Every wording this job has used, in the order it was first raised. */
  function wordingsOf(state: JobState): string[] {
    return [...state.settled.map((entry) => entry.templateId), ...state.cards.map((card) => card.templateId)];
  }

  /** Plays one whole job, answering everything at once so the tray turns over. */
  function wholeJob(seed: number, trust: number): JobState {
    const rng = createRng(seed);
    let state: JobState = { ...startJob({ ...createCompany(), trust }) };
    const step = STAGE_SEC / 4;
    for (let taken = 0; taken < 60 && state.phase !== 'settled'; taken += 1) {
      for (const card of [...state.cards]) state = act(state, card.uid, 'accept', rng).state;
      if (state.phase === 'settled') break;
      state = advance(state, step, rng);
    }
    expect(state.phase).toBe('settled');
    return state;
  }

  it('is never used twice in a job the deck can cover', () => {
    // The top trust band raises at most one card an inspection, so five in a
    // job at the very most - well inside the twelve there are.
    for (let seed = 1; seed <= 120; seed += 1) {
      const used = wordingsOf(wholeJob(seed, rules.trust.max));
      expect(new Set(used).size, `seed ${seed}: ${used.join(', ')}`).toBe(used.length);
    }
  });

  it('is repeated only once there is nothing left to say', () => {
    // The bottom band raises up to three an inspection, which can outrun the
    // deck. When it does, every any-stage wording has been used first.
    const anyStage = rules.job.stages.length;
    expect(anyStage).toBeGreaterThan(0);
    const spread = 8; // the eight objections that fit any stage

    for (let seed = 1; seed <= 120; seed += 1) {
      const used = wordingsOf(wholeJob(seed, rules.trust.min));
      const distinct = new Set(used).size;
      const where = `seed ${seed}: ${used.join(', ')}`;
      if (used.length <= spread) expect(distinct, where).toBe(used.length);
      else expect(distinct, where).toBeGreaterThanOrEqual(spread);
    }
  });

  it('counts a card already answered, not just one still in the tray', () => {
    // One card, answered at once, over and over: order 015 would have been
    // free to raise the same wording again straight away.
    const rng = createRng(4242);
    let state: JobState = { ...startJob({ ...createCompany(), trust: rules.trust.max }) };
    const seen: string[] = [];
    for (let taken = 0; taken < 40 && state.phase !== 'settled'; taken += 1) {
      for (const card of [...state.cards]) {
        seen.push(card.templateId);
        state = act(state, card.uid, 'accept', rng).state;
      }
      if (state.phase === 'settled') break;
      state = advance(state, STAGE_SEC / 4, rng);
    }
    expect(seen.length).toBeGreaterThan(1);
    expect(new Set(seen).size).toBe(seen.length);
  });
});
