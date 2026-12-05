// src/site - the rules of one named house job. Orders 014 §4 and 015 §3.
//
// Pure: no DOM, no canvas, no clock, no storage. The screen calls in, the save
// layer serialises what comes out, and neither of them works a figure out for
// itself.

export * from './types';
export { createRng, type Rng } from './rng';
export {
  rules,
  cardTemplates,
  stageIds,
  stageIdAt,
  templatesForStage,
  templatesForStageOfKind,
  templateById,
  clockFor,
  type JobClock,
  type CardCountBand,
  type JobRules,
} from './data';
export {
  act,
  advance,
  biggestLoss,
  canAct,
  cardsForStage,
  createCompany,
  cutCauses,
  deadlineLeft,
  deadlineLeftRatio,
  deadlineSecOf,
  defectCauses,
  defectWindowSec,
  fixCauses,
  heldBy,
  heldTotal,
  isAwaiting,
  lateFee,
  lateWindowSecOf,
  nextJob,
  overrunSec,
  profit,
  profitShare,
  retentionShare,
  retentionTotal,
  showsFirstCardNote,
  spentTotal,
  stageCost,
  stageCount,
  stageIdOf,
  stageProgress,
  stageSecOf,
  startJob,
  waivedDefects,
} from './job';
