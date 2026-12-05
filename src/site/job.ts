// One named house job, from the client's call to the final account.
//
// Order 014 §4: a pure module. It takes a state and a number of seconds and
// gives back a new state; it knows nothing about the screen, reads no clock of
// its own and holds no figure that is not in src/data.
//
// The one line the whole job is built around: building is easy, getting paid
// is the game. The stages run on their own and never stop. What stops is the
// money, and only the approvals tray lets it go again.

import { rules, stageIdAt, templatesForStage } from './data';
import type { Rng } from './rng';
import type {
  ActionResult,
  Card,
  CardAction,
  CardTemplate,
  Claim,
  JobState,
  SettledCard,
  StageId,
} from './types';

type Loose<T> = { -readonly [K in keyof T]: T[K] };

/** A state being worked on. Everything that leaves this module is readonly. */
interface Draft extends Omit<Loose<JobState>, 'cards' | 'claims' | 'settled'> {
  cards: Loose<Card>[];
  claims: Loose<Claim>[];
  settled: Loose<SettledCard>[];
}

/**
 * A ceiling on how many event boundaries one advance() may cross. Eight hours
 * away crosses a couple of dozen; anything near this number would mean an
 * event that does not consume itself, and stopping beats spinning.
 */
const MAX_STEPS = 256;

function draft(state: JobState): Draft {
  return {
    ...state,
    cards: state.cards.map((card) => ({ ...card })),
    claims: state.claims.map((claim) => ({ ...claim })),
    settled: state.settled.map((entry) => ({ ...entry })),
  };
}

export function stageCount(): number {
  return rules.job.stages.length;
}

/** How much of each claim is held back to the end. Order 014 §1-4. */
export function retentionShare(): number {
  return rules.claim.retentionShare;
}

/** What one stage of building costs: a fifth of three quarters of the contract. */
export function stageCost(contract: number): number {
  return Math.round((contract * rules.job.buildCostShare) / stageCount());
}

function clampTrust(value: number): number {
  return Math.max(rules.trust.min, Math.min(rules.trust.max, value));
}

// ---------------------------------------------------------------------------
// Starting
// ---------------------------------------------------------------------------

/** A new company, with its first job already named to it. Order 014 §1-1. */
export function createCompany(): JobState {
  return offerJob(1, rules.job.startCash, rules.trust.start);
}

function offerJob(jobNo: number, cash: number, trust: number): JobState {
  return {
    jobNo,
    phase: 'offered',
    cash,
    trust,
    contract: rules.job.contract,
    stage: 0,
    stageElapsedSec: 0,
    deadlineLeftSec: rules.closeout.deadlineSec,
    cards: [],
    claims: [],
    settled: [],
    buildSpent: 0,
    fixSpent: 0,
    received: 0,
    cut: 0,
    lost: 0,
    nextCardUid: 1,
  };
}

/** The button under the offer. Order 014 §1-1: one job, one button, no bidding. */
export function startJob(state: JobState): JobState {
  if (state.phase !== 'offered') return state;
  const next = draft(state);
  next.phase = 'building';
  next.stage = 0;
  next.stageElapsedSec = 0;
  spendStageCost(next);
  return next;
}

/** The button under the final account: the same client, the same house again. */
export function nextJob(state: JobState): JobState {
  if (state.phase !== 'settled') return state;
  return offerJob(state.jobNo + 1, state.cash, state.trust);
}

/**
 * Order 014 §1-2: cash never goes below zero. A stage is not a button, so
 * there is nothing to disable - it takes what is there and the work carries
 * on, which is the same answer the rest of the order gives: the building
 * never stops, only the money does.
 */
function spendStageCost(next: Draft): void {
  const due = stageCost(next.contract);
  const paid = Math.min(due, next.cash);
  next.cash -= paid;
  next.buildSpent += paid;
}

// ---------------------------------------------------------------------------
// The clock
// ---------------------------------------------------------------------------

