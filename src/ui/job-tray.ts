// The approvals tray: the objections the client has raised, and the three
// answers to each. Order 014 §3-3 and §3-4.
//
// No rule is worked out here. What a card costs, what it is holding and
// whether an answer is open to the player all come from src/site; this file
// turns them into a row of buttons and plays back what happened.
//
// One thing is deliberately missing from the screen: what kind of objection a
// card is. The player has only the wording to go on, which is the game.
//
// Order 015 §1-1: while the layout is held, this tray adds no row and takes
// none away. A card that has been answered stays where it is, greyed and with
// its buttons dead, and leaves once the hand is off the screen - so the row
// under a thumb is still the row that was there when the thumb set off.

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
  sync(state: JobState, held: boolean): void;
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
  /** Answered, but kept on screen because the layout is held. */
  spent: boolean;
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
    // Order 015 §1-3: over the wording, which is the one part of the card the
    // player never has to press.
    const stamp = el('span', { class: 'job-stamp', 'aria-hidden': 'true' });

    return {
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
      spent: false,
    };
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
      setText(node.querySelector('.job-action-label'), value);
    };
    label(view.fix, strings.job.tray.fix);
    label(view.appeal, strings.job.tray.appeal);
    label(view.accept, strings.job.tray.accept);
    setText(view.fixCost, strings.job.tray.fixCost(money(card.fixCost), rules.time.fixSec));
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

  /**
   * Order 015 §1-1: answered, and the layout is held. The row keeps its place
   * and its height - only its opacity changes, which moves nothing - and its
   * buttons stop answering, so a late press lands on nothing rather than on
   * whatever took this row's place.
   */
  function markSpent(view: CardView): void {
    if (view.spent) return;
    view.spent = true;
    view.node.classList.add('is-spent');
    view.fix.disabled = true;
    view.appeal.disabled = true;
    view.accept.disabled = true;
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

    sync(state: JobState, held: boolean): void {
      setText(node.firstElementChild, strings.job.tray.title);

      const open = new Set<number>();
      for (const card of state.cards) {
        open.add(card.uid);
        let view = views.get(card.uid);
        if (!view) {
          // A new objection waits for the hand to come off the screen.
          if (held) continue;
          view = build(card);
          views.set(card.uid, view);
          list.append(view.node);
        }
        update(view, state, card);
      }

      for (const [uid, view] of views) {
        if (open.has(uid) || view.leaving) continue;
        if (held) markSpent(view);
        else retire(uid, view);
      }

      // The one line under the heading would move the cards if it came and
      // went while a thumb was on its way down.
      if (!held) {
        setText(empty, strings.job.tray.empty);
        toggleClass(empty, 'is-hidden', state.cards.length > 0);
      }
    },

    reject(uid: number): void {
      const view = views.get(uid);
      if (!view) return;
      view.stamp.classList.remove('is-fading');
      view.stamp.classList.add('is-stamped');
      // Order 015 §1-3: it fades rather than blinking off, and it never had
      // anything to do with where the buttons are.
      setTimeout(() => {
        view.stamp.classList.add('is-fading');
        setTimeout(
          () => {
            view.stamp.classList.remove('is-stamped');
            view.stamp.classList.remove('is-fading');
          },
          theme.motion.motionEnabled ? theme.job.stampOutMs : 0,
        );
      }, theme.motion.motionEnabled ? theme.job.stampInMs + theme.job.stampHoldMs : 0);
    },
  };
}
