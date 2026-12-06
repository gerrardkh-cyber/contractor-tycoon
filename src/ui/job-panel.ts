// The panel under the site: the money, where the build has got to, and
// whichever of the three things the job has to say right now - the offer, the
// approvals tray, or the final account. Order 014 §3.
//
// Order 015 §1-2 put the completion line in from the very first second, before
// there is anything to say about it, so that it never appears later and shoves
// the cards down the screen. Its text changes; its place never does.

import { button, el, setAttr, setBar, setText, toggleClass } from './dom';
import { duration, money, percent, percentSigned } from './format';
import { createAccount } from './job-account';
import { createTray } from './job-tray';
import { strings } from './strings';
import { theme } from './theme';
import {
  contractAdjustShare,
  deadlineLeft,
  deadlineLeftRatio,
  heldTotal,
  isAwaiting,
  isStalled,
  lateFee,
  overrunSec,
  owedDueInSec,
  owedTotal,
  retentionShare,
  showsFirstCardNote,
  showsStallNote,
  stageCount,
  stageIdOf,
  stageProgress,
  type CardAction,
  type JobState,
} from '../site';

export interface Panel {
  readonly node: HTMLElement;
  sync(state: JobState, held: boolean): void;
  reject(uid: number): void;
}

/** Order 017 §1-5: what the sign over the picture says, or nothing. */
export function stallSign(state: JobState): string | null {
  return isStalled(state) ? strings.job.stall.stopped : null;
}

export interface PanelHandlers {
  onStart(): void;
  onAct(uid: number, action: CardAction): void;
  onNext(): void;
}

interface Figure {
  readonly node: HTMLElement;
  readonly label: HTMLElement;
  readonly value: HTMLElement;
}

function figure(valueClass?: string): Figure {
  const label = el('span', { class: 'job-figure-label' });
  const value = el('span', {
    class: valueClass ? `job-figure-value ${valueClass}` : 'job-figure-value',
  });
  return { node: el('div', { class: 'job-figure' }, [label, value]), label, value };
}

