// Order 015 §4-1: the rules order 015 added or replaced.
//
// 014's "결재 기한" is gone and with it the idea that money can be forfeited.
// What is left is a completion date, a tray that has to be empty before the
// house counts as handed over, and a fee that grows while it is not.
//
// Every roll here is scripted or seeded, so a failure means a rule moved.

import { describe, it, expect } from 'vitest';
import {
  act,
  advance,
  capReachedAfterSec,
  cardTemplates,
  createCompany,
  createRng,
  deadlineLeft,
  deadlineSecOf,
  defectCauses,
  defectWindowSec,
  heldTotal,
  lateFee,
  nextJob,
  overrunSec,
  profit,
  retentionTotal,
  rules,
  stageCount,
  stageSecOf,
  startJob,
  templateById,
  type Card,
  type JobState,
  type Rng,
} from '../src/site';

/** Always the same number: forces one branch of every roll. */
function constantRng(value: number): Rng {
  let state = 0;
  return {
    next: () => value,
    getState: () => state,
    setState: (next: number) => void (state = next),
  };
}

/** A written-out run of rolls, repeated once it is used up. */
function scriptedRng(values: readonly number[]): Rng {
  let at = 0;
  return {
    next: () => {
      const value = values[at % values.length] ?? 0;
      at += 1;
      return value;
    },
    getState: () => at,
    setState: (next: number) => void (at = next),
  };
}

const CONTRACT = rules.job.contract;
const CLAIM = Math.round(CONTRACT * rules.claim.claimShare);
const RETENTION = Math.round(CLAIM * rules.claim.retentionShare);
const PROGRESS = CLAIM - RETENTION;

/** The mid trust band reads 0/1/2, so the top of the roll is two cards. */
const TWO_CARDS = 0.999;
const NO_CARDS = 0;

function started(): JobState {
  return startJob(createCompany());
}

/** The same company on its second job, where the real pace of the game is. */
function secondJob(): JobState {
  const first = advance(started(), rules.time.firstJob.stageSec * stageCount(), constantRng(NO_CARDS));
  expect(first.phase).toBe('settled');
  return startJob(nextJob(first));
}

// ---------------------------------------------------------------------------
// §3-5 the clock
// ---------------------------------------------------------------------------