/**
 * Runs the job forward by `dtSec`, which may be a frame or eight hours away.
 *
 * Time is taken in steps that end on the next thing that happens - a stage
 * finishing, a correction coming good, the deadline running out - so a long
 * gap plays out in the same order as it would have been watched.
 */
export function advance(state: JobState, dtSec: number, rng: Rng): JobState {
  if (!(dtSec > 0)) return state;
  if (state.phase !== 'building' && state.phase !== 'closeout') return state;

  const next = draft(state);
  let left = dtSec;
  let steps = 0;

  while (left > 0 && (next.phase === 'building' || next.phase === 'closeout')) {
    steps += 1;
    if (steps > MAX_STEPS) break;
    const step = Math.min(left, nextBoundary(next));
    left -= step;
    tick(next, step, rng);
  }
  return next;
}

/** Seconds until the next thing that happens. Always finite while time runs. */
function nextBoundary(next: Draft): number {
  let soonest = next.phase === 'building'
    ? rules.job.stageSec - next.stageElapsedSec
    : next.deadlineLeftSec;

  for (const card of next.cards) {
    if (card.fixingLeftSec !== null && card.fixingLeftSec < soonest) soonest = card.fixingLeftSec;
  }
  // Floats land a hair short of a boundary often enough to matter over eight
  // hours; a step that small would spend the loop's budget doing nothing.
  return Math.max(soonest, 1e-6);
}

function tick(next: Draft, step: number, rng: Rng): void {
  // Corrections first: a card that comes good on the same second the deadline
  // falls is one the player paid for and waited out, so it counts.
  const finished: number[] = [];
  for (const card of next.cards) {
    if (card.fixingLeftSec === null) continue;
    card.fixingLeftSec = Math.max(0, card.fixingLeftSec - step);
    if (card.fixingLeftSec <= 0) finished.push(card.uid);
  }
  for (const uid of finished) resolve(next, uid, 'fix');

  if (next.phase === 'building') {
    next.stageElapsedSec += step;
    if (next.stageElapsedSec >= rules.job.stageSec) endStage(next, rng);
  } else if (next.phase === 'closeout') {
    next.deadlineLeftSec = Math.max(0, next.deadlineLeftSec - step);
  }

  bankWhatIsClear(next);
  if (next.phase === 'closeout' && next.deadlineLeftSec <= 0 && next.cards.length > 0) forfeit(next);
  closeIfClear(next);
}

/**
 * A stage ends: the claim goes in, the client looks over the work, and
 * whatever it finds lands in the tray. Order 014 §1-4.
 */
function endStage(next: Draft, rng: Rng): void {
  const stage = next.stage;
  const amount = Math.round(next.contract * rules.claim.claimShare);
  const retention = Math.round(amount * rules.claim.retentionShare);
  next.claims.push({
    stage,
    amount,
    retention,
    progress: amount - retention,
    cut: 0,
    paid: false,
    lost: false,
  });

  for (const card of drawCards(next, stage, rng)) next.cards.push(card);

  const wasLast = stage >= stageCount() - 1;
  if (wasLast) {
    // Handover. The tray now has its own clock. Order 014 §1-6.
    next.phase = 'closeout';
    next.stageElapsedSec = rules.job.stageSec;
    next.deadlineLeftSec = rules.closeout.deadlineSec;
  } else {
    next.stage = stage + 1;
    next.stageElapsedSec = 0;
    spendStageCost(next);
  }
}

/** Zero, one or two objections, weighted by the data. Order 014 §1-4. */
function drawCards(next: Draft, stage: number, rng: Rng): Loose<Card>[] {
  const wanted = pickCount(rng);
  if (wanted === 0) return [];

  // Nothing already in the tray is raised twice: two identical cards side by
  // side read as a bug, whatever the client would really do.
  const open = new Set(next.cards.map((card) => card.templateId));
  const pool: CardTemplate[] = templatesForStage(stage).filter((card) => !open.has(card.id));

  const drawn: Loose<Card>[] = [];
  for (let i = 0; i < wanted && pool.length > 0; i += 1) {
    const taken = pool.splice(Math.floor(rng.next() * pool.length), 1)[0];
    if (!taken) break;
    drawn.push({
      uid: next.nextCardUid,
      templateId: taken.id,
      kind: taken.kind,
      stage,
      fixCost: Math.round(next.contract * taken.fixCostShare),
      acceptCut: Math.round(next.contract * taken.acceptCutShare),
      fixingLeftSec: null,
      appealFailed: false,
    });
    next.nextCardUid += 1;
  }
  return drawn;
}

