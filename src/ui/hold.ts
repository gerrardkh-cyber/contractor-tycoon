// Order 015 §1-1: nothing moves under a finger.
//
// The screen is driven by a clock the player does not control, so a card can
// be answered, a claim paid and a row taken away between the moment a thumb
// starts moving towards a button and the moment it lands. That is how the
// wrong button gets pressed.
//
// The fix is a hold: for a while after the last touch, the layout is frozen.
// Values still update - a figure changing does not move anything - but nothing
// is added to the page or taken off it. Whatever was due to change is applied
// the moment the hand comes off.
//
// The rule is purely about time since the last event, which is what the order
// asks for and also means it can never stick: a finger resting on the glass
// sends nothing, so the hold lapses on its own.

import { theme } from './theme';

/** The events that count as the player touching the screen. */
const TOUCHES = [
  'pointerdown',
  'pointermove',
  'pointerup',
  'pointercancel',
  'touchstart',
  'touchmove',
  'touchend',
  'wheel',
  'scroll',
  'keydown',
] as const;

export interface LayoutHold {
  /** True while the layout must stay exactly as it is. */
  held(): boolean;
  /** Counts a touch by hand, for a change made in response to one. */
  touched(): void;
  dispose(): void;
}

export function createLayoutHold(): LayoutHold {
  let lastTouchMs = Number.NEGATIVE_INFINITY;

  const note = (): void => {
    lastTouchMs = now();
  };

  // Capture, and passive: the tray scrolls, and this must not get in its way.
  const options = { capture: true, passive: true } as const;
  for (const name of TOUCHES) {
    globalThis.document?.addEventListener(name, note, options);
  }

  return {
    held(): boolean {
      return now() - lastTouchMs < theme.job.layoutHoldMs;
    },
    touched: note,
    dispose(): void {
      for (const name of TOUCHES) {
        globalThis.document?.removeEventListener(name, note, options);
      }
    },
  };
}

function now(): number {
  return globalThis.performance?.now() ?? Date.now();
}
