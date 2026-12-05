// src/site - the rules of one named house job. Order 014 §4.
//
// Pure: no DOM, no canvas, no clock, no storage. The screen calls in, the save
// layer serialises what comes out, and neither of them works a figure out for
// itself.

export * from './types';
export { createRng, type Rng } from './rng';
export { rules, cardTemplates, stageIds, stageIdAt, templatesForStage, templateById } from './data';
export {
  act,
  advance,
  canAct,
  cardsForStage,
  createCompany,
  deadlineLeft,
  deadlineRatio,
  heldBy,
  heldTotal,
  nextJob,
  profit,
  retentionShare,
  retentionTotal,
  showsFirstCardNote,
  spentTotal,
  stageCost,
  stageCount,
  stageIdOf,
  stageProgress,
  startJob,
  waivedDefects,
} from './job';
