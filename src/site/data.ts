// Loads and freezes every number the named house job runs on.
//
// CLAUDE.md: no figure is written into the rules. Both files are read here,
// checked once on the way in, and handed out frozen, so a typo in the data is
// a loud failure at startup rather than a quiet wrong payment later.

import rulesJson from '../data/job-rules.json';
import cardsJson from '../data/review-cards.json';
import type { CardKind, CardTemplate, StageId } from './types';

/** One job's clock. Order 015 §3-5: the first job has its own, much faster. */
export interface JobClock {
  readonly stageSec: number;
  /** Seconds from the start of work to the date the house is due. */
  readonly deadlineSec: number;
  /** The stretch of lateness the fee is quoted over: a minute, or an hour. */
  readonly lateWindowSec: number;
  /** What one of those windows costs, as a share of the contract. */
  readonly lateSharePerWindow: number;
  /**
   * Order 017 §1-4: how long after a stage ends the people who built it have
   * to be paid. Two minutes on the first job, four hours on every one after -
   * long enough that the client's objections are the thing holding the money
   * up, and short enough that they cannot be ignored.
   */
  readonly paySec: number;
}

/** The chance of 0, 1, 2 ... cards at one inspection, at one level of trust. */
export interface CardCountBand {
  /** The top of this band. The first band at or above the trust wins. */
  readonly maxTrust: number;
  readonly weights: readonly number[];
}

/**
 * What the next named job is worth, at one level of trust. Orders 016 §3 and
 * 017 §2, which moved the middle band's top from 69 down to 59: a
 * client who thinks well of this contractor puts more work his way, and one
 * who does not haggles the price down.
 */
export interface ContractBand {
  /** The top of this band, read the same way as CardCountBand's. */
  readonly maxTrust: number;
  readonly multiplier: number;
}

export interface JobRules {
  readonly job: {
    readonly typeId: string;
    readonly startCash: number;
    readonly contract: number;
    readonly buildCostShare: number;
    readonly stages: readonly StageId[];
  };
  readonly claim: {
    readonly claimShare: number;
    readonly retentionShare: number;
  };
  readonly time: {
    readonly firstJob: JobClock;
    readonly laterJobs: JobClock;
    /** The most the late fee can ever come to, as a share of the contract. */
    readonly lateCapShare: number;
    readonly fixSec: number;
  };
  readonly cards: {
    readonly countByTrust: readonly CardCountBand[];
    /** How often the client reaches for each kind. Order 015 §3-2. */
    readonly kindWeights: Readonly<Record<CardKind, number>>;
    readonly appealOdds: Readonly<Record<CardKind, number>>;
  };
  /** Order 015 §3-3: the claim that follows a fault that was let go. */
  readonly defects: {
    readonly chance: number;
    readonly costMultiple: number;
  };
  readonly trust: {
    readonly start: number;
    readonly min: number;
    readonly max: number;
    readonly appealFail: number;
    readonly completedInTime: number;
    /** Order 016 §3: what trust is worth on the next contract. */
    readonly contractByTrust: readonly ContractBand[];
  };
  readonly offline: { readonly maxSec: number };
  readonly save: { readonly autosaveSec: number };
  /** Order 015 §3-5: what ?fast=1 means in terms of ?speed=N. */
  readonly fast: { readonly multiplier: number };
}

const STAGE_IDS: readonly StageId[] = ['foundation', 'framing', 'dryIn', 'exterior', 'complete'];
const KINDS: readonly CardKind[] = ['nitpick', 'ambiguous', 'valid'];

function fail(what: string): never {
  throw new Error(`src/data: ${what}`);
}

function checkClock(clock: JobClock, which: string): void {
  if (!(clock.stageSec > 0)) fail(`job-rules.json has no stage length for ${which}`);
  if (!(clock.deadlineSec > 0)) fail(`job-rules.json has no completion date for ${which}`);
  if (!(clock.lateWindowSec > 0)) fail(`job-rules.json has no late-fee period for ${which}`);
  if (!(clock.lateSharePerWindow > 0)) fail(`job-rules.json has no late-fee rate for ${which}`);
  if (!(clock.paySec > 0)) fail(`job-rules.json has no subcontractor payment date for ${which}`);
}

