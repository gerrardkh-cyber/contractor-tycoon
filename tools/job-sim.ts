// Orders 015 §3-6, 016 §5 and 017 §1-9 and §2: the balance pass, measured.
//
// Five ways of playing, each the whole of one habit, run against the same
// src/site the game runs on with the same seeded roll - so a figure in these
// tables is a figure the game would really pay.
//
// Two tables, as the order asks for:
//   A. one job, 200 times. The job measured is the SECOND one, because the
//      order reads its targets "from the second job on": that is the job with
//      the real clock (12 minutes a stage) and the one carrying the defect
//      claims the first job left behind.
//   B. ten jobs in a row, 100 times, with the client trust carried from one to
//      the next. Order 016 §5-2 asks this table for six more things: the cash
//      after ten, the trust at the end, the average contract (which trust now
//      moves), how often and how long the site stood still for want of money,
//      how often the client closed the job out itself, and how often the
//      company was left without a penny.
//
//   C. the floor, 5 jobs, 100 seeds, from less than one stage cost in hand.
//      Order 017 §1-9: under 016 this was where a company got stuck for good,
//      because a stage had to be paid for before it could start. The column
//      that matters is the last one - how often a company is still down there
//      after five jobs - and §1-9 wants accept-only inside one in ten.
//
//     npx vite-node tools/job-sim.ts [runsA] [runsB] [runsC]

import {
  act,
  advance,
  canAct,
  capReachedAfterSec,
  createCompany,
  createRng,
  defectWindowSec,
  lateFee,
  nextJob,
  owedTotal,
  profit,
  rules,
  stageCost,
  stageCount,
  stageSecOf,
  startJob,
  wasCancelled,
  type Card,
  type JobState,
  type Rng,
} from '../src/site';

type Style = 'good' | 'fix' | 'accept' | 'appeal' | 'idle';

const STYLES: { id: Style; label: string }[] = [
  { id: 'good', label: 'played well' },
  { id: 'fix', label: 'fix everything' },
  { id: 'accept', label: 'accept everything' },
  { id: 'appeal', label: 'always explain' },
  { id: 'idle', label: 'walk away' },
];

function clockOf(state: JobState) {
  return state.jobNo <= 1 ? rules.time.firstJob : rules.time.laterJobs;
}

/**
 * What this habit does with one card. null means leave it where it is.
 *
 * The sim is allowed to know what kind a card is; the player is not. Order
 * 015 §3-6 defines "played well" by kind, so this is the yardstick for what
 * perfect reading of the wording would be worth, not what a player would get.
 */
function choose(state: JobState, card: Card, style: Style): 'fix' | 'appeal' | 'accept' | null {
  const cheaper = (): 'fix' | 'accept' =>
    card.fixCost <= card.acceptCut && canAct(state, card, 'fix') ? 'fix' : 'accept';

  switch (style) {
    case 'good':
      if (card.kind === 'valid') return canAct(state, card, 'fix') ? 'fix' : 'accept';
      if (!card.appealFailed) return 'appeal';
      return cheaper();
    case 'fix':
      return canAct(state, card, 'fix') ? 'fix' : 'accept';
    case 'accept':
      return 'accept';
    case 'appeal':
      return card.appealFailed ? 'accept' : 'appeal';
    // Order 016 §2 made walking away mean exactly that: the player touches
    // nothing at all, and the client closes the job out itself when the fee
    // for being late can grow no further. 015 had to press accept at the cap
    // to get the job to end, which was never what "walk away" meant.
    case 'idle':
      return null;
  }
}

interface JobResult {
  profit: number;
  share: number;
  cards: number;
  lateFee: number;
  defectSpent: number;
  fixSpent: number;
  cut: number;
  trustAfter: number;
  brokeFlat: boolean;
  /** Order 016 §3: what trust made this job worth. */
  contract: number;
  /** Order 016 §1: how often and how long the site stood still. */
  stalls: number;
  stalledSec: number;
  /** Order 016 §2: the client drew the account up itself. */
  forced: boolean;
  /** Order 017 §3-1: and with stages unbuilt, what it ended was the contract. */
  cancelled: boolean;
  /** Order 017 §1: owed to the subcontractors and unmet at settlement. */
  unpaid: number;
}

