// Order 014 §2 and order 015 §3-6: the twelve objections, and the figures they
// carry after the balance pass.

import { describe, it, expect } from 'vitest';
import { cardTemplates, rules, stageIds, templatesForStage } from '../src/site';
import type { CardKind, StageId } from '../src/site';

describe('the objection deck', () => {
  it('holds the twelve cards the order names', () => {
    expect(cardTemplates).toHaveLength(12);
    expect(new Set(cardTemplates.map((card) => card.id)).size).toBe(12);
  });

  it('is five nitpicks, three grey areas and four honest faults', () => {
    const count = (kind: CardKind): number => cardTemplates.filter((card) => card.kind === kind).length;
    expect([count('nitpick'), count('ambiguous'), count('valid')]).toEqual([5, 3, 4]);
  });

  it('pins each honest fault to the stage that could produce it', () => {
    const valid = cardTemplates.filter((card) => card.kind === 'valid').map((card) => card.stage);
    expect(valid).toEqual(['foundation', 'framing', 'dryIn', 'exterior'] as StageId[]);
    // Handover has no fault of its own, so only the eight any-stage cards.
    expect(templatesForStage(stageIds.length - 1)).toHaveLength(8);
    expect(templatesForStage(0)).toHaveLength(9);
  });

  it('keeps every cost inside the band the balance pass settled on', () => {
    for (const card of cardTemplates) {
      expect(card.fixCostShare, card.id).toBeGreaterThanOrEqual(0.01);
      expect(card.fixCostShare, card.id).toBeLessThanOrEqual(0.022);
      expect(card.acceptCutShare, card.id).toBeGreaterThanOrEqual(0.016);
      expect(card.acceptCutShare, card.id).toBeLessThanOrEqual(0.024);
    }
  });

  /**
   * Order 015 §3-6 asks for a profit gap between putting things right and
   * signing them away. Accepting is dearer on average, but not on every card:
   * "the cheaper of the two" has to be a question the player actually asks.
   */
  it('makes accepting dearer on average and cheaper on a few', () => {
    const cheaperToAccept = cardTemplates.filter((card) => card.acceptCutShare < card.fixCostShare);
    expect(cheaperToAccept.length).toBeGreaterThan(0);
    expect(cheaperToAccept.length).toBeLessThan(cardTemplates.length / 2);

    const mean = (pick: (card: typeof cardTemplates[number]) => number): number =>
      cardTemplates.reduce((sum, card) => sum + pick(card), 0) / cardTemplates.length;
    expect(mean((card) => card.acceptCutShare)).toBeGreaterThan(mean((card) => card.fixCostShare));
  });

  /**
   * Order 014 §3-3 keeps the kind off the screen so the player has to read the
   * wording. A price that mapped onto the kind would hand it straight back.
   */
  it('gives no kind away through its price', () => {
    const byKind = new Map<CardKind, Set<number>>();
    for (const card of cardTemplates) {
      const seen = byKind.get(card.kind) ?? new Set<number>();
      seen.add(card.fixCostShare);
      byKind.set(card.kind, seen);
    }
    for (const [kind, costs] of byKind) {
      for (const [other, theirs] of byKind) {
        if (kind === other) continue;
        const shared = [...costs].some((cost) => theirs.has(cost));
        expect(shared, `${kind} and ${other} share no fix cost`).toBe(true);
      }
    }
  });

  it('is written out in both languages', () => {
    const hangul = /[가-힣]/;
    for (const card of cardTemplates) {
      expect(card.text.en.length, card.id).toBeGreaterThan(10);
      expect(hangul.test(card.text.ko), card.id).toBe(true);
      expect(hangul.test(card.text.en), card.id).toBe(false);
      expect(card.text.en).not.toBe(card.text.ko);
    }
  });
});

describe('the figures the job runs on', () => {
  /**
   * Order 015 §3-6 fixed these and said so: the contract, the stage count, the
   * claim shares, and every figure under `time`, including the late-fee rate
   * and its cap. The balance pass was not allowed to move any of them.
   *
   * paySec is under `time` too and is named here for the same reason, but it
   * was not moved by a balance pass: order 017 §1-4 states both figures
   * outright - two minutes on the first job, four hours on the rest.
   */
  it('has the figures order 015 §3-6 forbade moving', () => {
    expect(rules.job.startCash).toBe(100000);
    expect(rules.job.contract).toBe(100000);
    expect(rules.job.stages).toHaveLength(5);
    expect(rules.claim.claimShare).toBe(0.2);
    expect(rules.claim.retentionShare).toBe(0.1);

    expect(rules.time.fixSec).toBe(15);
    expect(rules.time.firstJob).toEqual({
      stageSec: 60,
      deadlineSec: 10 * 60,
      lateWindowSec: 60,
      lateSharePerWindow: 0.02,
      paySec: 2 * 60,
    });
    expect(rules.time.laterJobs).toEqual({
      stageSec: 12 * 60,
      deadlineSec: 9 * 60 * 60,
      lateWindowSec: 60 * 60,
      lateSharePerWindow: 0.1,
      paySec: 4 * 60 * 60,
    });
    expect(rules.time.lateCapShare).toBe(0.1);
    expect(rules.offline.maxSec).toBe(24 * 60 * 60);

    expect(rules.cards.appealOdds).toEqual({ nitpick: 0.8, ambiguous: 0.5, valid: 0.1 });
    expect(rules.cards.kindWeights).toEqual({ valid: 0.3, nitpick: 0.4, ambiguous: 0.3 });
    expect(rules.trust.start).toBe(50);
    expect(rules.fast.multiplier).toBe(10);
  });

  /** Order 015 §3-2: three in ten honest faults, and the rest four to three. */
  it('splits the draw the way order 015 §3-2 states', () => {
    const { valid, nitpick, ambiguous } = rules.cards.kindWeights;
    expect(valid + nitpick + ambiguous).toBeCloseTo(1, 10);
    expect(nitpick + ambiguous).toBeCloseTo(0.7, 10);
    expect(nitpick / ambiguous).toBeCloseTo(4 / 3, 10);
  });

  /** These four were the balance pass's dials. Order 015 §3-6. */
  it('records where the balance pass left its dials', () => {
    expect(rules.job.buildCostShare).toBe(0.79);
    expect(rules.defects.chance).toBe(0.5);
    expect(rules.defects.costMultiple).toBe(3);
    expect(rules.trust.appealFail).toBe(-2);
    expect(rules.trust.completedInTime).toBe(2);
  });

  it('claims the whole contract across the five stages', () => {
    const claims = rules.claim.claimShare * rules.job.stages.length;
    expect(claims).toBeCloseTo(1, 10);
  });

  /** Order 015 §3-1: 0~3 cards, then 0~2, then 0~1, as the client warms up. */
  it('bands the card count by client trust the way order 015 §3-1 states', () => {
    const bands = rules.cards.countByTrust;
    expect(bands.map((band) => band.maxTrust)).toEqual([39, 69, 100]);
    expect(bands.map((band) => band.weights.length - 1)).toEqual([3, 2, 1]);
    for (const band of bands) {
      const total = band.weights.reduce((sum, weight) => sum + weight, 0);
      expect(total, `up to ${band.maxTrust}`).toBeCloseTo(1, 10);
    }

    // And the more a client trusts us, the less it finds.
    const mean = (weights: readonly number[]): number =>
      weights.reduce((sum, weight, count) => sum + weight * count, 0);
    const means = bands.map((band) => mean(band.weights));
    expect(means[0]).toBeGreaterThan(means[1]!);
    expect(means[1]).toBeGreaterThan(means[2]!);
  });
});