function pickCount(rng: Rng): number {
  const weights = rules.cards.countWeights;
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  let roll = rng.next() * total;
  for (let count = 0; count < weights.length; count += 1) {
    roll -= weights[count] ?? 0;
    if (roll < 0) return count;
  }
  return weights.length - 1;
}

// ---------------------------------------------------------------------------
// Money
// ---------------------------------------------------------------------------

/**
 * Pays every claim that has nothing open against it. One card left standing
 * holds the whole of that stage's payment. Order 014 §1-4.
 */
function bankWhatIsClear(next: Draft): void {
  for (const claim of next.claims) {
    if (claim.paid || claim.lost) continue;
    if (next.cards.some((card) => card.stage === claim.stage)) continue;
    const due = Math.max(0, claim.progress - claim.cut);
    claim.paid = true;
    next.cash += due;
    next.received += due;
  }
}

/** The tray is empty at handover: the retention is released. Order 014 §1-6. */
function closeIfClear(next: Draft): void {
  if (next.phase !== 'closeout' || next.cards.length > 0) return;
  const retention = next.claims.reduce((sum, claim) => sum + claim.retention, 0);
  next.cash += retention;
  next.received += retention;
  next.trust = clampTrust(next.trust + rules.trust.clearedInTime);
  next.phase = 'settled';
}

/** The deadline ran out. Everything still held is money that never arrives. */
function forfeit(next: Draft): void {
  for (const claim of next.claims) {
    if (claim.paid || claim.lost) continue;
    claim.lost = true;
    next.lost += Math.max(0, claim.progress - claim.cut);
  }
  next.lost += next.claims.reduce((sum, claim) => sum + claim.retention, 0);
  next.deadlineLeftSec = 0;
  next.phase = 'settled';
}

function resolve(next: Draft, uid: number, action: CardAction): void {
  const index = next.cards.findIndex((card) => card.uid === uid);
  if (index < 0) return;
  const card = next.cards[index];
  if (!card) return;
  next.cards.splice(index, 1);
  next.settled.push({
    templateId: card.templateId,
    kind: card.kind,
    stage: card.stage,
    action,
    // Order 014 §7: a valid objection talked away or paid off is a defect
    // still standing. It costs nothing yet; the record is for the next order.
    waived: card.kind === 'valid' && action !== 'fix',
  });
}

// ---------------------------------------------------------------------------
// Answering a card
// ---------------------------------------------------------------------------

export function canAct(state: JobState, card: Card, action: CardAction): boolean {
  if (state.phase !== 'building' && state.phase !== 'closeout') return false;
  // A card under correction is out of the player's hands until it comes back.
  if (card.fixingLeftSec !== null) return false;
  if (action === 'fix') return state.cash >= card.fixCost;
  if (action === 'appeal') return !card.appealFailed;
  return true;
}

/**
 * Answers one card. Order 014 §1-5.
 *
 *   fix    - money now, and the card goes fifteen seconds later.
 *   appeal - decided on the spot, by what the objection is really worth.
 *   accept - gone at once, taken off this stage's payment.
 */
