// The panel under the site: the money, where the build has got to, and
// whichever of the three things the job has to say right now - the offer, the
// approvals tray, or the final account. Order 014 §3.

import { button, el, setAttr, setBar, setText, toggleClass } from './dom';
import { duration, money, percent } from './format';
import { createAccount } from './job-account';
import { createTray } from './job-tray';
import { strings } from './strings';
import { theme } from './theme';
import {
  deadlineLeft,
  deadlineRatio,
  heldTotal,
  retentionShare,
  showsFirstCardNote,
  stageCount,
  stageIdOf,
  stageProgress,
  type CardAction,
  type JobState,
} from '../site';

export interface Panel {
  readonly node: HTMLElement;
  sync(state: JobState): void;
  reject(uid: number): void;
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
  const money_ = el('div', { class: 'job-money' }, [cash.node, received.node, held.node]);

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

  const deadline = el('p', { class: 'job-deadline' });
  const hint = el('p', { class: 'job-hint' });

  // The offer, before anything has started. Order 014 §1-1.
  const offerTag = el('span', { class: 'job-offer-tag' });
  const offerHouse = el('h2', { class: 'job-offer-house' });
  const offerContractLabel = el('span', { class: 'job-figure-label' });
  const offerContractValue = el('span', { class: 'job-offer-contract' });
  const offerTerms = el('p', { class: 'job-offer-terms' });
  const start = button('', () => handlers.onStart(), { class: 'iso-start' });
  const offer = el('section', { class: 'job-offer' }, [
    offerTag,
    offerHouse,
    el('div', { class: 'job-offer-money' }, [offerContractLabel, offerContractValue]),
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

    sync(state: JobState): void {
      const words = strings.job;

      setText(cash.label, words.money.cash);
      setText(cash.value, money(state.cash));
      setText(received.label, words.money.received);
      setText(received.value, money(state.received));
      setText(held.label, words.money.held);
      setText(held.value, money(heldTotal(state)));

      const stageName_ = strings.iso.stages[stageIdOf(state)];
      setText(stageCountNode, strings.iso.stageCount(state.stage + 1, stageCount()));
      setText(stageName, state.phase === 'offered' ? words.offer.jobNo(state.jobNo) : stageName_);
      setText(trustLabel, words.trust);
      setText(trustValue, String(state.trust));

      const ratio = stageProgress(state);
      setBar(bar, ratio);
      setAttr(bar, 'aria-valuenow', String(Math.round(ratio * 100)));
      setAttr(bar, 'aria-label', strings.iso.progress);

      // The closeout clock, once the house is handed over. Order 014 §1-6.
      const left = deadlineLeft(state);
      const closeout = left !== null;
      toggleClass(deadline, 'is-hidden', !closeout);
      if (closeout) {
        setText(deadline, words.closeout.left(duration(left)));
        const share = deadlineRatio(state) ?? 1;
        toggleClass(deadline, 'is-urgent', share <= theme.motion.deadlineWarnRatio);
      }

      // Order 014 §3-5: said once, the first time a card ever lands.
      setText(hint, words.tray.hint);
      toggleClass(hint, 'is-hidden', !showsFirstCardNote(state));

      const phase = state.phase;
      toggleClass(offer, 'is-hidden', phase !== 'offered');
      toggleClass(tray.node, 'is-hidden', phase !== 'building' && phase !== 'closeout');
      toggleClass(account.node, 'is-hidden', phase !== 'settled');
      toggleClass(head, 'is-hidden', phase === 'settled');
      toggleClass(bar, 'is-hidden', phase === 'settled');

      if (phase === 'offered') {
        setText(offerTag, words.offer.tag);
        setText(offerHouse, words.offer.house);
        setText(offerContractLabel, words.offer.contract);
        setText(offerContractValue, money(state.contract));
        setText(offerTerms, words.offer.terms(stageCount(), percent(retentionShare())));
        setText(start, words.offer.start);
      } else if (phase === 'settled') {
        account.sync(state);
      } else {
        tray.sync(state);
      }
    },

    reject(uid: number): void {
      tray.reject(uid);
    },
  };
}
