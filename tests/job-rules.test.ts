// Order 014 §4: the rules of the named house job, fixed in place.
//
// Every roll here is scripted or seeded, so a failure means the rule moved and
// never that the dice did.

import { describe, it, expect } from 'vitest';
import {
  act,
  advance,
  canAct,
  createCompany,
  createRng,
  heldTotal,
  nextJob,
  profit,
  retentionTotal,
  rules,
  showsFirstCardNote,
  spentTotal,
  stageCost,
  stageCount,
  startJob,
  waivedDefects,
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
    setState: (next: number) => {
      state = next;
    },
  };
}

const CONTRACT = rules.job.contract;
const STAGE_SEC = rules.job.stageSec;
const COST = stageCost(CONTRACT);
const CLAIM = Math.round(CONTRACT * rules.claim.claimShare);
const RETENTION = Math.round(CLAIM * rules.claim.retentionShare);
const PROGRESS = CLAIM - RETENTION;

/** No cards: the weights are read low to high, so zero is the first bucket. */
const NO_CARDS = 0;
/** Past every bucket but the last: two cards, and every appeal lost. */
const TWO_CARDS = 0.999;

function started(): JobState {
  return startJob(createCompany());
}

describe('the job as it is handed over', () => {
  it('starts with one named job, cash in hand and nothing building', () => {
    const state = createCompany();
    expect(state.phase).toBe('offered');
    expect(state.cash).toBe(rules.job.startCash);
    expect(state.contract).toBe(CONTRACT);
    expect(state.trust).toBe(rules.trust.start);
    expect(state.cards).toEqual([]);
  });

  it('spends a fifth of the construction cost the moment work starts', () => {
    const state = startJob(createCompany());
    expect(state.phase).toBe('building');
    expect(COST).toBe(Math.round((CONTRACT * rules.job.buildCostShare) / stageCount()));
    expect(state.cash).toBe(rules.job.startCash - COST);
    expect(state.buildSpent).toBe(COST);
  });

  it('does not run before the button is pressed', () => {
    const offered = createCompany();
    expect(advance(offered, 600, constantRng(0.5))).toEqual(offered);
  });
});

describe('a stage that ends clean', () => {
  it('pays the claim straight away, less the retention', () => {
    const state = advance(started(), STAGE_SEC, constantRng(NO_CARDS));
    expect(state.cards).toEqual([]);
    expect(state.claims).toHaveLength(1);
    expect(state.claims[0]?.paid).toBe(true);
    expect(state.received).toBe(PROGRESS);
    expect(heldTotal(state)).toBe(0);
    // The payment landed and the next stage was paid for out of it.
    expect(state.cash).toBe(rules.job.startCash - COST * 2 + PROGRESS);
  });

  it('holds back a tenth of every claim until the end', () => {
    const state = advance(started(), STAGE_SEC * stageCount(), constantRng(NO_CARDS));
    expect(state.phase).toBe('settled');
    expect(retentionTotal(state)).toBe(RETENTION * stageCount());
    // Cleared inside the deadline, so the retention came too: the whole contract.
    expect(state.received).toBe(CONTRACT);
    expect(state.lost).toBe(0);
    expect(profit(state)).toBe(CONTRACT - spentTotal(state));
  });
});

