// One named house job, from the client's call to the final account.
//
// Order 014 §4: a pure module. It takes a state and a number of seconds and
// gives back a new state; it knows nothing about the screen, reads no clock of
// its own and holds no figure that is not in src/data.
//
// The one line the whole job is built around: building is easy, getting paid
// is the game. The stages run on their own and never stop. What stops is the
// money, and only the approvals tray lets it go again.
//
// Order 015 changed what "stops" means. Nothing is forfeited any more: a
// stage payment waits for its card however long that takes, and the retention
// waits for the tray to be empty. What being slow costs is a fee that climbs
// while the house is past its completion date - and a fault let go rather than
// put right comes back as a defect claim during the next job.

import { clockFor, rules, stageIdAt, templatesForStageOfKind } from './data';
import type { Rng } from './rng';
import type {
  ActionResult,
  BiggestLoss,
  Card,
  CardAction,
  CardKind,
  CardTemplate,
  Cause,
  Claim,
  DefectCharge,
  JobState,
  LossKind,
  PendingDefect,
  SettledCard,
  StageId,
} from './types';

type Loose<T> = { -readonly [K in keyof T]: T[K] };

/** A state being worked on. Everything that leaves this module is readonly. */
interface Draft
  extends Omit<
    Loose<JobState>,
    'cards' | 'claims' | 'settled' | 'defectsDue' | 'defectsRaised' | 'defectCharges'
  > {
  cards: Loose<Card>[];
  claims: Loose<Claim>[];
  settled: Loose<SettledCard>[];
  defectsDue: Loose<PendingDefect>[];
  defectsRaised: Loose<PendingDefect>[];
  defectCharges: Loose<DefectCharge>[];
}

/**
 * A ceiling on how many event boundaries one advance() may cross. A day away
 * crosses a couple of dozen; anything near this number would mean an event
 * that does not consume itself, and stopping beats spinning.
 */
const MAX_STEPS = 256;

/** The order the draw reads the kinds in. Weights come from the data. */
const KIND_ORDER: readonly CardKind[] = ['valid', 'nitpick', 'ambiguous'];

function draft(state: JobState): Draft {
  return {
    ...state,
    cards: state.cards.map((card) => ({ ...card })),
    claims: state.claims.map((claim) => ({ ...claim })),
    settled: state.settled.map((entry) => ({ ...entry })),
    defectsDue: state.defectsDue.map((entry) => ({ ...entry })),
    defectsRaised: state.defectsRaised.map((entry) => ({ ...entry })),
    defectCharges: state.defectCharges.map((entry) => ({ ...entry })),
  };
}

export function stageCount(): number {
  return rules.job.stages.length;
}

/** How much of each claim is held back to the end. Order 014 §1-4. */
export function retentionShare(): number {
  return rules.claim.retentionShare;
}

/** What one stage of building costs: a fifth of the whole construction cost. */
export function stageCost(contract: number): number {
  return Math.round((contract * rules.job.buildCostShare) / stageCount());
}

/** How long one stage of this job takes. Order 015 §3-5. */
export function stageSecOf(state: JobState): number {
  return clockFor(state.jobNo).stageSec;
}

/** How long after work starts the house is due. Order 015 §3-5. */
export function deadlineSecOf(state: JobState): number {
  return clockFor(state.jobNo).deadlineSec;
}

/** The stretch of lateness the fee is quoted over: one minute, or one hour. */
export function lateWindowSecOf(state: JobState): number {
  return clockFor(state.jobNo).lateWindowSec;
}

/**
 * How long the client can go on claiming defects: one whole later job, which
 * is what order 015 §3-3 means by "until the next job ends".
 */
export function defectWindowSec(): number {
  return rules.time.laterJobs.stageSec * stageCount();
}

function clampTrust(value: number): number {
  return Math.max(rules.trust.min, Math.min(rules.trust.max, value));
}

// ---------------------------------------------------------------------------
// Starting
// ---------------------------------------------------------------------------

/** A new company, with its first job already named to it. Order 014 §1-1. */
export function createCompany(): JobState {
  return offerJob(1, rules.job.startCash, rules.trust.start, []);
}