/** Plays one job to its settlement and reports what it was worth. */
function playJob(offered: JobState, style: Style, rng: Rng): { state: JobState; result: JobResult } {
  let state = startJob(offered);
  const step = stageSecOf(state) / 12;

  let cards = 0;
  let seenUid = state.nextCardUid;
  let brokeFlat = false;
  const note = (): void => {
    if (state.cash === 0) brokeFlat = true;
    cards += Math.max(0, state.nextCardUid - seenUid);
    seenUid = state.nextCardUid;
  };

  // Walking away is one long absence, played forward the way a closed tab is,
  // rather than a thousand little steps of doing nothing.
  if (style === 'idle') {
    state = advance(state, clockOf(state).deadlineSec + capReachedAfterSec(state) + step, rng);
    note();
  }

  // A stalled site (order 016 §1) can sit through the whole of the slack and
  // then the whole of the fee's climb, so the budget has to cover both.

  // Room for the build, the whole of the slack, and the fee's climb to its cap.
  const budget = stageSecOf(state) * stageCount() + capReachedAfterSec(state) + defectWindowSec();
  const maxSteps = Math.ceil(budget / step) + 2;

  for (let taken = 0; taken < maxSteps && state.phase !== 'settled'; taken += 1) {
    // Answer everything answerable, in the order it arrived.
    for (const card of [...state.cards]) {
      if (state.phase === 'settled') break;
      const wanted = choose(state, card, style);
      if (!wanted || !canAct(state, card, wanted)) continue;
      state = act(state, card.uid, wanted, rng).state;
    }
    if (state.phase === 'settled') break;
    state = advance(state, step, rng);
    note();
  }

  if (state.phase !== 'settled') throw new Error(`${style}: the job never settled`);

  return {
    state,
    result: {
      profit: profit(state),
      share: profit(state) / state.contract,
      cards,
      lateFee: lateFee(state),
      defectSpent: state.defectSpent,
      fixSpent: state.fixSpent,
      cut: state.cut,
      trustAfter: state.trust,
      brokeFlat,
      contract: state.contract,
      stalls: state.stallCount,
      stalledSec: state.stalledSec,
      forced: state.forcedHandover,
      cancelled: wasCancelled(state),
      unpaid: owedTotal(state),
    },
  };
}

// ---------------------------------------------------------------------------
// Reporting
// ---------------------------------------------------------------------------

function mean(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / Math.max(values.length, 1);
}

function pct(share: number): string {
  const value = share * 100;
  return `${value >= 0 ? '+' : ''}${value.toFixed(1)}%`;
}

function money(value: number): string {
  const rounded = Math.round(value);
  return `${rounded < 0 ? '-' : ''}$${Math.abs(rounded).toLocaleString('en-US')}`;
}

function cell(text: string, width: number, right = false): string {
  return right ? text.padStart(width) : text.padEnd(width);
}

function rule(width: number): string {
  return new Array(width + 1).join('-');
}

function table(columns: [string, number][], rows: string[][]): void {
  console.log(columns.map(([name, width], i) => cell(name, width, i > 0)).join(' '));
  console.log(columns.map(([, width]) => rule(width)).join(' '));
  for (const row of rows) {
    console.log(row.map((text, i) => cell(text, columns[i]![1], i > 0)).join(' '));
  }
}

const runsA = Number(process.argv[2] ?? 200);
const runsB = Number(process.argv[3] ?? 100);
const runsC = Number(process.argv[4] ?? 100);
const JOBS_B = 10;
const JOBS_C = 5;

