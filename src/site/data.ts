// Loads and freezes every number the named house job runs on.
//
// CLAUDE.md: no figure is written into the rules. Both files are read here,
// checked once on the way in, and handed out frozen, so a typo in the data is
// a loud failure at startup rather than a quiet wrong payment later.

import rulesJson from '../data/job-rules.json';
import cardsJson from '../data/review-cards.json';
import type { CardKind, CardTemplate, StageId } from './types';

export interface JobRules {
  readonly job: {
    readonly typeId: string;
    readonly startCash: number;
    readonly contract: number;
    readonly buildCostShare: number;
    readonly stageSec: number;
    readonly stages: readonly StageId[];
  };
  readonly claim: {
    readonly claimShare: number;
    readonly retentionShare: number;
  };
  readonly cards: {
    /** The chance of 0, 1 or 2 cards at an inspection, in that order. */
    readonly countWeights: readonly number[];
    readonly fixSec: number;
    readonly appealOdds: Readonly<Record<CardKind, number>>;
  };
  readonly closeout: { readonly deadlineSec: number };
  readonly trust: {
    readonly start: number;
    readonly min: number;
    readonly max: number;
    readonly appealFail: number;
    readonly clearedInTime: number;
  };
  readonly offline: { readonly maxSec: number };
  readonly save: { readonly autosaveSec: number };
  /** Order 014 §3-7: what ?fast=1 multiplies the clock by. */
  readonly fast: { readonly multiplier: number };
}

const STAGE_IDS: readonly StageId[] = ['foundation', 'framing', 'dryIn', 'exterior', 'complete'];
const KINDS: readonly CardKind[] = ['nitpick', 'ambiguous', 'valid'];

function fail(what: string): never {
  throw new Error(`src/data: ${what}`);
}

function checkRules(raw: typeof rulesJson): JobRules {
  const stages = raw.job.stages;
  if (stages.length !== STAGE_IDS.length) fail(`job-rules.json names ${stages.length} stages, not ${STAGE_IDS.length}`);
  for (const id of stages) {
    if (!STAGE_IDS.includes(id as StageId)) fail(`job-rules.json has an unknown stage ${id}`);
  }
  if (raw.cards.countWeights.length === 0) fail('job-rules.json has no card count weights');
  if (raw.cards.countWeights.some((weight) => weight < 0)) fail('job-rules.json has a negative card count weight');
  for (const kind of KINDS) {
    const odds = raw.cards.appealOdds[kind];
    if (typeof odds !== 'number' || odds < 0 || odds > 1) fail(`job-rules.json has no usable appeal odds for ${kind}`);
  }
  return raw as JobRules;
}

function checkCards(raw: typeof cardsJson): readonly CardTemplate[] {
  const seen = new Set<string>();
  for (const card of raw.cards) {
    if (seen.has(card.id)) fail(`review-cards.json lists ${card.id} twice`);
    seen.add(card.id);
    if (!KINDS.includes(card.kind as CardKind)) fail(`${card.id} has an unknown kind ${card.kind}`);
    if (card.stage !== 'any' && !STAGE_IDS.includes(card.stage as StageId)) {
      fail(`${card.id} names an unknown stage ${card.stage}`);
    }
    if (card.fixCostShare <= 0 || card.acceptCutShare <= 0) fail(`${card.id} has a share at or below zero`);
    if (!card.text.en || !card.text.ko) fail(`${card.id} is missing one of its two languages`);
  }
  return raw.cards as readonly CardTemplate[];
}

export const rules: JobRules = Object.freeze(checkRules(rulesJson));
export const cardTemplates: readonly CardTemplate[] = Object.freeze(checkCards(cardsJson));

/** The stage ids, in work order. */
export const stageIds: readonly StageId[] = rules.job.stages;

export function stageIdAt(index: number): StageId {
  return stageIds[index] ?? stageIds[0] ?? 'foundation';
}

/** The cards that can be raised at one stage. Order 014 §2. */
export function templatesForStage(index: number): readonly CardTemplate[] {
  const id = stageIdAt(index);
  return cardTemplates.filter((card) => card.stage === 'any' || card.stage === id);
}

export function templateById(id: string): CardTemplate | undefined {
  return cardTemplates.find((card) => card.id === id);
}