function checkRules(raw: typeof rulesJson): JobRules {
  const stages = raw.job.stages;
  if (stages.length !== STAGE_IDS.length) fail(`job-rules.json names ${stages.length} stages, not ${STAGE_IDS.length}`);
  for (const id of stages) {
    if (!STAGE_IDS.includes(id as StageId)) fail(`job-rules.json has an unknown stage ${id}`);
  }

  checkClock(raw.time.firstJob, 'the first job');
  checkClock(raw.time.laterJobs, 'later jobs');
  if (!(raw.time.lateCapShare > 0)) fail('job-rules.json has no cap on the late fee');
  if (!(raw.time.fixSec > 0)) fail('job-rules.json has no correction time');

  const bands = raw.cards.countByTrust;
  if (bands.length === 0) fail('job-rules.json has no card count bands');
  let lastTop = -1;
  for (const band of bands) {
    if (band.maxTrust <= lastTop) fail('job-rules.json has card count bands out of order');
    lastTop = band.maxTrust;
    if (band.weights.length === 0) fail(`job-rules.json has no card count weights up to ${band.maxTrust}`);
    if (band.weights.some((weight) => weight < 0)) {
      fail(`job-rules.json has a negative card count weight up to ${band.maxTrust}`);
    }
  }
  if (lastTop < raw.trust.max) fail('job-rules.json has no card count band for the top of the trust scale');

  for (const kind of KINDS) {
    const odds = raw.cards.appealOdds[kind];
    if (typeof odds !== 'number' || odds < 0 || odds > 1) fail(`job-rules.json has no usable appeal odds for ${kind}`);
    const weight = raw.cards.kindWeights[kind];
    if (typeof weight !== 'number' || weight < 0) fail(`job-rules.json has no usable draw weight for ${kind}`);
  }

  const contractBands = raw.trust.contractByTrust;
  if (contractBands.length === 0) fail('job-rules.json has no contract bands for the trust scale');
  let lastContractTop = -1;
  for (const band of contractBands) {
    if (band.maxTrust <= lastContractTop) fail('job-rules.json has contract bands out of order');
    lastContractTop = band.maxTrust;
    if (!(band.multiplier > 0)) fail(`job-rules.json has an unusable contract multiplier up to ${band.maxTrust}`);
  }
  if (lastContractTop < raw.trust.max) fail('job-rules.json has no contract band for the top of the trust scale');

  const { chance, costMultiple } = raw.defects;
  if (chance < 0 || chance > 1) fail('job-rules.json has unusable defect claim odds');
  if (!(costMultiple > 0)) fail('job-rules.json has no defect claim multiple');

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

/**
 * The cards of one kind that one stage could produce. Order 015 §2: the draw
 * picks a kind first and then a wording, so it asks for the deck by kind.
 */
export function templatesForStageOfKind(index: number, kind: CardKind): readonly CardTemplate[] {
  return templatesForStage(index).filter((card) => card.kind === kind);
}

export function templateById(id: string): CardTemplate | undefined {
  return cardTemplates.find((card) => card.id === id);
}

/** The clock this job runs on. Order 015 §3-5. */
export function clockFor(jobNo: number): JobClock {
  return jobNo <= 1 ? rules.time.firstJob : rules.time.laterJobs;
}

/**
 * What trust does to the price, as a multiple of the standard contract.
 * Order 016 §3: read low band first, exactly as the card count is.
 */
export function contractMultiplierFor(trust: number): number {
  const bands = rules.trust.contractByTrust;
  for (const band of bands) {
    if (trust <= band.maxTrust) return band.multiplier;
  }
  return bands[bands.length - 1]?.multiplier ?? 1;
}

/** What the next named job is worth to a client who trusts us this much. */
export function contractFor(trust: number): number {
  return Math.round(rules.job.contract * contractMultiplierFor(trust));
}

/**
 * How far off the standard price this is, which is the one line the offer
 * screen shows: nought in the middle band, and a tenth either side of it.
 */
export function contractAdjustShareFor(trust: number): number {
  return contractMultiplierFor(trust) - 1;
}
