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
//
// Order 016 took that one step further and made the money stop the building
// too, by making a stage cost its money up front. Order 017 has taken that
// back out and put the real thing in its place: nobody pays for a stage before
// it is built. The people who build it are owed for it the moment it is
// finished, and that debt has a date on it - two minutes on the first job,
// four hours after that. Whichever comes first pays them: the client's payment
// for that stage, or the date, out of whatever cash there is. Miss the date
// with an empty till and they down tools, and the site stands there with the
// completion date running on.
//
// So the game's one sentence is now a rule rather than a theme: the client
// will not pay until it has finished finding fault, and the subcontractor will
// not wait that long.
//
// Nothing is ever borrowed, so starting a stage can never be out of reach: a
// company with no cash at all still builds, and the way out is still the
// tray. And if nobody does anything at all, the fee runs to its cap and the
// client ends it - taking the house if it is finished, and tearing the
// contract up if it is not (order 017 §3-1).

import {
  clockFor,
  contractAdjustShareFor,
  contractFor,
  rules,
  stageIdAt,
  templatesForStageOfKind,
} from './data';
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
  Payable,
  PendingDefect,
  SettledCard,
  StageId,
} from './types';

type Loose<T> = { -readonly [K in keyof T]: T[K] };

/** A state being worked on. Everything that leaves this module is readonly. */
interface Draft
  extends Omit<
    Loose<JobState>,
    'cards' | 'claims' | 'payables' | 'settled' | 'defectsDue' | 'defectsRaised' | 'defectCharges'
  > {
  cards: Loose<Card>[];
  claims: Loose<Claim>[];
  payables: Loose<Payable>[];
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
    payables: state.payables.map((owed) => ({ ...owed })),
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
 * How long after a stage ends its subcontractor has to be paid. Order 017
 * §1-4: two minutes on the first job, four hours on every one after it.
 */
export function paySecOf(state: JobState): number {
  return clockFor(state.jobNo).paySec;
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

/**
 * How long past the completion date the fee takes to reach its cap, which is
 * also how long a job can hang before the client closes it out. Order 016 §2.
 */
export function capReachedAfterSec(state: JobState): number {
  const clock = clockFor(state.jobNo);
  return (clock.lateWindowSec * rules.time.lateCapShare) / clock.lateSharePerWindow;
}

// ---------------------------------------------------------------------------
// Starting
// ---------------------------------------------------------------------------

/** A new company, with its first job already named to it. Order 014 §1-1. */
export function createCompany(): JobState {
  return offerJob(1, rules.job.startCash, rules.trust.start, [], 0);
}

function offerJob(
  jobNo: number,
  cash: number,
  trust: number,
  defectsDue: readonly PendingDefect[],
  stallsBefore: number,
): JobState {
  return {
    jobNo,
    phase: 'offered',
    cash,
    trust,
    // Order 016 §3: what the client thinks of us is now in the price. The
    // construction cost is a share of this, so the margin before objections
    // is the same on a dear job as on a cheap one.
    contract: contractFor(trust),
    stage: 0,
    stageElapsedSec: 0,
    elapsedSec: 0,
    payables: [],
    stopped: false,
    stallCount: 0,
    stalledSec: 0,
    stallsBefore,
    cards: [],
    claims: [],
    settled: [],
    buildSpent: 0,
    fixSpent: 0,
    defectSpent: 0,
    received: 0,
    cut: 0,
    lateFeePaid: 0,
    forcedHandover: false,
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
  // Order 017 §1-1: nothing to pay to break ground. A company with nothing
  // in the till starts work like any other, and owes for the stage when it is
  // standing rather than before it is begun.
  return next;
}

/**
 * The button under the final account: the same client, the same house again.
 * Order 015 §3-3: the defect claims this job raised travel with it.
 */
export function nextJob(state: JobState): JobState {
  if (state.phase !== 'settled') return state;
  return offerJob(
    state.jobNo + 1,
    state.cash,
    state.trust,
    state.defectsRaised,
    state.stallsBefore + state.stallCount,
  );
}

/**
 * A stage is built, so its subcontractor is owed for it, with a date on the
 * debt. Order 017 §1-2 and §1-4.
 */
function oweForStage(next: Draft, stage: number): void {
  next.payables.push({
    stage,
    amount: stageCost(next.contract),
    dueAtSec: next.elapsedSec + paySecOf(next),
  });
}

/**
 * Pays one entry in full, if the cash is there. Whole or nothing: a part
 * payment would be a debt by another name, and order 017 §1-5 does not allow
 * one. The one place that is relaxed is the handover, which has to close the
 * books (see payOffAtHandover).
 */
function payOne(next: Draft, index: number): boolean {
  const owed = next.payables[index];
  if (!owed) return false;
  if (next.cash < owed.amount) return false;
  next.cash -= owed.amount;
  next.buildSpent += owed.amount;
  next.payables.splice(index, 1);
  return true;
}

/**
 * Order 017 §1-3: the client has just paid for a stage, so the people who
 * built that stage are paid out of it before the money is anything else.
 */
function payFromClaim(next: Draft, stage: number): void {
  const index = next.payables.findIndex((owed) => owed.stage === stage);
  if (index >= 0) payOne(next, index);
}

/**
 * Order 017 §1-4 and §1-5: everything whose date has come round is paid out
 * of cash, oldest first, and whatever is still standing after that has the
 * subcontractor off the site.
 *
 * Called on every step and again after every payment, which is what §1-5
 * means by starting again "automatically": there is no button and no wait.
 */
function payWhatIsDue(next: Draft): void {
  for (let i = 0; i < next.payables.length; ) {
    const owed = next.payables[i];
    if (!owed || owed.dueAtSec > next.elapsedSec) break;
    if (!payOne(next, i)) i += 1;
  }

  const unpaid = next.payables.some((owed) => owed.dueAtSec <= next.elapsedSec);
  // One stall, counted once, however long it lasts - and counted only while
  // there is work to stop. §1-6 reads the first of these to decide whether the
  // player has been told what is happening.
  if (unpaid && !next.stopped && next.phase === 'building') next.stallCount += 1;
  next.stopped = unpaid;
}

/**
 * The handover. Order 017 §1: the work is finished and the proceeds are in,
 * so everyone who built it is paid out of them before the fee for being late.
 *
 * This is the one place a part payment can happen, and only because there is
 * nothing left to stop: a job the client tore up (§3-1) never claimed the
 * stages that were not built, so what came in can be less than what the built
 * ones cost. Whatever cannot be met is left standing here rather than quietly
 * forgiven, so the ledger says what really happened.
 */
function payOffAtHandover(next: Draft): void {
  const standing: Loose<Payable>[] = [];
  for (const owed of next.payables) {
    const paid = Math.min(owed.amount, next.cash);
    next.cash -= paid;
    next.buildSpent += paid;
    if (paid < owed.amount) standing.push({ ...owed, amount: owed.amount - paid });
  }
  next.payables = standing;
  next.stopped = false;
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
  // A site the subcontractor has walked off has no stage end coming: nothing
  // is being built, and the only thing that can change is the money.
  let soonest =
    next.phase === 'building' && !next.stopped ? stageSecOf(next) - next.stageElapsedSec : left;

  for (const card of next.cards) {
    if (card.fixingLeftSec !== null && card.fixingLeftSec < soonest) soonest = card.fixingLeftSec;
  }
  for (const defect of next.defectsDue) {
    if (defect.dueInSec < soonest) soonest = defect.dueInSec;
  }
  // Order 017 §1-4: a payment falling due is a thing that happens, and a day
  // away has to stop on it or the work would go on past a date it was never
  // paid by.
  for (const owed of next.payables) {
    const toDue = owed.dueAtSec - next.elapsedSec;
    if (toDue > 0 && toDue < soonest) soonest = toDue;
  }
  // Order 016 §2: the moment the fee reaches its cap the client closes the job
  // out, so a long absence has to stop there rather than step straight over it.
  const toCap = deadlineSecOf(next) + capReachedAfterSec(next) - next.elapsedSec;
  if (toCap > 0 && toCap < soonest) soonest = toCap;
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
  // Whatever fell due at the boundary this step starts on is paid before a
  // second of work is done, because a defect claim may just have taken the
  // money that was going to pay it (order 017 §1-4).
  payWhatIsDue(next);

  // The work, then the clock, then the end of the stage - in that order,
  // because order 017 §1-4 dates a payment from the moment its stage was
  // finished. Stamping that date before the clock had moved would date it a
  // step early, and a step is a frame when the game is watched and a minute
  // when it is played back, which is a difference the player could see.
  const working = next.phase === 'building' && !next.stopped;
  const stageOver = working && next.stageElapsedSec + step >= stageSecOf(next);
  if (working) next.stageElapsedSec += step;
  else if (next.phase === 'building') next.stalledSec += step;

  next.elapsedSec += step;
  if (stageOver) endStage(next, rng);

  bankWhatIsClear(next);
  // Order 017 §1-5: a payment that has just landed puts the subcontractor
  // back on site in the same breath, which is why this is read after the
  // banking and not before. It is also where a date reached at the end of this
  // step is met, so nothing is ever a step late.
  payWhatIsDue(next);
  closeIfClear(next);
  forceCloseIfCapped(next, rng);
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
  // Order 017 §1-2: built, and owed for. The claim above and this are the two
  // halves of the same stage, and which of them lands first is the game.
  oweForStage(next, stage);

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

  // Order 016 §4: no wording is used twice in one job, not just twice at one
  // time. The deck is twelve cards and a job can draw more than that, so the
  // draw falls back on a wording already used only once there is nothing left
  // to say - and even then it will not stand the same card in the tray twice,
  // because two identical rows side by side read as a bug.
  const open = new Set(next.cards.map((card) => card.templateId));
  const used = new Set([...open, ...next.settled.map((entry) => entry.templateId)]);

  const drawn: Loose<Card>[] = [];
  for (let i = 0; i < wanted; i += 1) {
    const taken = pickTemplate(stage, used, open, rng);
    if (!taken) break;
    open.add(taken.id);
    used.add(taken.id);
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
function pickTemplate(
  stage: number,
  used: Set<string>,
  open: Set<string>,
  rng: Rng,
): CardTemplate | undefined {
  // Two nets. The first is order 016 §4: nothing this job has already said.
  // The second is what is left when that runs dry - a wording already used and
  // dealt with may come round again, but never one still standing in the tray,
  // which GDD v2 §6 rules out outright. With both empty the client has nothing
  // new to raise and raises nothing.
  return pickFrom(stage, used, rng) ?? pickFrom(stage, open, rng);
}

function pickFrom(stage: number, barred: Set<string>, rng: Rng): CardTemplate | undefined {
  const pools: { weight: number; pool: readonly CardTemplate[] }[] = [];
  for (const kind of KIND_ORDER) {
    const weight = rules.cards.kindWeights[kind] ?? 0;
    if (!(weight > 0)) continue;
    const pool = templatesForStageOfKind(stage, kind).filter((card) => !barred.has(card.id));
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
    // Order 017 §1-3: this stage's money pays this stage's builders. Anyone
    // already past their date comes first, though - §1-4 is what has teeth,
    // and a contractor with one cheque and two creditors pays the one who is
    // walking off the site. Paying strictly stage by stage would let a claim
    // the cuts had eaten leave its own stage short for ever while later ones
    // settled up around it.
    payWhatIsDue(next);
    payFromClaim(next, claim.stage);
  }
}

/**
 * The tray is empty with the house built: it is handed over. The retention is
 * released in full, and the fee for being late is settled out of the proceeds.
 * Order 015 §3-4.
 */
function closeIfClear(next: Draft): void {
  if (next.phase !== 'awaiting' || next.cards.length > 0) return;
  handOver(next);
}

/**
 * Handing the house over: the retention goes in, the fee for being late comes
 * out, and the job is done.
 *
 * The client thinks better of a contractor who finished on time and no better
 * at all of one who did not: GDD v2 §9 states the gain as "+2 on a handover
 * inside the date", and the figure is named `completedInTime` in the data for
 * the same reason. Order 016 §3 turns trust into money, so which of the two
 * readings of 015 this is matters now in a way it did not before - a job
 * walked away from must not earn the client's confidence.
 */
function handOver(next: Draft): void {
  const retention = next.claims.reduce((sum, claim) => sum + claim.retention, 0);
  next.cash += retention;
  next.received += retention;
  payOffAtHandover(next);

  const overrun = overrunSec(next);
  const fee = feeFor(next, overrun);
  next.lateFeePaid = fee;
  next.cash = Math.max(0, next.cash - fee);

  if (overrun <= 0) next.trust = clampTrust(next.trust + rules.trust.completedInTime);
  next.phase = 'settled';
}

/**
 * Order 016 §2: the fee has reached its cap, so there is nothing left for the
 * client to gain by waiting. It closes the job out itself - every objection
 * still standing is taken as accepted, with the cut that goes with it - and
 * the account is drawn up.
 *
 * This is the one thing that makes every job end. Order 016 §1 can leave a
 * site standing still with no cash to start the next stage, and a player who
 * never touches the tray would otherwise be left with a house that is never
 * finished and a job that never settles.
 */
function forceCloseIfCapped(next: Draft, rng: Rng): void {
  if (next.phase !== 'building' && next.phase !== 'awaiting') return;
  if (overrunSec(next) < capReachedAfterSec(next)) return;

  next.forcedHandover = true;
  for (const card of [...next.cards]) acceptCard(next, card.uid, rng);
  bankWhatIsClear(next);
  handOver(next);
}

/**
 * Accepting one objection: the cut comes off the stage it was raised against,
 * and the card goes. Shared by the player's own accept and by the client's
 * closing the job out for him (order 016 §2).
 */
function acceptCard(next: Draft, uid: number, rng: Rng): void {
  const card = next.cards.find((entry) => entry.uid === uid);
  if (!card) return;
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
  // the tray last is the one that held it up. Order 016 §1 added a second way
  // to be late - a site standing still for want of the cash this card is
  // holding - so a card cleared during the build counts the same way.
  if (next.phase !== 'settled' && overrunSec(next) > 0) {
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

/**
 * What follows a card leaving the tray: the claim it was holding is paid, the
 * people who are owed out of that claim are paid from it, the subcontractor
 * goes back to work if that cleared what was overdue (order 017 §1-5), and the
 * house is handed over if there is nothing left.
 */
function settleUp(next: Draft): void {
  bankWhatIsClear(next);
  payWhatIsDue(next);
  closeIfClear(next);
}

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
    acceptCard(next, uid, rng);
    settleUp(next);
    return { state: next, appeal: null };
  }

  const won = rng.next() < (rules.cards.appealOdds[card.kind] ?? 0);
  if (won) {
    resolve(next, uid, 'appeal', rng);
    settleUp(next);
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

/**
 * True while the work has stopped because the subcontractor was not paid on
 * the date it was promised. Order 017 §1-5: the screen says so, in as many
 * words, and nothing is being built until it is cleared.
 */
export function isStalled(state: JobState): boolean {
  return state.stopped && state.phase === 'building';
}

/** What one stage of this job costs to build. */
export function stageCostOf(state: JobState): number {
  return stageCost(state.contract);
}

/** Order 017 §1-6: what is owed to the subcontractors and still unpaid. */
export function owedTotal(state: JobState): number {
  return state.payables.reduce((sum, owed) => sum + owed.amount, 0);
}

/**
 * Seconds until the first of those falls due - negative once a date has gone
 * by, and null when nothing is owed at all. Order 017 §1-6.
 */
export function owedDueInSec(state: JobState): number | null {
  let soonest: number | null = null;
  for (const owed of state.payables) {
    const left = owed.dueAtSec - state.elapsedSec;
    if (soonest === null || left < soonest) soonest = left;
  }
  return soonest;
}

/**
 * Order 017 §1-6: the one word of explanation, said while the very first time
 * this company was ever late paying is going on, and never again.
 */
export function showsStallNote(state: JobState): boolean {
  return isStalled(state) && state.stallsBefore === 0 && state.stallCount === 1;
}

/**
 * Which stage's picture the site is showing. Order 017 §3-2: while the work is
 * stopped it is the last stage that was really finished, so a finished house
 * never stands over a sign saying the work has stopped.
 */
export function shownStage(state: JobState): number {
  if (state.phase === 'offered') return 0;
  if (isStalled(state) && state.stage > 0) return state.stage - 1;
  return state.stage;
}

/**
 * Order 016 §2, as order 017 §3-1 narrowed it: the client took the handover
 * for itself at the fee's cap, with the house standing finished.
 */
export function wasForcedHandover(state: JobState): boolean {
  return state.forcedHandover && state.claims.length >= stageCount();
}

/**
 * Order 017 §3-1: the fee reached its cap with stages still unbuilt, so what
 * the client ended was not a handover but the contract.
 */
export function wasCancelled(state: JobState): boolean {
  return state.forcedHandover && state.claims.length < stageCount();
}

/**
 * What the stages that were never built would have been claimed for. Order
 * 017 §3-1 puts this beside the contract on a torn-up job, because the
 * contract is no longer what the job could ever have paid.
 */
export function unbuiltTotal(state: JobState): number {
  const missing = Math.max(0, stageCount() - state.claims.length);
  return Math.round(state.contract * rules.claim.claimShare) * missing;
}

/**
 * Order 016 §3: how far trust has moved this job's price off the standard
 * contract - a tenth up, a tenth down, or nothing at all.
 */
export function contractAdjustShare(state: JobState): number {
  return contractAdjustShareFor(state.trust);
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