console.log(
  `contract ${money(rules.job.contract)}`
  + ` · build ${money(rules.job.contract * rules.job.buildCostShare)}`
  + ` (${(rules.job.buildCostShare * 100).toFixed(0)}%)`
  + ` · margin before objections ${pct(1 - rules.job.buildCostShare)}`
  + ` · defect ${(rules.defects.chance * 100).toFixed(0)}% x${rules.defects.costMultiple}`
  + ` · trust ${rules.trust.appealFail} on a lost appeal, +${rules.trust.completedInTime} on handover`
  + `\nsubcontractor paid ${rules.time.firstJob.paySec}s after a stage on the first job,`
  + ` ${rules.time.laterJobs.paySec / 3600}h after on the rest`
  + ` · one stage ${money(stageCost(rules.job.contract))}`
  + ` · contract +10% from trust ${(rules.trust.contractByTrust[1]?.maxTrust ?? 0) + 1}`,
);

// --- A. one job, measured on the second -------------------------------------

console.log(
  `\nA. one job, ${runsA} runs`
  + ` (the second job: real clock, carrying the first job's defect claims)\n`,
);

const columnsA: [string, number][] = [
  ['way of playing', 20],
  ['profit', 9],
  ['worst', 9],
  ['best', 9],
  ['cards', 7],
  ['fix', 10],
  ['accepted', 10],
  ['defects', 10],
  ['late fee', 10],
  ['trust', 7],
];

const rowsA: string[][] = [];
for (const style of STYLES) {
  const results: JobResult[] = [];
  for (let run = 0; run < runsA; run += 1) {
    const rng = createRng(run + 1);
    const first = playJob(createCompany(), style.id, rng);
    const second = playJob(nextJob(first.state), style.id, rng);
    results.push(second.result);
  }
  const shares = results.map((result) => result.share);
  rowsA.push([
    style.label,
    pct(mean(shares)),
    pct(Math.min(...shares)),
    pct(Math.max(...shares)),
    mean(results.map((r) => r.cards)).toFixed(1),
    money(mean(results.map((r) => r.fixSpent))),
    money(mean(results.map((r) => r.cut))),
    money(mean(results.map((r) => r.defectSpent))),
    money(mean(results.map((r) => r.lateFee))),
    mean(results.map((r) => r.trustAfter)).toFixed(0),
  ]);
}
table(columnsA, rowsA);

// --- B. ten jobs in a row ---------------------------------------------------

console.log(
  `\nB. ${JOBS_B} jobs in a row, ${runsB} runs`
  + ` (client trust carries over; profit is jobs 2-${JOBS_B})\n`,
);

const columnsB: [string, number][] = [
  ['way of playing', 20],
  ['profit', 9],
  ['worst job', 10],
  ['best job', 10],
  ['worst run', 10],
  ['cash after 10', 14],
  ['contract', 10],
  ['trust after', 12],
  ['+10% at job', 12],
  ['stalls/run', 11],
  ['stalled', 10],
  ['forced', 8],
  ['flat broke', 11],
];

/** Hours and minutes, for a figure that can run to a working day. */
function spell(sec: number): string {
  if (sec < 1) return '0';
  const minutes = Math.round(sec / 60);
  if (minutes < 60) return `${minutes}m`;
  return `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, '0')}`;
}