export function act(state: JobState, uid: number, action: CardAction, rng: Rng): ActionResult {
  const existing = state.cards.find((card) => card.uid === uid);
  if (!existing || !canAct(state, existing, action)) return { state, appeal: null };

  const next = draft(state);
  const card = next.cards.find((entry) => entry.uid === uid);
  if (!card) return { state, appeal: null };

  if (action === 'fix') {
    next.cash -= card.fixCost;
    next.fixSpent += card.fixCost;
    card.fixingLeftSec = rules.cards.fixSec;
    return { state: next, appeal: null };
  }

  if (action === 'accept') {
    const claim = next.claims.find((entry) => entry.stage === card.stage);
    // Never take more off a stage than the stage still holds. "Signed away"
    // has to be money that was really taken, or the ledger stops adding up to
    // the contract. The given numbers never reach this - at most 2% off an 18%
    // payment - but the numbers live in data and data moves.
    const taken = claim ? Math.min(card.acceptCut, Math.max(0, claim.progress - claim.cut)) : 0;
    if (claim) claim.cut += taken;
    next.cut += taken;
    resolve(next, uid, 'accept');
    bankWhatIsClear(next);
    closeIfClear(next);
    return { state: next, appeal: null };
  }

  const won = rng.next() < (rules.cards.appealOdds[card.kind] ?? 0);
  if (won) {
    resolve(next, uid, 'appeal');
    bankWhatIsClear(next);
    closeIfClear(next);
  } else {
    card.appealFailed = true;
    next.trust = clampTrust(next.trust + rules.trust.appealFail);
  }
  return { state: next, appeal: { uid, won } };
}

// ---------------------------------------------------------------------------
// What the screen reads
// ---------------------------------------------------------------------------
//
// The screen does no arithmetic of its own (CLAUDE.md), so every figure it
// shows is worked out here.

export function stageIdOf(state: JobState): StageId {
  return stageIdAt(state.stage);
}

/** How far through the current stage, 0 to 1. */
export function stageProgress(state: JobState): number {
  if (state.phase === 'offered') return 0;
  if (state.phase !== 'building') return 1;
  return Math.max(0, Math.min(1, state.stageElapsedSec / rules.job.stageSec));
}

/** Money claimed, cleared of nothing yet, that one card or more is holding. */
export function heldTotal(state: JobState): number {
  return state.claims.reduce(
    (sum, claim) => (claim.paid || claim.lost ? sum : sum + Math.max(0, claim.progress - claim.cut)),
    0,
  );
}

/** What this one card is standing on: the payment for its own stage. */
export function heldBy(state: JobState, card: Card): number {
  const claim = state.claims.find((entry) => entry.stage === card.stage);
  if (!claim || claim.paid || claim.lost) return 0;
  return Math.max(0, claim.progress - claim.cut);
}

export function retentionTotal(state: JobState): number {
  return state.claims.reduce((sum, claim) => sum + claim.retention, 0);
}

/** Order 014 §9: construction money out, corrections included. */
export function spentTotal(state: JobState): number {
  return state.buildSpent + state.fixSpent;
}

export function profit(state: JobState): number {
  return state.received - spentTotal(state);
}

/**
 * Order 014 §3-5: the one line of teaching, said while the very first cards a
 * player ever sees are still in the tray, and never again.
 */
export function showsFirstCardNote(state: JobState): boolean {
  if (state.phase !== 'building' && state.phase !== 'closeout') return false;
  return state.jobNo === 1 && state.settled.length === 0 && state.cards.length > 0;
}

/** Seconds left on the tray once handover is done, or null before that. */
export function deadlineLeft(state: JobState): number | null {
  return state.phase === 'closeout' ? state.deadlineLeftSec : null;
}

/** How much of the closeout clock is left, 0 to 1, for the screen to colour by. */
export function deadlineRatio(state: JobState): number | null {
  if (state.phase !== 'closeout') return null;
  return Math.max(0, Math.min(1, state.deadlineLeftSec / rules.closeout.deadlineSec));
}

export function cardsForStage(state: JobState, stage: number): readonly Card[] {
  return state.cards.filter((card) => card.stage === stage);
}

/** Order 014 §7: the defects that were never put right, for a later order. */
export function waivedDefects(state: JobState): readonly SettledCard[] {
  return state.settled.filter((entry) => entry.waived);
}
