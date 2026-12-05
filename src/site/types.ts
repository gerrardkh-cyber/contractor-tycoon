// The shape of one named house job. Order 014 §1.
//
// Everything here is plain data: numbers, strings and arrays, and no methods,
// because the whole of it goes through JSON.stringify on its way into the
// browser's storage and comes back the same.

/** The five stages of the build, in the order they are worked. */
export type StageId = 'foundation' | 'framing' | 'dryIn' | 'exterior' | 'complete';

/**
 * What an objection really is, which the screen never shows: order 014 §3-3
 * is explicit that the player judges a card by its wording alone.
 *
 *   nitpick   - no substance at all, and it still holds the money.
 *   ambiguous - could be either; the client would not lose much by letting go.
 *   valid     - the contractor is in the wrong, and both sides know it.
 */
export type CardKind = 'nitpick' | 'ambiguous' | 'valid';

/** The three answers to a card. Order 014 §1-5. */
export type CardAction = 'fix' | 'appeal' | 'accept';

/**
 * Where the job is.
 *
 *   offered  - the client has named this contractor; nothing has started.
 *   building - the five stages are being worked, one after another.
 *   closeout - handover is done and the clock on the approvals tray is running.
 *   settled  - the final account is on screen and the job is over.
 */
export type Phase = 'offered' | 'building' | 'closeout' | 'settled';

/** One objection as the data file states it. */
export interface CardTemplate {
  readonly id: string;
  readonly kind: CardKind;
  /** 'any' shows up at any stage; a stage id only at that one. */
  readonly stage: StageId | 'any';
  readonly fixCostShare: number;
  readonly acceptCutShare: number;
  readonly text: { readonly en: string; readonly ko: string };
}

/** One objection sitting in the approvals tray. */
export interface Card {
  readonly uid: number;
  readonly templateId: string;
  readonly kind: CardKind;
  /** The stage whose claim this card is holding, as an index. */
  readonly stage: number;
  readonly fixCost: number;
  readonly acceptCut: number;
  /** Seconds left on a correction, or null when none is under way. */
  readonly fixingLeftSec: number | null;
  /** An appeal that failed cannot be made a second time. Order 014 §1-5. */
  readonly appealFailed: boolean;
}

/** What one stage end claimed, and what became of it. */
export interface Claim {
  readonly stage: number;
  /** The whole claim: a fifth of the contract. */
  readonly amount: number;
  /** Held back until the tray is clear at the end. */
  readonly retention: number;
  /** The part payable now, before anything is accepted off it. */
  readonly progress: number;
  /** Taken off this claim by accepting cards against it. */
  readonly cut: number;
  readonly paid: boolean;
  /** True once the deadline passed with this claim still held. */
  readonly lost: boolean;
}

/**
 * A card that has left the tray.
 *
 * Order 014 §7: a valid objection answered by appealing or accepting is a
 * defect that was never put right. It does nothing yet; the record is kept so
 * that the next order can charge for it.
 */
export interface SettledCard {
  readonly templateId: string;
  readonly kind: CardKind;
  readonly stage: number;
  readonly action: CardAction;
  readonly waived: boolean;
}

export interface JobState {
  /** How many jobs this company has taken, this one included. */
  readonly jobNo: number;
  readonly phase: Phase;
  readonly cash: number;
  /** The client's trust, 0 to 100. Order 014 §8: shown, and nothing else. */
  readonly trust: number;
  readonly contract: number;

  /** Which stage is being worked, as an index into the stage list. */
  readonly stage: number;
  readonly stageElapsedSec: number;
  /** Seconds left to clear the tray once handover is done. */
  readonly deadlineLeftSec: number;

  readonly cards: readonly Card[];
  readonly claims: readonly Claim[];
  readonly settled: readonly SettledCard[];

  /** Construction cost paid out, stage by stage. */
  readonly buildSpent: number;
  /** Cash spent putting objections right. */
  readonly fixSpent: number;
  /** Money actually banked: progress payments and, at the end, the retention. */
  readonly received: number;
  /** Money signed away by accepting objections. */
  readonly cut: number;
  /** Money the deadline took: claims still held, and the retention with them. */
  readonly lost: number;

  readonly nextCardUid: number;
}

/** What an answer to a card did, for the screen to play back. Order 014 §3-4. */
export interface ActionResult {
  readonly state: JobState;
  /** Set only when the answer was an appeal, and says whether it carried. */
  readonly appeal: { readonly uid: number; readonly won: boolean } | null;
}