const rowsB: string[][] = [];
for (const style of STYLES) {
  const everyShare: number[] = [];
  const runMeans: number[] = [];
  const finalCash: number[] = [];
  const finalTrust: number[] = [];
  const contracts: number[] = [];
  const stallsPerRun: number[] = [];
  const stalledPerRun: number[] = [];
  // Order 017 §2: which job the client first offers a tenth more for, or
  // nothing at all if the trust never got there inside ten.
  const rewardAt: number[] = [];
  let neverRewarded = 0;
  let forcedJobs = 0;
  let cancelledJobs = 0;
  let jobsPlayed = 0;
  let unpaidJobs = 0;
  let brokeRuns = 0;

  for (let run = 0; run < runsB; run += 1) {
    const rng = createRng(100000 + run);
    let offered = createCompany();
    const mine: number[] = [];
    let broke = false;
    let stalls = 0;
    let stalled = 0;
    let firstReward = 0;
    for (let jobNo = 1; jobNo <= JOBS_B; jobNo += 1) {
      if (firstReward === 0 && offered.contract > rules.job.contract) firstReward = jobNo;
      const played = playJob(offered, style.id, rng);
      if (played.result.brokeFlat) broke = true;
      jobsPlayed += 1;
      if (played.result.forced) forcedJobs += 1;
      if (played.result.cancelled) cancelledJobs += 1;
      if (played.result.unpaid > 0) unpaidJobs += 1;
      stalls += played.result.stalls;
      stalled += played.result.stalledSec;
      contracts.push(played.result.contract);
      if (jobNo > 1) {
        mine.push(played.result.share);
        everyShare.push(played.result.share);
      }
      if (jobNo === JOBS_B) {
        finalCash.push(played.state.cash);
        finalTrust.push(played.state.trust);
      }
      offered = nextJob(played.state);
    }
    runMeans.push(mean(mine));
    stallsPerRun.push(stalls);
    stalledPerRun.push(stalled);
    if (firstReward > 0) rewardAt.push(firstReward);
    else neverRewarded += 1;
    if (broke) brokeRuns += 1;
  }

  rowsB.push([
    style.label,
    pct(mean(everyShare)),
    pct(Math.min(...everyShare)),
    pct(Math.max(...everyShare)),
    pct(Math.min(...runMeans)),
    money(mean(finalCash)),
    money(mean(contracts)),
    mean(finalTrust).toFixed(0),
    rewardAt.length === 0
      ? 'never'
      : `${mean(rewardAt).toFixed(1)}${neverRewarded > 0 ? ` (${neverRewarded}% never)` : ''}`,
    mean(stallsPerRun).toFixed(2),
    spell(mean(stalledPerRun)),
    `${Math.round((forcedJobs / Math.max(jobsPlayed, 1)) * 100)}%`
      + (cancelledJobs > 0 ? ` +${Math.round((cancelledJobs / Math.max(jobsPlayed, 1)) * 100)}%c` : ''),
    `${Math.round((brokeRuns / runsB) * 100)}%`,
  ]);
  if (unpaidJobs > 0) {
    console.log(
      `  (${style.label}: ${unpaidJobs} of ${jobsPlayed} jobs settled with a`
      + ' subcontractor still unpaid)',
    );
  }
}
table(columnsB, rowsB);
console.log(
  '\nforced: the client ended the job at the fee cap. "+Nc" of those were'
  + ' terminations rather than handovers (order 017 §3-1).',
);

// --- C. the floor -----------------------------------------------------------

console.log(
  `\nC. the floor: ${JOBS_C} jobs from less than one stage cost, ${runsC} seeds`
  + ` (order 017 §1-9; recovered means holding one stage cost or more at the end)\n`,
);

const columnsC: [string, number][] = [
  ['way of playing', 20],
  ['start cash', 12],
  ['cash after 5', 14],
  ['median', 12],
  ['still down', 12],
];

const rowsC: string[][] = [];
for (const style of STYLES) {
  for (const startCash of [0, stageCost(rules.job.contract) - 1]) {
    const ends: number[] = [];
    let down = 0;
    for (let run = 0; run < runsC; run += 1) {
      const rng = createRng(200000 + run);
      // A second job, so the slow clock and the four-hour payment date are in
      // force: the first job's two minutes is the tutorial, not the game.
      let offered = nextJob({ ...createCompany(), phase: 'settled', cash: startCash });
      for (let jobNo = 1; jobNo <= JOBS_C; jobNo += 1) {
        offered = nextJob(playJob(offered, style.id, rng).state);
      }
      ends.push(offered.cash);
      if (offered.cash < stageCost(offered.contract)) down += 1;
    }
    const sorted = [...ends].sort((a, b) => a - b);
    rowsC.push([
      style.label,
      money(startCash),
      money(mean(ends)),
      money(sorted[Math.floor(sorted.length / 2)] ?? 0),
      `${Math.round((down / runsC) * 100)}%`,
    ]);
  }
}
table(columnsC, rowsC);

console.log(
  '\nTargets (order 015 §3-6): played well +15~20% · fix everything +10~15%'
  + ' · accept everything +5~10% · always explain below played well · walk away -10~0%',
);