function offerJob(
  jobNo: number,
  cash: number,
  trust: number,
  defectsDue: readonly PendingDefect[],
): JobState {
  return {
    jobNo,
    phase: 'offered',
    cash,
    trust,
    contract: rules.job.contract,
    stage: 0,
    stageElapsedSec: 0,
    elapsedSec: 0,
    cards: [],
    claims: [],
    settled: [],
    buildSpent: 0,
    fixSpent: 0,
    defectSpent: 0,
    received: 0,
    cut: 0,
    lateFeePaid: 0,
    lateCauseTemplateId: null,
    defectsDue,
    defectsRaised: [],
    defectCharges: [],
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
  next.elapsedSec = 0;
  spendStageCost(next);
  return next;
}

/**
 * The button under the final account: the same client, the same house again.
 * Order 015 §3-3: the defect claims this job raised travel with it.
 */
export function nextJob(state: JobState): JobState {
  if (state.phase !== 'settled') return state;
  return offerJob(state.jobNo + 1, state.cash, state.trust, state.defectsRaised);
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
 * Runs the job forward by `dtSec`, which may be a frame or a day away.
 *
 * Time is taken in steps that end on the next thing that happens - a stage
 * finishing, a correction coming good, a defect claim falling due - so a long
 * gap plays out in the same order as it would have been watched.
 */
export function advance(state: JobState, dtSec: number, rng: Rng): JobState {
  if (!(dtSec > 0)) return state;
  if (state.phase !== 'building' && state.phase !== 'awaiting') return state;

  const next = draft(state);
  let left = dtSec;
  let steps = 0;

  while (left > 0 && (next.phase === 'building' || next.phase === 'awaiting')) {
    steps += 1;
    if (steps > MAX_STEPS) break;
    const step = Math.min(left, nextBoundary(next, left));
    left -= step;
    tick(next, step, rng);
  }
  return next;
}

/**
 * Seconds until the next thing that happens, or the whole of what is left when
 * nothing is scheduled - which is where a job sits while it waits for a card
 * that nobody is answering.
 */
function nextBoundary(next: Draft, left: number): number {
  let soonest = next.phase === 'building' ? stageSecOf(next) - next.stageElapsedSec : left;

  for (const card of next.cards) {
    if (card.fixingLeftSec !== null && card.fixingLeftSec < soonest) soonest = card.fixingLeftSec;
  }
  for (const defect of next.defectsDue) {
    if (defect.dueInSec < soonest) soonest = defect.dueInSec;
  }
  // Floats land a hair short of a boundary often enough to matter over a day;
  // a step that small would spend the loop's budget doing nothing.
  return Math.max(soonest, 1e-6);
}

function tick(next: Draft, step: number, rng: Rng): void {
  // Corrections first: a card that comes good on the same second a claim is
  // read is one the player paid for and waited out, so it counts.
  const finished: number[] = [];
  for (const card of next.cards) {
    if (card.fixingLeftSec === null) continue;
    card.fixingLeftSec = Math.max(0, card.fixingLeftSec - step);
    if (card.fixingLeftSec <= 0) finished.push(card.uid);
  }
  for (const uid of finished) resolve(next, uid, 'fix', rng);

  chargeDefectsDue(next, step);

  if (next.phase === 'building') {
    next.stageElapsedSec += step;
    if (next.stageElapsedSec >= stageSecOf(next)) endStage(next, rng);
  }
  next.elapsedSec += step;

  bankWhatIsClear(next);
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
  });

  for (const card of drawCards(next, stage, rng)) next.cards.push(card);

  const wasLast = stage >= stageCount() - 1;
  if (wasLast) {
    // Every stage is built. Whether the house is handed over is now down to
    // the tray alone. Order 015 §3-4.
    next.phase = 'awaiting';
    next.stageElapsedSec = stageSecOf(next);
  } else {
    next.stage = stage + 1;
    next.stageElapsedSec = 0;
    spendStageCost(next);
  }
}

/**
 * How many objections, and which. Order 015 §3-1 and §3-2: the count comes
 * from what the client thinks of us, and each draw reaches for an honest fault
 * three times in ten and for something lighter the other seven.
 */
