// The approvals tray: the objections the client has raised, and the three
// answers to each. Order 014 §3-3 and §3-4.
//
// No rule is worked out here. What a card costs, what it is holding and
// whether an answer is open to the player all come from src/site; this file
// turns them into a row of buttons and plays back what happened.
//
// One thing is deliberately missing from the screen: what kind of objection a
// card is. The player has only the wording to go on, which is the game.

import { button, el, setAttr, setText, toggleClass } from './dom';
import { money } from './format';
import { language, strings } from './strings';
import { theme } from './theme';
import {
  canAct,
  heldBy,
  rules,
  stageIdAt,
  templateById,
  type Card,
  type CardAction,
  type JobState,
} from '../site';

export interface Tray {
  readonly node: HTMLElement;
  sync(state: JobState): void;
  /** Plays the client's refusal on one card. */
  reject(uid: number): void;
}

interface CardView {
  node: HTMLElement;
  text: HTMLElement;
  held: HTMLElement;
  stage: HTMLElement;
  actions: HTMLElement;
  fixing: HTMLElement;
  fix: HTMLButtonElement;
  fixCost: HTMLElement;
  appeal: HTMLButtonElement;
  accept: HTMLButtonElement;
  acceptCut: HTMLElement;
  stamp: HTMLElement;
  leaving: boolean;
}

function wordingOf(card: Card): string {
  const template = templateById(card.templateId);
  if (!template) return '';
  return language() === 'ko' ? template.text.ko : template.text.en;
}

function stageNameOf(card: Card): string {
  return strings.iso.stages[stageIdAt(card.stage)];
}

export function createTray(onAct: (uid: number, action: CardAction) => void): Tray {
  const list = el('div', { class: 'job-cards' });
  const empty = el('p', { class: 'job-empty' });
  const node = el('section', { class: 'job-tray' }, [
    el('h2', { class: 'job-section-title' }),
    list,
    empty,
  ]);

  const views = new Map<number, CardView>();

  function build(card: Card): CardView {
    const text = el('p', { class: 'job-card-text' });
    const stage = el('span', { class: 'job-card-stage' });
    const held = el('span', { class: 'job-card-held' });

    const fixCost = el('span', { class: 'job-action-note' });
    const fix = button(
      el('span', { class: 'job-action-inner' }, [el('span', { class: 'job-action-label' }), fixCost]),
      () => onAct(card.uid, 'fix'),
      { class: 'job-action job-action-fix' },
    );
    const appeal = button(
      el('span', { class: 'job-action-inner' }, [
        el('span', { class: 'job-action-label' }),
        el('span', { class: 'job-action-note' }),
      ]),
      () => onAct(card.uid, 'appeal'),
      { class: 'job-action job-action-appeal' },
    );
    const acceptCut = el('span', { class: 'job-action-note' });
    const accept = button(
      el('span', { class: 'job-action-inner' }, [el('span', { class: 'job-action-label' }), acceptCut]),
      () => onAct(card.uid, 'accept'),
      { class: 'job-action job-action-accept' },
    );

    const actions = el('div', { class: 'job-actions' }, [fix, appeal, accept]);
    const fixing = el('p', { class: 'job-fixing' });
    const stamp = el('span', { class: 'job-stamp', 'aria-hidden': 'true' });

    const view: CardView = {
      node: el('article', { class: 'job-card' }, [
        text,
        el('div', { class: 'job-card-meta' }, [stage, held]),
        actions,
        fixing,
        stamp,
      ]),
      text,
      held,
      stage,
      actions,
      fixing,
      fix,
      fixCost,
      appeal,
      accept,
      acceptCut,
      stamp,
      leaving: false,
    };
    return view;
  }

  function update(view: CardView, state: JobState, card: Card): void {
    setText(view.text, wordingOf(card));
    setText(view.stage, strings.job.tray.held(stageNameOf(card)));
    setText(view.held, strings.job.tray.holding(money(heldBy(state, card))));

    const fixing = card.fixingLeftSec !== null;
    toggleClass(view.node, 'is-fixing', fixing);
    if (fixing) {
      setText(view.fixing, strings.job.tray.fixing(Math.ceil(card.fixingLeftSec ?? 0)));
    }

    const label = (node: HTMLElement, value: string): void => {
      const span = node.querySelector('.job-action-label');
      setText(span, value);
    };
    label(view.fix, strings.job.tray.fix);
    label(view.appeal, strings.job.tray.appeal);
    label(view.accept, strings.job.tray.accept);
    setText(view.fixCost, strings.job.tray.fixCost(money(card.fixCost), rules.cards.fixSec));
    setText(view.acceptCut, strings.job.tray.acceptCut(money(card.acceptCut)));

    const canFix = canAct(state, card, 'fix');
    const canAppeal = canAct(state, card, 'appeal');
    view.fix.disabled = !canFix;
    view.appeal.disabled = !canAppeal;
    view.accept.disabled = !canAct(state, card, 'accept');
    setAttr(view.fix, 'title', canFix || fixing ? '' : strings.job.tray.noCash);
    setAttr(view.appeal, 'title', canAppeal || fixing ? '' : strings.job.tray.appealSpent);
    setText(view.stamp, strings.job.tray.rejected);
  }

  /** A card that has gone slides out, so the tray never blinks a row away. */
  function retire(uid: number, view: CardView): void {
    view.leaving = true;
    view.node.classList.add('is-gone');
    setTimeout(() => {
      view.node.remove();
      views.delete(uid);
    }, theme.motion.motionEnabled ? theme.job.cardOutMs : 0);
  }

  return {
    node,

    sync(state: JobState): void {
      setText(node.firstElementChild, strings.job.tray.title);

      const open = new Set<number>();
      for (const card of state.cards) {
        open.add(card.uid);
        let view = views.get(card.uid);
        if (!view) {
          view = build(card);
          views.set(card.uid, view);
          list.append(view.node);
        }
        update(view, state, card);
      }

      for (const [uid, view] of views) {
        if (!open.has(uid) && !view.leaving) retire(uid, view);
      }

      const showing = state.cards.length > 0;
      setText(empty, strings.job.tray.empty);
      toggleClass(empty, 'is-hidden', showing);
    },

    reject(uid: number): void {
      const view = views.get(uid);
      if (!view) return;
      view.stamp.classList.add('is-stamped');
      setTimeout(
        () => view.stamp.classList.remove('is-stamped'),
        theme.job.stampInMs + theme.job.stampHoldMs,
      );
    },
  };
}
