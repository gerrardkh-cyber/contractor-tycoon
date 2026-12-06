// Order 017 §1-8, over the top of order 016 §6-1: the money, as both orders
// left it.
//
//   §1 (017) nobody is paid before the work is done. A stage costs nothing to
//      start, the people who build it are owed the moment it is finished, and
//      that debt has a date on it: paid out of the client's money for that
//      stage if it arrives first, out of cash if the date does. Miss the date
//      with an empty till and they stop work until it is met. No borrowing.
//   §2 (016) when the fee for being late can grow no further the client ends
//      the job itself, so a site standing still is never standing still for
//      ever - §3-1 (017) splits that by whether the house was finished.
//   §3 (016, banded again by 017 §2) what the client thinks of us is in the
//      price of the next job.
//   §4 (016) one wording, once a job.
//
// The test that matters most is still the one in 016 §1-4, kept here word for
// word: whatever state the company is in, pressing accept and nothing else has
// to get the job finished. 017 widens it - the work no longer stops for want
// of a prepayment at all - but the promise is the same one.

import { describe, it, expect } from 'vitest';
import {
  act,
  advance,
  canAct,
  capReachedAfterSec,
  contractAdjustShare,
  contractFor,
  contractMultiplierFor,
  createCompany,
  createRng,
  deadlineSecOf,
  heldTotal,
  isStalled,
  lateFee,
  nextJob,
  overrunSec,
  owedDueInSec,
  owedTotal,
  paySecOf,
  rules,
  shownStage,
  showsStallNote,
  stageCost,
  stageCount,
  stageSecOf,
  startJob,
  unbuiltTotal,
  wasCancelled,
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
const PAY_SEC = rules.time.firstJob.paySec;
const COST = stageCost(rules.job.contract);
const PROGRESS = Math.round(
  rules.job.contract * rules.claim.claimShare * (1 - rules.claim.retentionShare),
);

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
 * A site the subcontractor has walked off. Nothing in the till, every claim
 * held behind a card, and the clock run on to the day the first stage's
 * builders were due to be paid.
 */
function stoppedSite(cash = 0): JobState {
  const broke: JobState = { ...started(), cash };
  const state = advance(broke, STAGE_SEC + PAY_SEC, constantRng(TWO_CARDS));
  expect(state.phase).toBe('building');
  expect(isStalled(state)).toBe(true);
  return state;
}

/** Plays a job out by accepting every card the moment it lands. */
function acceptEverything(from: JobState, rng: Rng): JobState {
  let state = from;
  const step = stageSecOf(state) / 4;
  const budget = stageSecOf(state) * stageCount()
    + deadlineSecOf(state) + capReachedAfterSec(state);
  const steps = Math.ceil(budget / step) + 4;
  for (let taken = 0; taken < steps && state.phase !== 'settled'; taken += 1) {
    for (const card of [...state.cards]) state = act(state, card.uid, 'accept', rng).state;
    if (state.phase === 'settled') break;
    state = advance(state, step, rng);
  }
  expect(state.phase).toBe('settled');
  return state;
}

// ---------------------------------------------------------------------------
// §1 the subcontractor is paid after the work, and will not wait for ever
// ---------------------------------------------------------------------------

describe('the people who build a stage', () => {
  it('are owed for it the moment it is finished, and not a second before', () => {
    const almost = advance(started(), STAGE_SEC - 1, constantRng(TWO_CARDS));
    expect(almost.payables).toEqual([]);
    expect(almost.buildSpent).toBe(0);

    // Order 017 §1-2: built, and owed for, with a date on the debt.
    const done = advance(started(), STAGE_SEC, constantRng(TWO_CARDS));
    expect(done.payables).toEqual([
      { stage: 0, amount: COST, dueAtSec: STAGE_SEC + PAY_SEC },
    ]);
    expect(owedTotal(done)).toBe(COST);
    expect(owedDueInSec(done)).toBe(PAY_SEC);
  });

  it('are paid out of that stage own claim the moment it lands', () => {
    // Order 017 §1-3, and with nothing in the till to pay them any other way.
    const state = advance({ ...started(), cash: 0 }, STAGE_SEC, constantRng(NO_CARDS));
    expect(state.claims[0]?.paid).toBe(true);
    expect(state.buildSpent).toBe(COST);
    expect(state.payables).toEqual([]);
    expect(state.cash).toBe(PROGRESS - COST);
    expect(isStalled(state)).toBe(false);
  });

  it('let a company with nothing in the till build a whole house', () => {
    // Order 017 §1-1: this is the door order 016 had bolted. Every stage pays
    // for itself out of its own claim, so no sum of money bars the way in.
    const state = advance({ ...started(), cash: 0 }, STAGE_SEC * stageCount(), constantRng(NO_CARDS));
    expect(state.phase).toBe('settled');
    expect(state.buildSpent).toBe(COST * stageCount());
    expect(state.received).toBe(state.contract);
    expect(state.stallCount).toBe(0);
  });

  it('are paid out of cash when the date comes round and the claim is held', () => {
    // Order 017 §1-4. One stage cost in hand, and the claim that should have
    // paid for it sitting behind two cards.
    const funded: JobState = { ...started(), cash: COST };
    const almost = advance(funded, STAGE_SEC + PAY_SEC - 1, constantRng(TWO_CARDS));
    expect(almost.buildSpent).toBe(0);
    expect(almost.cash).toBe(COST);

    const onTheDay = advance(funded, STAGE_SEC + PAY_SEC, constantRng(TWO_CARDS));
    expect(onTheDay.buildSpent).toBe(COST);
    expect(onTheDay.cash).toBe(0);
    expect(onTheDay.received).toBe(0);
    // Paid on the day, so nobody walked off and the work went on.
    expect(isStalled(onTheDay)).toBe(false);
    expect(onTheDay.stallCount).toBe(0);
  });

  it('are paid two minutes after the stage on the first job, and four hours after on the rest', () => {
    expect(PAY_SEC).toBe(2 * 60);
    expect(paySecOf(started())).toBe(PAY_SEC);
    const later = startJob(nextJob({ ...createCompany(), phase: 'settled' }));
    expect(paySecOf(later)).toBe(4 * 60 * 60);
    expect(advance(later, stageSecOf(later), constantRng(TWO_CARDS)).payables[0]?.dueAtSec)
      .toBe(stageSecOf(later) + 4 * 60 * 60);
  });

  it('stop work when the date goes by with nothing in the till', () => {
    const state = stoppedSite();
    // Order 017 §1-5. Two more stages went up while the first one's money was
    // held - the work never waited for it - and then the date came round.
    expect(isStalled(state)).toBe(true);
    expect(state.claims.length).toBeGreaterThan(1);
    expect(state.stage).toBe(3);
    expect(state.stageElapsedSec).toBe(0);
    expect(state.stallCount).toBe(1);
    expect(state.buildSpent).toBe(0);
    expect(state.cash).toBe(0);
    expect(owedDueInSec(state)).toBeLessThanOrEqual(0);
  });

  it('leave the work exactly where it was, however long they are off the site', () => {
    const state = advance(stoppedSite(), STAGE_SEC * 4, constantRng(TWO_CARDS));
    expect(isStalled(state)).toBe(true);
    expect(state.stage).toBe(3);
    expect(state.stageElapsedSec).toBe(0);
    // One stall, not one a step: the count is of times the work stopped.
    expect(state.stallCount).toBe(1);
    expect(state.stalledSec).toBe(STAGE_SEC * 4);
  });

  it('let the completion date run on regardless', () => {
    const base = stoppedSite();
    const state = advance(base, STAGE_SEC * 4, constantRng(TWO_CARDS));
    // Order 017 §1-5: standing still is not an excuse. The clock is the clock.
    expect(state.elapsedSec).toBe(base.elapsedSec + STAGE_SEC * 4);

    const late = advance(base, rules.time.firstJob.deadlineSec, constantRng(TWO_CARDS));
    expect(overrunSec(late)).toBeGreaterThan(0);
    expect(lateFee(late)).toBeGreaterThan(0);
  });

  it('come back the moment the money is there, with no button to press', () => {
    const stopped = stoppedSite();
    // Only what is actually overdue has to be found: the later stages' dates
    // are still ahead, and paying them early is not the company's business.
    const overdue = stopped.payables.filter((owed) => owed.dueAtSec <= stopped.elapsedSec);
    expect(overdue).toHaveLength(1);
    const funded: JobState = { ...stopped, cash: COST };
    const state = advance(funded, 1, constantRng(TWO_CARDS));

    expect(isStalled(state)).toBe(false);
    expect(state.buildSpent).toBe(COST);
    expect(state.cash).toBe(0);
    expect(state.payables).toHaveLength(stopped.payables.length - 1);
    // And it is working, not merely paid up: the stage is on the clock.
    expect(state.stageElapsedSec).toBe(1);
  });

  it('come back on the payments the tray lets go', () => {
    const stopped = stoppedSite();
    expect(stopped.cards.length).toBeGreaterThan(0);

    // One stage's claim can come to less than the stage cost once the cuts
    // are off it - two cards at 2.4% against an 18% payment - so clearing the
    // one stage that is overdue need not be enough on its own. What matters,
    // and what order 017 §1-5 promises, is that the tray is the way out: the
    // held money is there and accepting costs nothing to let it go.
    let after = stopped;
    for (const card of [...stopped.cards]) {
      after = act(after, card.uid, 'accept', constantRng(NO_CARDS)).state;
    }
    expect(after.received).toBeGreaterThan(0);
    // Paid, and back at work, inside those calls - not on the next frame.
    expect(after.buildSpent).toBeGreaterThanOrEqual(COST);
    expect(isStalled(after)).toBe(false);
    expect(after.cash).toBeGreaterThanOrEqual(0);
  });

  it('are never owed as a debt, and never take the cash below nothing', () => {
    let state: JobState = { ...started(), cash: COST };
    for (let i = 0; i < 400; i += 1) {
      state = advance(state, 5, constantRng(TWO_CARDS));
      expect(state.cash).toBeGreaterThanOrEqual(0);
    }
    expect(state.buildSpent).toBeLessThanOrEqual(COST * stageCount());
  });

  it('are explained once, the first time a company is ever late paying', () => {
    const stopped = stoppedSite();
    expect(showsStallNote(stopped)).toBe(true);
    // Not while they are being paid on time.
    expect(showsStallNote(started())).toBe(false);

    // A second stall, in the same job, has nothing more to teach.
    const twice: JobState = { ...stopped, stallCount: 2 };
    expect(showsStallNote(twice)).toBe(false);
    // Nor has a first stall in a company that has been here before.
    const again: JobState = { ...stopped, stallsBefore: 1 };
    expect(showsStallNote(again)).toBe(false);
  });

  it('carry what the company has learnt into the next job', () => {
    const settled = advance(stoppedSite(), rules.offline.maxSec, constantRng(TWO_CARDS));
    expect(settled.phase).toBe('settled');
    expect(settled.stallCount).toBeGreaterThan(0);
    expect(nextJob(settled).stallsBefore).toBe(settled.stallsBefore + settled.stallCount);
  });

  it('leave the picture showing the last stage that was really finished', () => {
    // Order 017 §3-2: no finished house over a sign saying the work stopped.
    const stopped = stoppedSite();
    expect(shownStage(stopped)).toBe(stopped.stage - 1);
    expect(shownStage(started())).toBe(0);
    expect(shownStage(createCompany())).toBe(0);
    const working = advance(started(), STAGE_SEC + 1, constantRng(TWO_CARDS));
    expect(shownStage(working)).toBe(working.stage);
  });
});

// ---------------------------------------------------------------------------
// §1-4 the way out always exists
// ---------------------------------------------------------------------------

describe('accepting, and nothing else', () => {
  it('is open whatever the cash is', () => {
    const stalled = stoppedSite();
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
 * Order 017 §1-9: the floor, which is where order 016 left a company stuck.
 *
 * Under 016 a stage had to be paid for before it could start, so a company
 * below one stage cost could not build, could not claim, and had nothing to
 * accept - an absorbing state at nothing. 017 took the prepayment out, so the
 * floor is no longer a floor at all: the work goes on, the claims go in, and
 * the tray is the way out. These hold that where it is.
 */
describe('a company at the floor', () => {
  /** A later job with less than one stage cost in hand. */
  function belowOneStage(cash: number): JobState {
    const offered = nextJob({ ...createCompany(), phase: 'settled' });
    return startJob({ ...offered, cash });
  }

  it('builds anyway, and claims for what it built', () => {
    for (const cash of [0, 1, COST - 1]) {
      const running = belowOneStage(cash);
      expect(isStalled(running)).toBe(false);
      const state = advance(running, stageSecOf(running), constantRng(TWO_CARDS));
      expect(state.claims, `cash ${cash}`).toHaveLength(1);
      expect(state.cards.length, `cash ${cash}`).toBeGreaterThan(0);
      expect(heldTotal(state), `cash ${cash}`).toBeGreaterThan(0);
    }
  });

  it('climbs back out by pressing accept and nothing else', () => {
    // Five jobs from nothing at all, answering every card the one way that
    // costs no cash. Order 017 §1-9 wants this to be the ordinary case.
    let recovered = 0;
    for (let seed = 1; seed <= 20; seed += 1) {
      const rng = createRng(seed);
      let offered = nextJob({ ...createCompany(), phase: 'settled', cash: 0 });
      for (let job = 0; job < 5; job += 1) {
        offered = nextJob(acceptEverything(startJob(offered), rng));
      }
      if (offered.cash >= stageCost(offered.contract)) recovered += 1;
    }
    expect(recovered).toBeGreaterThanOrEqual(19);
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

  it('tears the contract up when the house is not finished', () => {
    // Order 017 §3-1. The subcontractor walked off at stage four, so two
    // stages were never built - and what the client ended was the contract.
    const closed = advance(stoppedSite(), rules.offline.maxSec, constantRng(TWO_CARDS));
    expect(closed.phase).toBe('settled');
    expect(wasCancelled(closed)).toBe(true);
    // Not a handover: the house is not there to hand over.
    expect(wasForcedHandover(closed)).toBe(false);

    const built = closed.claims.length;
    expect(built).toBeLessThan(stageCount());
    // §3-1: the stages that were never built were never claimed for, and the
    // account says what that came to.
    const perStage = Math.round(closed.contract * rules.claim.claimShare);
    expect(unbuiltTotal(closed)).toBe(perStage * (stageCount() - built));
    expect(closed.received + closed.cut).toBe(perStage * built);
    expect(nextJob(closed).phase).toBe('offered');
  });

  it('is a handover, not a termination, when every stage is standing', () => {
    const closed = toTheCap(started());
    expect(wasForcedHandover(closed)).toBe(true);
    expect(wasCancelled(closed)).toBe(false);
    expect(unbuiltTotal(closed)).toBe(0);
  });

  it('pays the people who built what was built, out of what came in', () => {
    const closed = advance(stoppedSite(), rules.offline.maxSec, constantRng(TWO_CARDS));
    // Order 017 §1: the proceeds settle the subcontractors before the fee.
    expect(closed.buildSpent).toBe(COST * closed.claims.length);
    expect(closed.payables).toEqual([]);
    expect(closed.cash).toBeGreaterThanOrEqual(0);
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
    // Order 017 §2 moved the middle band's top from 69 down to 59, so the
    // reward is five handovers away rather than ten: 39 is the low band and 40
    // the middle one, 59 the middle and 60 the top.
    expect(contractMultiplierFor(39)).toBeLessThan(contractMultiplierFor(40));
    expect(contractMultiplierFor(59)).toBeLessThan(contractMultiplierFor(60));
  });

  it('is within reach of a company that keeps its dates', () => {
    // Order 017 §2: five handovers inside the date at +2 each, from a start
    // of 50, and the sixth job is worth a tenth more.
    const climb = (rules.trust.contractByTrust[1]!.maxTrust + 1 - rules.trust.start)
      / rules.trust.completedInTime;
    expect(climb).toBe(5);
  });

  it('prices the job the client offers, not the one just finished', () => {
    for (const trust of [rules.trust.min, 39, 40, 59, 60, rules.trust.max]) {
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
