// Order 015 §3-3: the defect claim, announced.
//
// There is nothing to decide here - the money has already gone - so this is a
// notice and not a dialog. It says which objection it came from, because the
// whole point of the rule is that letting a real fault go comes back later
// with a name on it.
//
// It floats over the site band rather than sitting in the panel, so it never
// pushes a card out from under a thumb. Order 015 §1-1.

import { el } from './dom';
import { money } from './format';
import { strings } from './strings';
import { theme } from './theme';

export interface Notices {
  readonly node: HTMLElement;
  /** Puts one defect claim on screen. */
  defect(wording: string, amount: number): void;
  dispose(): void;
}

export function createNotices(): Notices {
  const node = el('div', { class: 'job-notices', role: 'status', 'aria-live': 'polite' });
  const timers = new Set<ReturnType<typeof setTimeout>>();

  function after(ms: number, run: () => void): void {
    const timer = setTimeout(() => {
      timers.delete(timer);
      run();
    }, theme.motion.motionEnabled ? ms : 0);
    timers.add(timer);
  }

  function drop(card: HTMLElement): void {
    if (!card.isConnected) return;
    card.classList.add('is-going');
    after(theme.job.noticeOutMs, () => card.remove());
  }

  return {
    node,

    defect(wording: string, amount: number): void {
      const words = strings.job.notice;
      const card = el('div', { class: 'job-notice' }, [
        el('span', { class: 'job-notice-title', text: words.defectTitle }),
        el('p', { class: 'job-notice-text', text: words.defectBody(wording, money(amount)) }),
      ]);
      node.append(card);

      // Several can land at once after a long absence; the oldest make way.
      while (node.children.length > theme.job.noticeMax) {
        node.firstElementChild?.remove();
      }

      // One frame as it was placed, then in: without that the browser has
      // nothing to transition from and the card simply appears.
      requestAnimationFrame(() => card.classList.add('is-shown'));
      after(theme.job.noticeHoldMs, () => drop(card));
    },

    dispose(): void {
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
    },
  };
}
