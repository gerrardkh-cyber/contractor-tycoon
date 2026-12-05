// Order 014 §4: two hundred jobs, played four ways.
//
// The four ways are the ones a player might actually fall into on the first
// day - leave the tray alone, accept everything, put everything right, argue
// with everything - and the table says what each of them is worth. Nothing
// here is a rule: it calls the same src/site the game calls, with the same
// seeded roll, so a figure in this table is a figure the game would pay.
//
//     npx vite-node tools/job-sim.ts [runs]

import {
  act,
  advance,
  canAct,
  createCompany,
  createRng,
  profit,
  rules,
  spentTotal,
  startJob,
  waivedDefects,
  type CardAction,
  type JobState,
} from '../src/site';

type Way = 'nothing' | 'accept' | 'fix' | 'appeal';

const WAYS: { id: Way; label: string; action: CardAction | null }[] = [
  { id: 'nothing', label: 'leave the tray alone', action: null },
  { id: 'accept', label: 'accept everything', action: 'accept' },
  { id: 'fix', label: 'put everything right', action: 'fix' },
  { id: 'appeal', label: 'argue with everything', action: 'appeal' },
];

/** A second at a time, which is what a watched game does. */
const STEP_SEC = 1;
/** Long enough for five stages and the closeout, with room to spare. */
const MAX_STEPS = 2000;

interface Outcome {
  received: number;
  cut: number;
  lost: number;
  spent: number;
  profit: number;
  trust: number;
  clearedInTime: boolean;
  waived: number;
}

function play(seed: number, action: CardAction | null): Outcome {
  const rng = createRng(seed);
  let state: JobState = startJob(createCompany());

  for (let step = 0; step < MAX_STEPS && state.phase !== 'settled'; step += 1) {
    state = advance(state, STEP_SEC, rng);
    if (action === null) continue;

    // Answer everything answerable, in the order it arrived, the way a player
    // committed to one habit would.
    for (const card of [...state.cards]) {
      if (state.phase === 'settled') break;
      if (!canAct(state, card, action)) continue;
      state = act(state, card.uid, action, rng).state;
    }
  }

  return {
    received: state.received,
    cut: state.cut,
    lost: state.lost,
    spent: spentTotal(state),
    profit: profit(state),
    trust: state.trust,
    clearedInTime: state.lost === 0,
    waived: waivedDefects(state).length,
  };
}

function mean(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / Math.max(values.length, 1);
}

function money(value: number): string {
  const rounded = Math.round(value);
  const sign = rounded < 0 ? '-' : '';
  return `${sign}$${Math.abs(rounded).toLocaleString('en-US')}`;
}

function cell(text: string, width: number, right = false): string {
  return right ? text.padStart(width) : text.padEnd(width);
}

const runs = Number(process.argv[2] ?? 200);
const seeds = Array.from({ length: runs }, (_, index) => index + 1);

console.log(
  `${runs} jobs a way, contract ${money(rules.job.contract)}, `
  + `cost to build ${money(rules.job.contract * rules.job.buildCostShare)}\n`,
);

const columns: [string, number][] = [
  ['way', 22],
  ['profit', 12],
  ['collected', 12],
  ['signed away', 13],
  ['never paid', 12],
  ['spent', 11],
  ['cleared', 9],
  ['trust', 7],
  ['defects', 8],
];

console.log(columns.map(([name, width], i) => cell(name, width, i > 0)).join(' '));
console.log(columns.map(([, width]) => '-'.repeat(width)).join(' '));

for (const way of WAYS) {
  const outcomes = seeds.map((seed) => play(seed, way.action));
  const cleared = outcomes.filter((outcome) => outcome.clearedInTime).length;
  console.log([
    cell(way.label, 22),
    cell(money(mean(outcomes.map((o) => o.profit))), 12, true),
    cell(money(mean(outcomes.map((o) => o.received))), 12, true),
    cell(money(mean(outcomes.map((o) => o.cut))), 13, true),
    cell(money(mean(outcomes.map((o) => o.lost))), 12, true),
    cell(money(mean(outcomes.map((o) => o.spent))), 11, true),
    cell(`${Math.round((cleared / runs) * 100)}%`, 9, true),
    cell(mean(outcomes.map((o) => o.trust)).toFixed(1), 7, true),
    cell(mean(outcomes.map((o) => o.waived)).toFixed(2), 8, true),
  ].join(' '));
}
