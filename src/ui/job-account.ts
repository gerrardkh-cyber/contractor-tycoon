// The final account. Order 015 §2.
//
// Eight figures, and for three of them the cards behind the figure: what was
// signed away, what was put right, and what the last job's unfinished work
// came back and charged. The fee for being late carries the overrun and the
// name of the card that caused it.
//
// Then, straight above the profit, the single worst thing that happened - so
// the lesson of the job is readable without opening anything.
//
// No arithmetic here: every figure and every cause list comes from src/site.

import { button, el, setAttr, setText, toggleClass } from './dom';
import { duration, money, moneySigned } from './format';
import { language, strings } from './strings';
import {
  biggestLoss,
  cutCauses,
  defectCauses,
  fixCauses,
  lateFee,
  overrunSec,
  profit,
  templateById,
  unbuiltTotal,
  wasCancelled,
  wasForcedHandover,
  type Cause,
  type JobState,
  type LossKind,
} from '../site';

export interface Account {
  readonly node: HTMLElement;
  sync(state: JobState): void;
}

function wordingOf(templateId: string): string {
  const template = templateById(templateId);
  if (!template) return templateId;
  return language() === 'ko' ? template.text.ko : template.text.en;
}

/** A plain figure: a label on the left, money on the right. */
interface Row {
  readonly node: HTMLElement;
  readonly label: HTMLElement;
  readonly value: HTMLElement;
}

function row(valueClass?: string): Row {
  const label = el('span', { class: 'job-account-label' });
  const value = el('span', {
    class: valueClass ? `job-account-value ${valueClass}` : 'job-account-value',
  });
  return { node: el('div', { class: 'job-account-row' }, [label, value]), label, value };
}

/**
 * A figure that opens. Order 015 §2-2: the row is the button, so the whole
 * width of it is a press area, and it is at least 44px tall (§1-4).
 */
interface OpenRow {
  readonly node: HTMLElement;
  readonly label: HTMLElement;
  readonly value: HTMLElement;
  readonly causes: HTMLElement;
  open: boolean;
}

function openRow(valueClass: string, onToggle: () => void): OpenRow {
  const label = el('span', { class: 'job-account-label' });
  const value = el('span', { class: `job-account-value ${valueClass}` });
  const chevron = el('span', { class: 'job-chevron', 'aria-hidden': 'true' });
  const head = button(
    el('span', { class: 'job-account-head' }, [label, value, chevron]),
    onToggle,
    { class: 'job-account-row job-account-open' },
  );
  const causes = el('div', { class: 'job-causes is-hidden' });
  return {
    node: el('div', { class: 'job-account-group' }, [head, causes]),
    label,
    value,
    causes,
    open: false,
  };
}

/** Rewrites one cause list in place: a wording, then what it took. */
function fillCauses(host: HTMLElement, causes: readonly Cause[]): void {
  const words = strings.job.account;
  while (host.children.length > causes.length) host.lastElementChild?.remove();
  while (host.children.length < causes.length) {
    host.append(
      el('div', { class: 'job-cause' }, [
        el('span', { class: 'job-cause-text' }),
        el('span', { class: 'job-cause-amount' }),
      ]),
    );
  }
  causes.forEach((cause, index) => {
    const line = host.children[index];
    if (!line) return;
    setText(line.querySelector('.job-cause-text'), wordingOf(cause.templateId));
    setText(line.querySelector('.job-cause-amount'), words.causeAmount(money(cause.amount)));
  });
}