export function createPanel(handlers: PanelHandlers): Panel {
  // Money, across the top. Order 014 §3-2.
  const cash = figure();
  const received = figure('is-good');
  const held = figure('is-warn');
  // Order 017 §1-6: under the three figures, what the people on site are
  // owed and how long there is to find it. Its place is kept whether or not
  // anything is owed, so it never appears and shoves the panel down (order
  // 015 §1-2 asks that of every line down here).
  const owed = el('p', { class: 'job-owed' });
  const money_ = el('div', { class: 'job-money' }, [
    el('div', { class: 'job-money-figures' }, [cash.node, received.node, held.node]),
    owed,
  ]);

  // Where the build is, and what the client thinks of us. Order 014 §3-2, §8.
  const stageCountNode = el('span', { class: 'iso-count' });
  const stageName = el('span', { class: 'iso-name' });
  const trustLabel = el('span', { class: 'job-trust-label' });
  const trustValue = el('span', { class: 'job-trust-value' });
  const head = el('div', { class: 'iso-head' }, [
    stageCountNode,
    stageName,
    el('span', { class: 'job-trust' }, [trustLabel, trustValue]),
  ]);

  const fill = el('div', { class: 'iso-bar-fill' });
  const bar = el('div', {
    class: 'iso-bar',
    role: 'progressbar',
    'aria-valuemin': 0,
    'aria-valuemax': 100,
  }, [fill]);

  // Order 015 §1-2 and §3-4. One line, always the same height, which says in
  // turn: how long there is, then how far over, then what that is costing.
  const deadline = el('p', { class: 'job-deadline' });
  const hint = el('p', { class: 'job-hint' });

  // The offer, before anything has started. Order 014 §1-1.
  const offerTag = el('span', { class: 'job-offer-tag' });
  const offerHouse = el('h2', { class: 'job-offer-house' });
  const offerContractLabel = el('span', { class: 'job-figure-label' });
  const offerContractValue = el('span', { class: 'job-offer-contract' });
  const offerTerms = el('p', { class: 'job-offer-terms' });
  // Order 016 §3-2: why this contract is worth what it is worth.
  const offerTrust = el('p', { class: 'job-offer-trust' });
  const start = button('', () => handlers.onStart(), { class: 'iso-start' });
  const offer = el('section', { class: 'job-offer' }, [
    offerTag,
    offerHouse,
    el('div', { class: 'job-offer-money' }, [offerContractLabel, offerContractValue]),
    offerTrust,
    offerTerms,
    start,
  ]);

  const tray = createTray(handlers.onAct);
  const account = createAccount(handlers.onNext);

  const node = el('div', { class: 'iso-panel' }, [
    el('div', { class: 'iso-panel-inner' }, [
      money_,
      head,
      bar,
      deadline,
      hint,
      offer,
      tray.node,
      account.node,
    ]),
  ]);

  return {
    node,

    sync(state: JobState, layoutHeld: boolean): void {
      const words = strings.job;

      setText(cash.label, words.money.cash);
      setText(cash.value, money(state.cash));
      setText(received.label, words.money.received);
      setText(received.value, money(state.received));
      setText(held.label, words.money.held);
      setText(held.value, money(heldTotal(state)));

      // Order 017 §1-6. Past its date the line says so rather than counting
      // into the negative, because by then the sign over the picture and the
      // one line of guidance are both saying what to do about it.
      const owedNow = owedTotal(state);
      const owedIn = owedDueInSec(state);
      if (owedNow > 0) {
        setText(
          owed,
          owedIn !== null && owedIn > 0
            ? words.money.owed(money(owedNow), duration(owedIn))
            : words.money.owedLate(money(owedNow)),
        );
      }
      toggleClass(owed, 'is-hidden', owedNow <= 0);
      toggleClass(owed, 'is-urgent', owedNow > 0 && owedIn !== null && owedIn <= 0);

      const stageName_ = strings.iso.stages[stageIdOf(state)];
      setText(stageCountNode, strings.iso.stageCount(state.stage + 1, stageCount()));
      setText(stageName, state.phase === 'offered' ? words.offer.jobNo(state.jobNo) : stageName_);
      setText(trustLabel, words.trust);
      setText(trustValue, String(state.trust));

      const ratio = stageProgress(state);
      setBar(bar, ratio);
      setAttr(bar, 'aria-valuenow', String(Math.round(ratio * 100)));
      setAttr(bar, 'aria-label', strings.iso.progress);

      // The completion line. Order 015 §3-4: once the date has gone by, the
      // fee is what this line is for, and it climbs in front of the player -
      // including whatever ran up while the tab was shut.
      const left = deadlineLeft(state);
      const over = overrunSec(state);
      const fee = lateFee(state);
      if (left !== null) {
        if (over > 0) {
          setText(deadline, `${words.completion.lateFee(money(fee))} · ${words.completion.overdue(duration(over))}`);
        } else if (isAwaiting(state)) {
          setText(deadline, `${words.completion.awaiting} · ${words.completion.due(duration(left))}`);
        } else {
          setText(deadline, words.completion.due(duration(left)));
        }
      }
      toggleClass(deadline, 'is-late', over > 0);
      toggleClass(deadline, 'is-urgent', over <= 0 && deadlineLeftRatio(state) <= theme.motion.deadlineWarnRatio);

      // The one line of teaching the panel has room for. Two things ask for
      // it: order 014 §3-5, the first card a player ever sees, and order 017
      // §1-6, the first time the site is ever left standing. The second is
      // the more urgent, because the player is being asked to do something
      // about it. Either way it is a whole line, so it waits for the hand to
      // come off the screen (order 015 §1-1).
      if (!layoutHeld) {
        const stallNote = showsStallNote(state);
        const cardNote = !stallNote && showsFirstCardNote(state);
        setText(hint, stallNote ? words.stall.note : words.tray.hint);
        toggleClass(hint, 'is-hidden', !stallNote && !cardNote);
        toggleClass(hint, 'is-urgent', stallNote);
      }

      const phase = state.phase;
      toggleClass(offer, 'is-hidden', phase !== 'offered');
      toggleClass(tray.node, 'is-hidden', phase !== 'building' && phase !== 'awaiting');
      toggleClass(account.node, 'is-hidden', phase !== 'settled');
      toggleClass(head, 'is-hidden', phase === 'settled');
      toggleClass(bar, 'is-hidden', phase === 'settled');
      // §1-2 wants this line's place taken from the beginning. Before work
      // starts it is already there, reading the date out of the contract.
      toggleClass(deadline, 'is-hidden', phase === 'settled');

      if (phase === 'offered') {
        setText(offerTag, words.offer.tag);
        setText(offerHouse, words.offer.house);
        setText(offerContractLabel, words.offer.contract);
        setText(offerContractValue, money(state.contract));
        // Order 016 §3-2. The middle band moves nothing, and says so.
        const adjust = contractAdjustShare(state);
        setText(
          offerTrust,
          words.offer.trustReason(
            state.trust,
            adjust === 0 ? words.offer.trustSame : percentSigned(adjust, 0),
          ),
        );
        toggleClass(offerTrust, 'is-good', adjust > 0);
        toggleClass(offerTrust, 'is-bad', adjust < 0);
        setText(offerTerms, words.offer.terms(stageCount(), percent(retentionShare())));
        setText(start, words.offer.start);
      } else if (phase === 'settled') {
        account.sync(state);
      } else {
        tray.sync(state, layoutHeld);
      }
    },

    reject(uid: number): void {
      tray.reject(uid);
    },
  };
}