describe('how long a job takes', () => {
  it('runs the first job in minutes and every one after it in hours', () => {
    expect(stageSecOf(createCompany())).toBe(rules.time.firstJob.stageSec);
    expect(deadlineSecOf(createCompany())).toBe(rules.time.firstJob.deadlineSec);

    const second = secondJob();
    expect(second.jobNo).toBe(2);
    expect(stageSecOf(second)).toBe(rules.time.laterJobs.stageSec);
    expect(deadlineSecOf(second)).toBe(rules.time.laterJobs.deadlineSec);
  });

  it('leaves the first job five minutes of slack and the second eight hours', () => {
    const first = rules.time.firstJob;
    const later = rules.time.laterJobs;
    expect(first.deadlineSec - first.stageSec * stageCount()).toBe(300);
    expect(later.deadlineSec - later.stageSec * stageCount()).toBe(8 * 60 * 60);
  });

  it('counts the completion date down from the day work starts', () => {
    expect(deadlineLeft(createCompany())).toBe(rules.time.firstJob.deadlineSec);
    const state = advance(started(), 100, constantRng(NO_CARDS));
    expect(deadlineLeft(state)).toBe(rules.time.firstJob.deadlineSec - 100);
    expect(overrunSec(state)).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// §3-4 completion is not recognised while a card is standing
// ---------------------------------------------------------------------------

describe('waiting for completion', () => {
  function toHandover(): JobState {
    return advance(started(), rules.time.firstJob.stageSec * stageCount(), constantRng(TWO_CARDS));
  }

  it('does not hand the house over while one objection is still open', () => {
    const state = toHandover();
    expect(state.phase).toBe('awaiting');
    expect(state.cards.length).toBeGreaterThan(0);
    // Not one penny of the retention has been let go, and every penny of the
    // contract is somewhere: banked, held by a card, or still retained.
    expect(retentionTotal(state)).toBe(RETENTION * stageCount());
    expect(state.received + heldTotal(state) + retentionTotal(state) + state.cut).toBe(CONTRACT);
    expect(heldTotal(state)).toBeGreaterThan(0);
  });

  /**
   * Order 015 left this wait open-ended; order 016 §2 put an end on it at the
   * point where the fee can grow no further. Up to there, nothing has changed.
   */
  it('keeps waiting as long as the fee is still climbing', () => {
    const start = toHandover();
    const until = rules.time.firstJob.deadlineSec + capReachedAfterSec(start) - start.elapsedSec;
    const state = advance(start, until - 1, constantRng(TWO_CARDS));
    expect(state.phase).toBe('awaiting');
    expect(state.cards.length).toBeGreaterThan(0);
  });

  it('hands over the moment the last card goes, and releases the whole retention', () => {
    let state = toHandover();
    const trust = state.trust;
    for (const card of [...state.cards]) {
      state = act(state, card.uid, 'accept', constantRng(TWO_CARDS)).state;
    }
    expect(state.phase).toBe('settled');
    expect(state.received).toBe(CONTRACT - state.cut);
    expect(state.trust).toBe(trust + rules.trust.completedInTime);
  });

  it('goes straight to settled when the last inspection finds nothing', () => {
    const state = advance(started(), rules.time.firstJob.stageSec * stageCount(), constantRng(NO_CARDS));
    expect(state.phase).toBe('settled');
    expect(state.received).toBe(CONTRACT);
  });
});

// ---------------------------------------------------------------------------
// §3-4 the money is never forfeited
// ---------------------------------------------------------------------------

describe('money the client is sitting on', () => {
  it('is paid whenever the card is answered, however late that is', () => {
    let state = advance(started(), rules.time.firstJob.stageSec, constantRng(TWO_CARDS));
    expect(heldTotal(state)).toBe(PROGRESS);

    // Everything but the last second of the longest wait there is. 014 would
    // have written this money off well before here.
    const until = rules.time.firstJob.deadlineSec + capReachedAfterSec(state) - state.elapsedSec;
    state = advance(state, until - 1, constantRng(TWO_CARDS));
    expect(state.phase).toBe('awaiting');
    expect(heldTotal(state)).toBeGreaterThan(0);

    for (const card of [...state.cards]) {
      state = act(state, card.uid, 'accept', constantRng(TWO_CARDS)).state;
    }
    expect(state.phase).toBe('settled');
    expect(state.forcedHandover).toBe(false);
    // Every penny of the contract is accounted for: banked or signed away.
    expect(state.received + state.cut).toBe(CONTRACT);
  });

  it('adds up to the contract however the cards were answered', () => {
    const rng = createRng(77);
    let state = secondJob();
    for (let i = 0; i < 4000 && state.phase !== 'settled'; i += 1) {
      state = advance(state, 5, rng);
      const card = state.cards.find((entry) => entry.fixingLeftSec === null);
      if (card) {
        const choice = i % 3 === 0 ? 'fix' : i % 3 === 1 ? 'appeal' : 'accept';
        state = act(state, card.uid, choice, rng).state;
      }
    }
    expect(state.phase).toBe('settled');
    expect(state.received + state.cut).toBe(CONTRACT);
  });
});

// ---------------------------------------------------------------------------
// §3-4 the fee for being late
// ---------------------------------------------------------------------------

describe('the fee for handing over late', () => {
  function heldPastTheDate(sec: number): JobState {
    const state = advance(started(), rules.time.firstJob.deadlineSec + sec, constantRng(TWO_CARDS));
    expect(state.phase).toBe('awaiting');
    return state;
  }

  /** The last moment before order 016 §2 takes the job out of the tray. */
  const CAP_SEC = capReachedAfterSec(started());

  it('is nothing at all while the date is still ahead', () => {
    const state = advance(started(), rules.time.firstJob.stageSec, constantRng(TWO_CARDS));
    expect(lateFee(state)).toBe(0);
  });

  it('grows with the time over, at the rate the contract states', () => {
    const { lateWindowSec, lateSharePerWindow } = rules.time.firstJob;
    const perWindow = CONTRACT * lateSharePerWindow;

    expect(overrunSec(heldPastTheDate(lateWindowSec))).toBe(lateWindowSec);
    expect(lateFee(heldPastTheDate(lateWindowSec))).toBe(Math.round(perWindow));
    expect(lateFee(heldPastTheDate(lateWindowSec * 2))).toBe(Math.round(perWindow * 2));
    // Part of a window counts as part of the fee: it climbs, it does not step.
    expect(lateFee(heldPastTheDate(lateWindowSec / 2))).toBe(Math.round(perWindow / 2));
  });

  it('stops at the cap, which is also where the client steps in', () => {
    const cap = Math.round(CONTRACT * rules.time.lateCapShare);
    // A second short of the cap the fee is still climbing, and all but there.
    expect(lateFee(heldPastTheDate(CAP_SEC - 1))).toBeLessThan(cap);
    expect(lateFee(heldPastTheDate(CAP_SEC - 1))).toBeGreaterThan(cap * 0.99);
    // Order 016 §2: at the cap the fee can grow no further, so the client
    // closes the job out rather than leaving the house standing there - and
    // two days later the figure is the same as it was at that moment.
    for (const away of [CAP_SEC, rules.offline.maxSec]) {
      const closed = advance(started(), rules.time.firstJob.deadlineSec + away, constantRng(TWO_CARDS));
      expect(closed.phase).toBe('settled');
      expect(closed.forcedHandover).toBe(true);
      expect(closed.lateFeePaid).toBe(cap);
    }
  });

  it('comes off the settlement, and out of the cash, when the house is handed over', () => {
    let state = heldPastTheDate(rules.time.firstJob.lateWindowSec);
    const fee = lateFee(state);
    expect(fee).toBeGreaterThan(0);

    const cashBefore = state.cash;
    const receivedBefore = state.received;
    for (const card of [...state.cards]) {
      state = act(state, card.uid, 'accept', constantRng(TWO_CARDS)).state;
    }
    expect(state.phase).toBe('settled');
    // Frozen at the moment of handover: it does not keep growing afterwards.
    expect(lateFee(state)).toBe(fee);
    expect(lateFee(advance(state, rules.offline.maxSec, constantRng(TWO_CARDS)))).toBe(fee);
    // Everything the handover released, less the fee, and nothing else.
    expect(state.cash - cashBefore).toBe(state.received - receivedBefore - fee);
    expect(profit(state)).toBe(state.received - state.buildSpent - state.fixSpent - state.defectSpent - fee);
  });

  it('names the card that held the handover up', () => {
    let state = heldPastTheDate(rules.time.firstJob.lateWindowSec);
    const cards = [...state.cards];
    for (const card of cards) {
      state = act(state, card.uid, 'accept', constantRng(TWO_CARDS)).state;
    }
    expect(state.lateCauseTemplateId).toBe(cards[cards.length - 1]?.templateId);
  });

  it('is nothing when the tray was cleared in time', () => {
    const state = advance(started(), rules.time.firstJob.stageSec * stageCount(), constantRng(NO_CARDS));
    expect(state.phase).toBe('settled');
    expect(lateFee(state)).toBe(0);
    expect(state.lateCauseTemplateId).toBe(null);
  });
});

// ---------------------------------------------------------------------------
// §3-1 how many cards the client raises
// ---------------------------------------------------------------------------

describe('how many objections the client raises', () => {
  /** The counts seen at one inspection, over a seeded run at a fixed trust. */
  function counts(trust: number, runs = 4000): number[] {
    const rng = createRng(4242);
    const tally: number[] = [];
    for (let i = 0; i < runs; i += 1) {
      const base: JobState = { ...started(), trust };
      const after = advance(base, stageSecOf(base), rng);
      const n = after.cards.length;
      tally[n] = (tally[n] ?? 0) + 1;
    }
    return Array.from({ length: 5 }, (_, n) => tally[n] ?? 0);
  }

  it('reads the band the client trust falls in', () => {
    const bands = rules.cards.countByTrust.map((band) => band.maxTrust);
    expect(bands).toEqual([39, 69, 100]);
    expect(rules.cards.countByTrust.map((band) => band.weights.length - 1)).toEqual([3, 2, 1]);
  });

  it('raises up to three when the client does not trust us', () => {
    const seen = counts(0);
    expect(seen[4]).toBe(0);
    expect(seen[3]).toBeGreaterThan(0);
    const weights = rules.cards.countByTrust[0]!.weights;
    const runs = seen.reduce((sum, n) => sum + n, 0);
    for (let n = 0; n < weights.length; n += 1) {
      expect(Math.abs((seen[n] ?? 0) / runs - weights[n]!), `${n} cards`).toBeLessThan(0.03);
    }
  });

  it('raises at most two in the middle of the scale', () => {
    const seen = counts(50);
    expect(seen[3]).toBe(0);
    expect(seen[2]).toBeGreaterThan(0);
  });

  it('raises at most one when the client trusts us', () => {
    const seen = counts(100);
    expect(seen[2]).toBe(0);
    expect(seen[1]).toBeGreaterThan(0);
  });

  it('reads the band at the edges, not past them', () => {
    expect(counts(39, 600)[3]).toBeGreaterThan(0);
    expect(counts(40, 600)[3]).toBe(0);
    expect(counts(69, 600)[2]).toBeGreaterThan(0);
    expect(counts(70, 600)[2]).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// §3-2 which objection the client reaches for
// ---------------------------------------------------------------------------

describe('which objection the client reaches for', () => {
  /**
   * The weights are a rule about one draw. The no-duplicates rule necessarily
   * bends them when one inspection raises two cards, because the kind that was
   * just drawn has one fewer wording left - so this measures at the top of the
   * trust scale, which raises at most one card an inspection.
   */
  function kindsDrawnAt(stage: number, runs = 20000): Record<string, number> {
    const rng = createRng(90210);
    const tally: Record<string, number> = { nitpick: 0, ambiguous: 0, valid: 0 };
    for (let i = 0; i < runs; i += 1) {
      const base: JobState = { ...started(), trust: rules.trust.max, stage };
      const after = advance(base, stageSecOf(base), rng);
      expect(after.cards.length).toBeLessThanOrEqual(1);
      for (const card of after.cards) tally[card.kind] = (tally[card.kind] ?? 0) + 1;
    }
    return tally;
  }

  it('is three times in ten the honest fault that stage could produce', () => {
    const tally = kindsDrawnAt(0);
    const total = Object.values(tally).reduce((sum, n) => sum + n, 0);
    expect(Math.abs(tally.valid! / total - rules.cards.kindWeights.valid)).toBeLessThan(0.02);
  });

  it('splits the other seven four to three, nitpick over grey area', () => {
    const tally = kindsDrawnAt(0);
    const ratio = tally.nitpick! / tally.ambiguous!;
    const wanted = rules.cards.kindWeights.nitpick / rules.cards.kindWeights.ambiguous;
    expect(Math.abs(ratio - wanted)).toBeLessThan(0.1);
    expect(wanted).toBeCloseTo(4 / 3, 10);
  });

  it('falls back to the other two at handover, which has no fault of its own', () => {
    const tally = kindsDrawnAt(stageCount() - 1);
    expect(tally.valid).toBe(0);
    const ratio = tally.nitpick! / tally.ambiguous!;
    expect(Math.abs(ratio - 4 / 3)).toBeLessThan(0.1);
  });

  it('still never raises the same wording twice at once', () => {
    const rng = createRng(31337);
    for (let i = 0; i < 400; i += 1) {
      const base: JobState = { ...started(), trust: 0 };
      const after = advance(base, stageSecOf(base) * stageCount(), rng);
      const ids = after.cards.map((card) => card.templateId);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });
});

// ---------------------------------------------------------------------------
// §3-3 the defect claim
// ---------------------------------------------------------------------------

describe('a defect claim for work never put right', () => {
  /** A job standing at handover with one valid objection in the tray. */
  function oneValidCardAtHandover(): { state: JobState; card: Card } {
    const held = advance(started(), rules.time.firstJob.stageSec * stageCount(), constantRng(TWO_CARDS));
    const template = cardTemplates.find((entry) => entry.kind === 'valid')!;
    const card: Card = {
      ...held.cards[0]!,
      templateId: template.id,
      kind: 'valid',
      fixCost: Math.round(CONTRACT * template.fixCostShare),
    };
    return { state: { ...held, cards: [card] }, card };
  }

  it('is raised against a valid objection that was accepted', () => {
    const { state, card } = oneValidCardAtHandover();
    // The roll that decides the claim, then the roll that times it.
    const after = act(state, card.uid, 'accept', scriptedRng([0, 0])).state;
    expect(after.phase).toBe('settled');
    expect(after.defectsRaised).toHaveLength(1);
    expect(after.defectsRaised[0]?.templateId).toBe(card.templateId);
    expect(after.defectsRaised[0]?.amount).toBe(card.fixCost * rules.defects.costMultiple);
  });

  it('is raised against a valid objection that was talked away', () => {
    const { state, card } = oneValidCardAtHandover();
    // The appeal carries, then the claim rolls, then it is timed.
    const result = act(state, card.uid, 'appeal', scriptedRng([0, 0, 0]));
    expect(result.appeal?.won).toBe(true);
    expect(result.state.defectsRaised).toHaveLength(1);
  });

  it('is never raised against an objection that was put right', () => {
    const { state, card } = oneValidCardAtHandover();
    const fixed = advance(act(state, card.uid, 'fix', constantRng(0)).state, rules.time.fixSec, constantRng(0));
    expect(fixed.phase).toBe('settled');
    expect(fixed.defectsRaised).toEqual([]);
  });

  it('is never raised against a nitpick, however it was answered', () => {
    const { state, card } = oneValidCardAtHandover();
    const nitpick: JobState = { ...state, cards: [{ ...card, kind: 'nitpick' }] };
    expect(act(nitpick, card.uid, 'accept', scriptedRng([0, 0])).state.defectsRaised).toEqual([]);
  });

  it('comes at the rate the data states, over a seeded run', () => {
    const rng = createRng(515151);
    let raised = 0;
    const tries = 4000;
    for (let i = 0; i < tries; i += 1) {
      const { state, card } = oneValidCardAtHandover();
      raised += act(state, card.uid, 'accept', rng).state.defectsRaised.length;
    }
    expect(Math.abs(raised / tries - rules.defects.chance)).toBeLessThan(0.025);
  });

  it('falls due during the next job, out of the cash, with no say in it', () => {
    const { state, card } = oneValidCardAtHandover();
    const done = act(state, card.uid, 'accept', scriptedRng([0, 0])).state;
    const amount = done.defectsRaised[0]!.amount;

    // The next job carries it in, and nothing is owed before work starts.
    const offered = nextJob(done);
    expect(offered.defectsDue).toHaveLength(1);
    expect(offered.defectsRaised).toEqual([]);
    expect(offered.cash).toBe(done.cash);

    const running = advance(startJob(offered), 1, constantRng(NO_CARDS));
    expect(running.defectsDue).toEqual([]);
    expect(running.defectSpent).toBe(amount);
    expect(defectCauses(running)).toEqual([{ templateId: card.templateId, amount }]);
    // Order 017 §1-1: a second of work has gone by and nothing has been paid
    // for it yet, so the claim is the only thing that has touched the cash.
    expect(running.cash).toBe(offered.cash - amount);
  });

  it('is timed somewhere inside one whole job', () => {
    expect(defectWindowSec()).toBe(rules.time.laterJobs.stageSec * stageCount());

    const { state, card } = oneValidCardAtHandover();
    // Timed at the far end of the window: it must not fall due on day one.
    const done = act(state, card.uid, 'accept', scriptedRng([0, 0.999])).state;
    const next = startJob(nextJob(done));
    const early = advance(next, 1, constantRng(NO_CARDS));
    expect(early.defectSpent).toBe(0);
    const late = advance(next, defectWindowSec(), constantRng(NO_CARDS));
    expect(late.defectSpent).toBe(Math.round(CONTRACT * templateById(card.templateId)!.fixCostShare) * rules.defects.costMultiple);
  });

  it('takes what cash there is and no more', () => {
    const { state, card } = oneValidCardAtHandover();
    const done = act(state, card.uid, 'accept', scriptedRng([0, 0])).state;
    const broke: JobState = { ...startJob(nextJob(done)), cash: 10 };
    const after = advance(broke, 1, constantRng(NO_CARDS));
    expect(after.cash).toBe(0);
    expect(after.defectSpent).toBe(10);
  });
});
