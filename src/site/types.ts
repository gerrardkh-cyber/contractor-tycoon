// The shape of one named house job. Orders 014 §1, 015 §3 and 017 §1.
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
 *   building - the five stages are being worked, one after another. Order 017
 *              §1: starting one costs nothing. What stops the work is the
 *              other end of the money - a subcontractor who has not been paid
 *              by the date it was promised downs tools until it is.
 *   awaiting - every stage is built, and the tray is not empty, so the house
 *              is not handed over yet. Order 015 §3-4. The clock runs on, and
 *              past the completion date it costs money to stand here.
 *   settled  - handed over. The final account is on screen and the job is over.
 */
export type Phase = 'offered' | 'building' | 'awaiting' | 'settled';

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

/**
 * What one stage end claimed, and what became of it.
 *
 * Order 015 §3-4 took away the one way a claim could come to nothing: there is
 * no forfeit any more, so a claim is either unpaid yet or paid.
 */
export interface Claim {
  readonly stage: number;
  /** The whole claim: a fifth of the contract. */
  readonly amount: number;
  /** Held back until the house is handed over. */
  readonly retention: number;
  /** The part payable now, before anything is accepted off it. */
  readonly progress: number;
  /** Taken off this claim by accepting cards against it. */
  readonly cut: number;
  readonly paid: boolean;
}

/**
 * A card that has left the tray, and what the answer cost.
 *
 * Order 015 §2-2: the settlement screen opens these up, so the cause and the
 * figure have to travel together.
 */
export interface SettledCard {
  readonly templateId: string;
  readonly kind: CardKind;
  readonly stage: number;
  readonly action: CardAction;
  /** What this answer cost: the correction, or the cut signed away. */
  readonly amount: number;
  /** Order 015 §3-3: a valid fault let go, which a defect claim can follow. */
  readonly waived: boolean;
}

/** A defect claim the client is going to make, and when. Order 015 §3-3. */
export interface PendingDefect {
  readonly templateId: string;
  readonly amount: number;
  /** Seconds of the next job still to run before it falls due. */
  readonly dueInSec: number;
}

/** A defect claim already paid, kept for the settlement screen. */
export interface DefectCharge {
  readonly templateId: string;
  readonly amount: number;
}

/**
 * One stage's work, done and not paid for yet. Order 017 §1-2.
 *
 * This is the whole of the game's subject in one record: the people who built
 * the stage are owed for it from the moment it is finished, and the client is
 * not going to pay for it until it has finished finding fault with it. Which
 * of those two happens first is what the player is really playing.
 */
export interface Payable {
  /** The stage that was built, as an index: the claim of the same index pays it. */
  readonly stage: number;
  readonly amount: number;
  /** Seconds on this job's clock by which it has to be paid. Order 017 §1-4. */
  readonly dueAtSec: number;
}

export interface JobState {
  /** How many jobs this company has taken, this one included. */
  readonly jobNo: number;
  readonly phase: Phase;
  readonly cash: number;
  /** The client's trust, 0 to 100. Order 015 §3-1: it sets the card count. */
  readonly trust: number;
  readonly contract: number;

  /** Which stage is being worked, as an index into the stage list. */
  readonly stage: number;
  readonly stageElapsedSec: number;
  /** Seconds since work started, which the completion date is read against. */
  readonly elapsedSec: number;

  /**
   * Order 017 §1-2: every stage built and not yet paid for, oldest first.
   * Each is paid out of its own stage's claim when that lands (§1-3), or out
   * of cash when its date comes round, whichever happens first (§1-4).
   */
  readonly payables: readonly Payable[];
  /**
   * Order 017 §1-5: a payment went past its date with no cash to meet it, so
   * the subcontractor has stopped work. It starts again by itself the moment
   * the money is there; nothing is owed as a debt and no cash goes negative.
   */
  readonly stopped: boolean;
  /** How many times this job has stood still for want of cash. */
  readonly stallCount: number;
  /** Seconds this job spent standing still. The completion date ran on. */
  readonly stalledSec: number;
  /** Stalls in this company's earlier jobs, so the one word of warning (§1-6) is said once. */
  readonly stallsBefore: number;

  readonly cards: readonly Card[];
  readonly claims: readonly Claim[];
  readonly settled: readonly SettledCard[];

  /** Paid to the subcontractors, stage by stage. Order 017 §1-7. */
  readonly buildSpent: number;
  /** Cash spent putting objections right. */
  readonly fixSpent: number;
  /** Cash taken by defect claims from earlier jobs. Order 015 §3-3. */
  readonly defectSpent: number;
  /** Money actually banked: progress payments and, at handover, the retention. */
  readonly received: number;
  /** Money signed away by accepting objections. */
  readonly cut: number;

  /** The fee for a late handover, settled at handover. Order 015 §3-4. */
  readonly lateFeePaid: number;
  /**
   * Order 016 §2: the fee reached its cap and the client closed the job out
   * itself, accepting whatever was still in the tray. No job can hang for ever.
   *
   * Order 017 §3-1 split that in two by what was standing on the site at the
   * time, which the claim list already says: with all five stages built it is
   * a handover the client took for itself, and with stages still unbuilt it is
   * the contract torn up. Nothing is stored twice to tell them apart.
   */
  readonly forcedHandover: boolean;
  /** The last card to leave the tray when the handover was already late. */
  readonly lateCauseTemplateId: string | null;

  /** Claims from an earlier job, counting down through this one. */
  readonly defectsDue: readonly PendingDefect[];
  /** Claims raised against this job, handed to the next one. */
  readonly defectsRaised: readonly PendingDefect[];
  /** Claims that fell due during this job, with their cause. */
  readonly defectCharges: readonly DefectCharge[];

  readonly nextCardUid: number;
}

/** What an answer to a card did, for the screen to play back. Order 014 §3-4. */
export interface ActionResult {
  readonly state: JobState;
  /** Set only when the answer was an appeal, and says whether it carried. */
  readonly appeal: { readonly uid: number; readonly won: boolean } | null;
}

/** One line of the settlement screen's cause list. Order 015 §2-2. */
export interface Cause {
  readonly templateId: string;
  readonly amount: number;
}

/** What cost this job the most. Order 015 §2-4. */
export type LossKind = 'cut' | 'fix' | 'defect' | 'late';

export interface BiggestLoss {
  readonly kind: LossKind;
  /** null for the late fee, which is not any one card's doing. */
  readonly templateId: string | null;
  readonly amount: number;
}
