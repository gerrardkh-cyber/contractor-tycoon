// Order 014 §2: the twelve objections, and the figures they carry.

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

  it('keeps every cost inside the band the order set', () => {
    for (const card of cardTemplates) {
      expect(card.fixCostShare, card.id).toBeGreaterThanOrEqual(0.01);
      expect(card.fixCostShare, card.id).toBeLessThanOrEqual(0.03);
      expect(card.acceptCutShare, card.id).toBeGreaterThanOrEqual(0.01);
      expect(card.acceptCutShare, card.id).toBeLessThanOrEqual(0.02);
    }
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
  it('matches the order sheet', () => {
    expect(rules.job.startCash).toBe(100000);
    expect(rules.job.contract).toBe(100000);
    expect(rules.job.buildCostShare).toBe(0.75);
    expect(rules.job.stageSec).toBe(60);
    expect(rules.job.stages).toHaveLength(5);
    expect(rules.claim.claimShare).toBe(0.2);
    expect(rules.claim.retentionShare).toBe(0.1);
    expect(rules.cards.fixSec).toBe(15);
    expect(rules.cards.appealOdds).toEqual({ nitpick: 0.8, ambiguous: 0.5, valid: 0.1 });
    expect(rules.closeout.deadlineSec).toBe(300);
    expect(rules.trust.start).toBe(50);
    expect(rules.trust.appealFail).toBe(-5);
    expect(rules.trust.clearedInTime).toBe(5);
    expect(rules.offline.maxSec).toBe(8 * 60 * 60);
    expect(rules.fast.multiplier).toBe(10);
  });

  it('claims the whole contract across the five stages', () => {
    const claims = rules.claim.claimShare * rules.job.stages.length;
    expect(claims).toBeCloseTo(1, 10);
  });

  it('weights nought, one and two cards and nothing else', () => {
    expect(rules.cards.countWeights).toHaveLength(3);
    const total = rules.cards.countWeights.reduce((sum, weight) => sum + weight, 0);
    expect(total).toBeCloseTo(1, 10);
  });
});