function drawCards(next: Draft, stage: number, rng: Rng): Loose<Card>[] {
  const wanted = pickCount(rng, next.trust);
  if (wanted === 0) return [];

  // Nothing already in the tray is raised twice: two identical cards side by
  // side read as a bug, whatever the client would really do.
  const open = new Set(next.cards.map((card) => card.templateId));

  const drawn: Loose<Card>[] = [];
  for (let i = 0; i < wanted; i += 1) {
    const taken = pickTemplate(stage, open, rng);
    if (!taken) break;
    open.add(taken.id);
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

/** The band of the trust scale this client is in. Order 015 §3-1. */
function countWeightsFor(trust: number): readonly number[] {
  const bands = rules.cards.countByTrust;
  for (const band of bands) {
    if (trust <= band.maxTrust) return band.weights;
  }
  return bands[bands.length - 1]?.weights ?? [];
}

function pickCount(rng: Rng, trust: number): number {
  const weights = countWeightsFor(trust);
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  if (!(total > 0)) return 0;
  let roll = rng.next() * total;
  for (let count = 0; count < weights.length; count += 1) {
    roll -= weights[count] ?? 0;
    if (roll < 0) return count;
  }
  return weights.length - 1;
}

/**
 * One objection: a kind by weight, then a wording of that kind at random.
 *
 * A kind with nothing left to say at this stage is left out of the draw and
 * its weight goes to the others - which is what happens at handover, where
 * there is no honest fault of the stage's own to reach for.
 */
function pickTemplate(stage: number, open: Set<string>, rng: Rng): CardTemplate | undefined {
  const pools: { weight: number; pool: readonly CardTemplate[] }[] = [];
  for (const kind of KIND_ORDER) {
    const weight = rules.cards.kindWeights[kind] ?? 0;
    if (!(weight > 0)) continue;
    const pool = templatesForStageOfKind(stage, kind).filter((card) => !open.has(card.id));
    if (pool.length === 0) continue;
    pools.push({ weight, pool });
  }
  if (pools.length === 0) return undefined;

  const total = pools.reduce((sum, entry) => sum + entry.weight, 0);
  let roll = rng.next() * total;
  let chosen = pools[pools.length - 1];
  for (const entry of pools) {
    roll -= entry.weight;
    if (roll < 0) {
      chosen = entry;
      break;
    }
  }
  if (!chosen) return undefined;
  return chosen.pool[Math.floor(rng.next() * chosen.pool.length)];
}

// ---------------------------------------------------------------------------
// Money
// ---------------------------------------------------------------------------

/**
 * Pays every claim that has nothing open against it. One card left standing
 * holds the whole of that stage's payment - but only until it is answered.
 * Order 015 §3-4: that money is never lost, only late.
 */
function bankWhatIsClear(next: Draft): void {
  for (const claim of next.claims) {
    if (claim.paid) continue;
    if (next.cards.some((card) => card.stage === claim.stage)) continue;
    const due = Math.max(0, claim.progress - claim.cut);
    claim.paid = true;
    next.cash += due;
    next.received += due;
  }
}

/**
 * The tray is empty with the house built: it is handed over. The retention is
 * released in full, and the fee for being late is settled out of the proceeds.
 * Order 015 §3-4.
 */
function closeIfClear(next: Draft): void {
  if (next.phase !== 'awaiting' || next.cards.length > 0) return;

  const retention = next.claims.reduce((sum, claim) => sum + claim.retention, 0);
  next.cash += retention;
  next.received += retention;

  const fee = feeFor(next, overrunSec(next));
  next.lateFeePaid = fee;
  next.cash = Math.max(0, next.cash - fee);

  next.trust = clampTrust(next.trust + rules.trust.completedInTime);
  next.phase = 'settled';
}

/** What the late fee comes to for a given overrun. Order 015 §3-4. */
function feeFor(state: JobState, overrun: number): number {
  if (!(overrun > 0)) return 0;
  const clock = clockFor(state.jobNo);
  const earned = (state.contract * clock.lateSharePerWindow * overrun) / clock.lateWindowSec;
  const cap = state.contract * rules.time.lateCapShare;
  return Math.round(Math.min(earned, cap));
}

/**
 * A defect claim falls due: the money goes, and the player has no say in it.
 * Order 015 §3-3.
 */
function chargeDefectsDue(next: Draft, step: number): void {
  if (next.defectsDue.length === 0) return;
  const waiting: Loose<PendingDefect>[] = [];
  for (const defect of next.defectsDue) {
    const left = defect.dueInSec - step;
    if (left > 0) {
      waiting.push({ ...defect, dueInSec: left });
      continue;
    }
    const paid = Math.min(defect.amount, next.cash);
    next.cash -= paid;
    next.defectSpent += paid;
    next.defectCharges.push({ templateId: defect.templateId, amount: paid });
  }
  next.defectsDue = waiting;
}

function resolve(next: Draft, uid: number, action: CardAction, rng: Rng): void {
  const index = next.cards.findIndex((card) => card.uid === uid);
  if (index < 0) return;
  const card = next.cards[index];
  if (!card) return;
  next.cards.splice(index, 1);

  // Order 015 §3-3: an honest fault talked away or paid off is work that was
  // never done. The client may well come back for it.
  const waived = card.kind === 'valid' && action !== 'fix';
  next.settled.push({
    templateId: card.templateId,
    kind: card.kind,
    stage: card.stage,
    action,
    amount: action === 'fix' ? card.fixCost : action === 'accept' ? card.acceptCut : 0,
    waived,
  });

  // Order 015 §2-3: when the handover is already late, the card that leaves
  // the tray last is the one that held it up.
  if (next.phase === 'awaiting' && overrunSec(next) > 0) {
    next.lateCauseTemplateId = card.templateId;
  }

  if (!waived) return;
  if (rng.next() >= rules.defects.chance) return;
  next.defectsRaised.push({
    templateId: card.templateId,
    amount: card.fixCost * rules.defects.costMultiple,
    dueInSec: rng.next() * defectWindowSec(),
  });
}

// ---------------------------------------------------------------------------
// Answering a card
// ---------------------------------------------------------------------------

export function canAct(state: JobState, card: Card, action: CardAction): boolean {
  if (state.phase !== 'building' && state.phase !== 'awaiting') return false;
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
    card.fixingLeftSec = rules.time.fixSec;
    return { state: next, appeal: null };
  }

  if (action === 'accept') {
    const claim = next.claims.find((entry) => entry.stage === card.stage);
    // Never take more off a stage than the stage still holds. "Signed away"
    // has to be money that was really taken, or the ledger stops adding up to
    // the contract. The given numbers never reach this - at most 2.4% off an
    // 18% payment - but the numbers live in data and data moves.
    const taken = claim ? Math.min(card.acceptCut, Math.max(0, claim.progress - claim.cut)) : 0;
    if (claim) claim.cut += taken;
    next.cut += taken;
    card.acceptCut = taken;
    resolve(next, uid, 'accept', rng);
    bankWhatIsClear(next);
    closeIfClear(next);
    return { state: next, appeal: null };
  }

  const won = rng.next() < (rules.cards.appealOdds[card.kind] ?? 0);
  if (won) {
    resolve(next, uid, 'appeal', rng);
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
  return Math.max(0, Math.min(1, state.stageElapsedSec / stageSecOf(state)));
}

/** Money claimed, cleared of nothing yet, that one card or more is holding. */
export function heldTotal(state: JobState): number {
  return state.claims.reduce(
    (sum, claim) => (claim.paid ? sum : sum + Math.max(0, claim.progress - claim.cut)),
    0,
  );
}

/** What this one card is standing on: the payment for its own stage. */
export function heldBy(state: JobState, card: Card): number {
  const claim = state.claims.find((entry) => entry.stage === card.stage);
  if (!claim || claim.paid) return 0;
  return Math.max(0, claim.progress - claim.cut);
}

export function retentionTotal(state: JobState): number {
  return state.claims.reduce((sum, claim) => sum + claim.retention, 0);
}

/** Order 015 §2-1: construction money and correction money are two lines. */
export function spentTotal(state: JobState): number {
  return state.buildSpent + state.fixSpent + state.defectSpent;
}

export function profit(state: JobState): number {
  return state.received - spentTotal(state) - lateFee(state);
}

/** Profit as a share of the contract, which is how order 015 §3-6 reads it. */
export function profitShare(state: JobState): number {
  return state.contract > 0 ? profit(state) / state.contract : 0;
}

/**
 * Order 014 §3-5: the one line of teaching, said while the very first cards a
 * player ever sees are still in the tray, and never again.
 */
export function showsFirstCardNote(state: JobState): boolean {
  if (state.phase !== 'building' && state.phase !== 'awaiting') return false;
  return state.jobNo === 1 && state.settled.length === 0 && state.cards.length > 0;
}

/**
 * Seconds to the completion date. Negative once it has gone by, and null once
 * the house is handed over. Order 015 §1-2: the screen shows this line from
 * the first second of work, so it never appears and pushes the cards down.
 */
export function deadlineLeft(state: JobState): number | null {
  if (state.phase === 'settled') return null;
  return deadlineSecOf(state) - state.elapsedSec;
}

/** How much of the time to the completion date is left, 0 to 1. */
export function deadlineLeftRatio(state: JobState): number {
  const left = deadlineLeft(state);
  if (left === null) return 0;
  return Math.max(0, Math.min(1, left / deadlineSecOf(state)));
}

/** Seconds past the completion date, or nought while it is still ahead. */
export function overrunSec(state: JobState): number {
  if (state.phase === 'offered') return 0;
  // The clock stops at handover, so this reads the same afterwards as it did
  // at the moment the fee was settled.
  return Math.max(0, state.elapsedSec - deadlineSecOf(state));
}

/**
 * The fee for a late handover: live while the house is still standing there,
 * and the settled figure once it is handed over. Order 015 §3-4.
 */
export function lateFee(state: JobState): number {
  if (state.phase === 'settled') return state.lateFeePaid;
  return feeFor(state, overrunSec(state));
}

/** True while the house is built but not signed off. Order 015 §3-4. */
export function isAwaiting(state: JobState): boolean {
  return state.phase === 'awaiting';
}

export function cardsForStage(state: JobState, stage: number): readonly Card[] {
  return state.cards.filter((card) => card.stage === stage);
}

/** Order 015 §3-3: the faults that were never put right, biggest first. */
export function waivedDefects(state: JobState): readonly SettledCard[] {
  return state.settled.filter((entry) => entry.waived);
}

function causesOf(state: JobState, action: CardAction): readonly Cause[] {
  return state.settled
    .filter((entry) => entry.action === action && entry.amount > 0)
    .map((entry) => ({ templateId: entry.templateId, amount: entry.amount }))
    .sort((a, b) => b.amount - a.amount);
}

/** Order 015 §2-2: what was signed away, card by card. */
export function cutCauses(state: JobState): readonly Cause[] {
  return causesOf(state, 'accept');
}

/** Order 015 §2-2: what was put right, card by card. */
export function fixCauses(state: JobState): readonly Cause[] {
  return causesOf(state, 'fix');
}

/** Order 015 §2-2: the defect claims this job paid, card by card. */
export function defectCauses(state: JobState): readonly Cause[] {
  return state.defectCharges
    .map((entry) => ({ templateId: entry.templateId, amount: entry.amount }))
    .sort((a, b) => b.amount - a.amount);
}

/**
 * The single biggest thing that ate this job's profit, for the one line the
 * settlement screen shows without being opened. Order 015 §2-4.
 */
export function biggestLoss(state: JobState): BiggestLoss | null {
  const runners: BiggestLoss[] = [];
  const add = (kind: LossKind, causes: readonly Cause[]): void => {
    for (const cause of causes) runners.push({ kind, templateId: cause.templateId, amount: cause.amount });
  };
  add('cut', cutCauses(state));
  add('fix', fixCauses(state));
  add('defect', defectCauses(state));

  const fee = lateFee(state);
  if (fee > 0) runners.push({ kind: 'late', templateId: null, amount: fee });

  let worst: BiggestLoss | null = null;
  for (const runner of runners) {
    if (!worst || runner.amount > worst.amount) worst = runner;
  }
  return worst;
}