describe('a stage that ends with a card in the tray', () => {
  it('holds the whole of that stage payment and builds on regardless', () => {
    const state = advance(started(), STAGE_SEC + 1, constantRng(TWO_CARDS));
    expect(state.cards.length).toBe(2);
    expect(state.received).toBe(0);
    expect(heldTotal(state)).toBe(PROGRESS);
    // The work did not wait for the money.
    expect(state.phase).toBe('building');
    expect(state.stage).toBe(1);
    expect(state.buildSpent).toBe(COST * 2);
  });

  it('pays the moment the last card on that stage goes', () => {
    let state = advance(started(), STAGE_SEC, constantRng(TWO_CARDS));
    const cards = [...state.cards];
    expect(cards).toHaveLength(2);

    state = act(state, cards[0]!.uid, 'accept', constantRng(0.5)).state;
    expect(state.received).toBe(0);

    const cut = cards[0]!.acceptCut + cards[1]!.acceptCut;
    state = act(state, cards[1]!.uid, 'accept', constantRng(0.5)).state;
    expect(state.received).toBe(PROGRESS - cut);
    expect(state.cut).toBe(cut);
  });

  it('never raises the same objection twice at once', () => {
    const state = advance(started(), STAGE_SEC * 3, constantRng(TWO_CARDS));
    const ids = state.cards.map((card) => card.templateId);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('putting an objection right', () => {
  it('costs cash now and clears fifteen seconds later', () => {
    let state = advance(started(), STAGE_SEC, constantRng(TWO_CARDS));
    const card = state.cards[0]!;
    const before = state.cash;

    state = act(state, card.uid, 'fix', constantRng(0.5)).state;
    expect(state.cash).toBe(before - card.fixCost);
    expect(state.fixSpent).toBe(card.fixCost);
    expect(state.cards[0]?.fixingLeftSec).toBe(rules.cards.fixSec);
    // Locked while the crew is on it.
    expect(canAct(state, state.cards[0]!, 'accept')).toBe(false);

    state = advance(state, rules.cards.fixSec, constantRng(TWO_CARDS));
    expect(state.cards.some((entry) => entry.uid === card.uid)).toBe(false);
    expect(state.settled.find((entry) => entry.templateId === card.templateId)?.action).toBe('fix');
  });

  it('is offered only while there is cash to pay for it', () => {
    let state = advance(started(), STAGE_SEC, constantRng(TWO_CARDS));
    const card = state.cards[0]!;
    const broke: JobState = { ...state, cash: card.fixCost - 1 };
    expect(canAct(broke, card, 'fix')).toBe(false);
    expect(canAct(broke, card, 'accept')).toBe(true);

    // And the rule holds, not just the button: a refused action changes nothing.
    state = act(broke, card.uid, 'fix', constantRng(0.5)).state;
    expect(state).toEqual(broke);
  });
});

describe('appealing an objection', () => {
  const odds = rules.cards.appealOdds;

  it('is decided on the spot, by what the objection is really worth', () => {
    // One roll just under the nitpick odds: it carries there and nowhere else.
    for (const [kind, chance] of Object.entries(odds)) {
      const roll = chance - 0.01;
      let state = advance(started(), STAGE_SEC, constantRng(TWO_CARDS));
      const card: Card = { ...state.cards[0]!, kind: kind as Card['kind'] };
      state = { ...state, cards: [card] };
      const result = act(state, card.uid, 'appeal', constantRng(roll));
      expect(result.appeal).toEqual({ uid: card.uid, won: true });
      expect(result.state.cards).toHaveLength(0);
    }
  });

  it('costs five of the client trust when it fails, and cannot be tried twice', () => {
    let state = advance(started(), STAGE_SEC, constantRng(TWO_CARDS));
    const card = state.cards[0]!;
    const trust = state.trust;

    const result = act(state, card.uid, 'appeal', constantRng(0.999));
    state = result.state;
    expect(result.appeal).toEqual({ uid: card.uid, won: false });
    expect(state.trust).toBe(trust + rules.trust.appealFail);
    expect(state.cards[0]?.appealFailed).toBe(true);
    expect(canAct(state, state.cards[0]!, 'appeal')).toBe(false);

    const again = act(state, card.uid, 'appeal', constantRng(0));
    expect(again.state).toEqual(state);
    expect(again.appeal).toBe(null);
  });

  it('carries at the rate the data states, over a seeded run', () => {
    const rng = createRng(20261205);
    for (const [kind, chance] of Object.entries(odds)) {
      let won = 0;
      const tries = 4000;
      for (let i = 0; i < tries; i += 1) {
        let state = advance(started(), STAGE_SEC, constantRng(TWO_CARDS));
        const card: Card = { ...state.cards[0]!, kind: kind as Card['kind'] };
        state = { ...state, cards: [card] };
        if (act(state, card.uid, 'appeal', rng).appeal?.won) won += 1;
      }
      expect(Math.abs(won / tries - chance), `${kind} carried ${won}/${tries}`).toBeLessThan(0.025);
    }
  });

  it('leaves a record when a valid objection is talked away', () => {
    let state = advance(started(), STAGE_SEC, constantRng(TWO_CARDS));
    const card: Card = { ...state.cards[0]!, kind: 'valid' };
    state = { ...state, cards: [card] };
    state = act(state, card.uid, 'accept', constantRng(0.5)).state;
    expect(waivedDefects(state).map((entry) => entry.action)).toEqual(['accept']);
  });
});

describe('the deadline on the tray', () => {
  function toHandover(): JobState {
    return advance(started(), STAGE_SEC * stageCount(), constantRng(TWO_CARDS));
  }

  it('starts at handover, with the building finished', () => {
    const state = toHandover();
    expect(state.phase).toBe('closeout');
    expect(state.deadlineLeftSec).toBe(rules.closeout.deadlineSec);
    expect(state.claims).toHaveLength(stageCount());
    expect(state.buildSpent).toBe(COST * stageCount());
  });

  it('turns everything still held into money that never arrives', () => {
    const held = heldTotal(toHandover());
    const state = advance(toHandover(), rules.closeout.deadlineSec, constantRng(TWO_CARDS));
    expect(state.phase).toBe('settled');
    expect(state.lost).toBe(held + RETENTION * stageCount());
    expect(state.received).toBe(0);
    expect(state.received + state.cut + state.lost).toBe(CONTRACT);
  });

  it('releases the retention when the tray is cleared in time', () => {
    let state = toHandover();
    const trust = state.trust;
    // Accept the lot: every card goes, so every claim is paid.
    for (const card of [...state.cards]) {
      state = act(state, card.uid, 'accept', constantRng(0.5)).state;
    }
    expect(state.phase).toBe('settled');
    expect(state.lost).toBe(0);
    expect(state.received).toBe(CONTRACT - state.cut);
    expect(state.trust).toBe(trust + rules.trust.clearedInTime);
  });

  it('adds up to the contract however the cards were answered', () => {
    const rng = createRng(77);
    let state = startJob(createCompany());
    for (let i = 0; i < 400 && state.phase !== 'settled'; i += 1) {
      state = advance(state, 5, rng);
      const card = state.cards.find((entry) => entry.fixingLeftSec === null);
      if (card) {
        const choice = i % 3 === 0 ? 'fix' : i % 3 === 1 ? 'appeal' : 'accept';
        if (canAct(state, card, choice)) state = act(state, card.uid, choice, rng).state;
      }
    }
    expect(state.phase).toBe('settled');
    expect(state.received + state.cut + state.lost).toBe(CONTRACT);
    expect(state.cash).toBe(rules.job.startCash + profit(state));
  });

  it('never signs away more than the stage payment still holds', () => {
    const rng = constantRng(TWO_CARDS);
    const state = advance(started(), STAGE_SEC, rng);
    const card = state.cards[0];
    expect(card).toBeDefined();
    if (!card) return;

    // Nothing in the given data can reach this - a cut is at most 2% of the
    // contract and the payment is 18% of it. Forged here all the same, because
    // the numbers live in data: a payment too small to carry the cut.
    const room = Math.floor(card.acceptCut / 2);
    const forged: JobState = {
      ...state,
      cards: [card],
      claims: state.claims.map((claim) =>
        claim.stage === card.stage ? { ...claim, progress: room } : claim,
      ),
    };

    const after = act(forged, card.uid, 'accept', rng).state;
    expect(after.cut).toBe(room);
    expect(after.received).toBe(state.received);
    expect(after.cards).toHaveLength(0);
  });
});

describe('time spent away', () => {
  it('keeps building and piles the cards up', () => {
    const state = advance(started(), STAGE_SEC * stageCount(), constantRng(TWO_CARDS));
    expect(state.claims).toHaveLength(stageCount());
    expect(state.cards.length).toBeGreaterThanOrEqual(stageCount());
    expect(state.received).toBe(0);
    expect(heldTotal(state)).toBe(PROGRESS * stageCount());
  });

  it('lands in the same place whether it is watched or not', () => {
    const inOneGo = advance(started(), 400, createRng(5));
    let bySecond = started();
    const rng = createRng(5);
    for (let i = 0; i < 400; i += 1) bySecond = advance(bySecond, 1, rng);
    expect(bySecond).toEqual(inOneGo);
  });

  it('loses the held money when eight hours pass over a finished house', () => {
    const state = advance(started(), rules.offline.maxSec, constantRng(TWO_CARDS));
    expect(state.phase).toBe('settled');
    expect(state.lost).toBe(CONTRACT);
    expect(state.cash).toBe(rules.job.startCash - COST * stageCount());
  });
});

describe('the money floor', () => {
  it('never lets cash go below zero, even with nothing coming in', () => {
    let state: JobState = { ...startJob(createCompany()), cash: COST };
    for (let i = 0; i < 400; i += 1) state = advance(state, 5, constantRng(TWO_CARDS));
    expect(state.cash).toBeGreaterThanOrEqual(0);
    expect(state.buildSpent).toBeLessThanOrEqual(COST * stageCount());
  });
});

describe('the one line of teaching', () => {
  it('is said while the first cards ever are in the tray, and never again', () => {
    expect(showsFirstCardNote(createCompany())).toBe(false);

    let state = advance(started(), STAGE_SEC, constantRng(TWO_CARDS));
    expect(showsFirstCardNote(state)).toBe(true);

    // One card answered and the player has the idea: it goes.
    state = act(state, state.cards[0]!.uid, 'accept', constantRng(0.5)).state;
    expect(showsFirstCardNote(state)).toBe(false);
  });

  it('does not come back on the second job', () => {
    const done = advance(started(), STAGE_SEC * stageCount(), constantRng(NO_CARDS));
    const second = advance(startJob(nextJob(done)), STAGE_SEC, constantRng(TWO_CARDS));
    expect(second.cards.length).toBe(2);
    expect(showsFirstCardNote(second)).toBe(false);
  });
});

describe('the next job', () => {
  it('is the same house again, with the cash and the trust carried over', () => {
    const done = advance(started(), STAGE_SEC * stageCount(), constantRng(NO_CARDS));
    const next = nextJob(done);
    expect(next.jobNo).toBe(2);
    expect(next.phase).toBe('offered');
    expect(next.cash).toBe(done.cash);
    expect(next.trust).toBe(done.trust);
    expect(next.claims).toEqual([]);
    expect(next.received).toBe(0);
  });
});