export function createAccount(onNext: () => void): Account {
  const title = el('h2', { class: 'job-section-title' });
  // Order 016 §2-2: the client did not wait to be handed the house. The cards
  // it took as accepted are in the signed-away list below, like any others.
  const forced = el('p', { class: 'job-account-forced' });

  const contract = row();
  // Order 017 §3-1: on a job the client tore up, the contract line is not
  // what the job could ever have paid, so what was never built is said here.
  const unbuilt = el('span', { class: 'job-account-note' });
  contract.node.insertBefore(unbuilt, contract.value);
  const received = row('is-good');
  const cut = openRow('is-warn', () => toggle(cut));
  // Order 015 §2-3 does not put the fee behind a press: the overrun and the
  // card that caused it are part of the line itself.
  const late = row('is-bad');
  const lateOver = el('p', { class: 'job-late-note' });
  const lateBlame = el('p', { class: 'job-late-note' });
  const build = row();
  const fix = openRow('', () => toggle(fix));
  const defects = openRow('is-bad', () => toggle(defects));

  const worst = el('p', { class: 'job-worst' });

  const profitLabel = el('span', { class: 'job-profit-label' });
  const profitValue = el('span', { class: 'job-profit-value' });
  const profitRow = el('div', { class: 'job-profit' }, [profitLabel, profitValue]);

  const next = button('', () => onNext(), { class: 'iso-start' });

  const rows = el('div', { class: 'job-account-rows' }, [
    contract.node,
    received.node,
    cut.node,
    late.node,
    lateOver,
    lateBlame,
    build.node,
    fix.node,
    defects.node,
  ]);

  const node = el('section', { class: 'job-account' }, [title, forced, rows, worst, profitRow, next]);

  function toggle(target: OpenRow): void {
    target.open = !target.open;
    paintOpen(target);
  }

  function paintOpen(target: OpenRow): void {
    const head = target.node.firstElementChild;
    toggleClass(target.causes, 'is-hidden', !target.open || target.causes.children.length === 0);
    toggleClass(head, 'is-open', target.open);
    setAttr(head, 'aria-expanded', String(target.open));
  }

  /** A figure with nothing behind it is not a button. */
  function fillOpenRow(target: OpenRow, label: string, amount: number, causes: readonly Cause[]): void {
    setText(target.label, label);
    setText(target.value, money(amount));
    fillCauses(target.causes, causes);

    const head = target.node.firstElementChild as HTMLButtonElement | null;
    const openable = causes.length > 0;
    if (head) {
      head.disabled = !openable;
      setAttr(head, 'aria-label', openable ? `${label} · ${strings.job.account.showWhy}` : label);
    }
    if (!openable) target.open = false;
    paintOpen(target);
  }

  return {
    node,

    sync(state: JobState): void {
      const words = strings.job.account;
      // Order 017 §3-1: with stages still unbuilt what ended was the
      // contract, not the house, and the title is the first thing to say so.
      const cancelled = wasCancelled(state);
      setText(title, cancelled ? words.cancelled : words.title);

      setText(forced, words.forced);
      toggleClass(forced, 'is-hidden', !wasForcedHandover(state));

      setText(contract.label, words.contract);
      setText(contract.value, money(state.contract));
      setText(unbuilt, cancelled ? words.unbuilt(money(unbuiltTotal(state))) : '');
      toggleClass(unbuilt, 'is-hidden', !cancelled);
      setText(received.label, words.received);
      setText(received.value, money(state.received));

      fillOpenRow(cut, words.cut, state.cut, cutCauses(state));

      const fee = lateFee(state);
      setText(late.label, words.late);
      setText(late.value, money(fee));

      const over = overrunSec(state);
      setText(lateOver, words.lateOver(duration(over)));
      toggleClass(lateOver, 'is-hidden', fee <= 0);
      const blame = state.lateCauseTemplateId;
      setText(lateBlame, blame ? words.lateBlame(wordingOf(blame)) : '');
      toggleClass(lateBlame, 'is-hidden', fee <= 0 || blame === null);

      setText(build.label, words.build);
      setText(build.value, money(state.buildSpent));

      fillOpenRow(fix, words.fix, state.fixSpent, fixCauses(state));
      fillOpenRow(defects, words.defects, state.defectSpent, defectCauses(state));

      // Order 015 §2-4: the worst of it, without being asked.
      const loss = biggestLoss(state);
      setText(worst, loss === null ? '' : worstLine(loss.kind, loss.templateId));
      toggleClass(worst, 'is-hidden', loss === null);

      const earned = profit(state);
      setText(profitLabel, words.profit);
      setText(profitValue, moneySigned(earned));
      toggleClass(profitValue, 'is-good', earned >= 0);
      toggleClass(profitValue, 'is-bad', earned < 0);

      setText(next, words.next);
    },
  };
}

function worstLine(kind: LossKind, templateId: string | null): string {
  const words = strings.job.account;
  const what = words.worstKind[kind];
  return templateId === null ? words.worstNoCause(what) : words.worst(what, wordingOf(templateId));
}
