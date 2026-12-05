// The final account. Order 014 §9: what was signed for, what arrived, what was
// signed away, what never came, what it cost to build, and what is left.

import { button, el, setText, toggleClass } from './dom';
import { money, moneySigned } from './format';
import { strings } from './strings';
import { profit, spentTotal, type JobState } from '../site';

export interface Account {
  readonly node: HTMLElement;
  sync(state: JobState): void;
}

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

export function createAccount(onNext: () => void): Account {
  const title = el('h2', { class: 'job-section-title' });
  const contract = row();
  const received = row('is-good');
  const cut = row('is-warn');
  const lost = row('is-bad');
  const spent = row();

  const profitLabel = el('span', { class: 'job-profit-label' });
  const profitValue = el('span', { class: 'job-profit-value' });
  const profitRow = el('div', { class: 'job-profit' }, [profitLabel, profitValue]);

  const next = button('', () => onNext(), { class: 'iso-start' });

  const node = el('section', { class: 'job-account' }, [
    title,
    el('div', { class: 'job-account-rows' }, [
      contract.node,
      received.node,
      cut.node,
      lost.node,
      spent.node,
    ]),
    profitRow,
    next,
  ]);

  return {
    node,
    sync(state: JobState): void {
      const words = strings.job.account;
      setText(title, words.title);
      setText(contract.label, words.contract);
      setText(contract.value, money(state.contract));
      setText(received.label, words.received);
      setText(received.value, money(state.received));
      setText(cut.label, words.cut);
      setText(cut.value, money(state.cut));
      setText(lost.label, words.lost);
      setText(lost.value, money(state.lost));
      setText(spent.label, words.spent);
      setText(spent.value, money(spentTotal(state)));

      const earned = profit(state);
      setText(profitLabel, words.profit);
      setText(profitValue, moneySigned(earned));
      toggleClass(profitValue, 'is-good', earned >= 0);
      toggleClass(profitValue, 'is-bad', earned < 0);

      setText(next, words.next);
    },
  };
}
