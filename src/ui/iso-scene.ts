// Order 014 §3: the site screen, now driving a real job.
//
// The art is still the whole of the drawing - one picture a stage, cross-faded
// - but nothing on this screen moves on a timer of its own any more. The
// clock here does one thing: it hands src/site the seconds that have passed
// and draws whatever comes back. Every rule, every figure and every decision
// about what the money does lives over there.

import { el, setAttr } from './dom';
import { injectIsoStyles } from './iso-style';
import { createPanel } from './job-panel';
import { initLanguage, onLanguageChange, strings } from './strings';
import {
  act,
  advance,
  nextJob,
  rules,
  startJob,
  stageIds,
  type JobState,
  type StageId,
} from '../site';
import { loadJob, saveJob } from '../save/job';

/** Relative on purpose: the same build is served from /preview/ as well. */
function pictureFor(step: number): string {
  return `art/iso/house/${step + 1}.webp`;
}

function nameOf(stage: StageId): string {
  return strings.iso.stages[stage];
}

interface Layers {
  readonly node: HTMLElement;
  /** Shows `step`, fading the picture that was there out behind it. */
  show(step: number): void;
}

/**
 * The picture stack. Two <img> elements take turns: the incoming one fades up
 * over the outgoing one, which is what makes the change read as work done
 * rather than a cut.
 */
function createLayers(): Layers {
  const frames = [
    el('img', { class: 'iso-art', alt: '', decoding: 'async' }),
    el('img', { class: 'iso-art', alt: '', decoding: 'async' }),
  ];
  let front = 0;

  const building = el('div', { class: 'iso-layer iso-layer-building' }, frames);
  // Empty, and deliberately so: the slots a later order draws into.
  const actors = el('div', { class: 'iso-layer iso-layer-actors' });
  const markers = el('div', { class: 'iso-layer iso-layer-markers' });

  const node = el('div', { class: 'iso-layers', role: 'img' }, [building, actors, markers]);

  // Which swap is the current one. A stage skipped past before its picture was
  // ready must not fade itself in afterwards, over the stage that replaced it.
  let wanted = 0;

  return {
    node,
    show(step: number): void {
      const spare = front === 0 ? 1 : 0;
      const next = frames[spare];
      const current = frames[front];
      if (!next || !current) return;

      const url = pictureFor(step);
      if (current.classList.contains('is-shown') && current.getAttribute('src') === url) return;

      const token = (wanted += 1);
      if (next.getAttribute('src') !== url) next.src = url;

      // The picture is decoded before it is faded up, and the one on screen
      // stays put until then. Swapping first would show an empty frame for
      // however long the decode takes, which is exactly what a cross-fade is
      // meant to avoid.
      const reveal = (): void => {
        if (token !== wanted) return;
        next.classList.add('is-shown');
        current.classList.remove('is-shown');
        front = spare;
        setAttr(node, 'aria-label', nameOf(stageIds[step] ?? 'foundation'));
      };
      next.decode().then(reveal, reveal);
    },
  };
}

/** Holds the five pictures in the browser's cache so a swap never blinks. */
function preload(): void {
  for (let step = 0; step < stageIds.length; step += 1) {
    new Image().src = pictureFor(step);
  }
}

/** Which stage's picture the job is standing in. */
function pictureStep(state: JobState): number {
  return state.phase === 'offered' ? 0 : state.stage;
}

/**
 * Order 014 §3-7: ?fast=1 runs the clock ten times over, on the public
 * preview as well as at a desk. It changes no rule - only how fast the
 * seconds are handed to them.
 */
function clockSpeed(): number {
  try {
    const search = globalThis.location?.search ?? '';
    return new URLSearchParams(search).get('fast') === '1' ? rules.fast.multiplier : 1;
  } catch {
    return 1;
  }
}

export function mount(root: HTMLElement): void {
  injectIsoStyles();
  initLanguage();
  document.title = strings.iso.title;
  preload();

  const layers = createLayers();
  const scene = el('div', { class: 'iso-scene' }, [layers.node]);

  // Whatever was left behind last time, played forward to now: the house went
  // up while the tab was shut, and the objections piled up with it.
  const loaded = loadJob(Date.now(), Date.now() >>> 0);
  let state: JobState = loaded.state;
  const rng = loaded.rng;

  const panel = createPanel({
    onStart(): void {
      state = startJob(state);
      store();
      render();
    },
    onAct(uid, action): void {
      const result = act(state, uid, action, rng);
      state = result.state;
      // Order 014 §3-4: a refusal is stamped on the card it was refused on.
      if (result.appeal && !result.appeal.won) panel.reject(result.appeal.uid);
      store();
      render();
    },
    onNext(): void {
      state = nextJob(state);
      store();
      render();
    },
  });

  root.append(el('div', { class: 'iso-app' }, [scene, panel.node]));

  function render(): void {
    panel.sync(state);
    layers.show(pictureStep(state));
  }

  function store(): void {
    sinceSaveSec = 0;
    saveJob(state, rng, Date.now());
  }

  const speed = clockSpeed();
  let sinceSaveSec = 0;
  let last = 0;

  function frame(now: number): void {
    const delta = last === 0 ? 0 : Math.min((now - last) / 1000, rules.offline.maxSec);
    last = now;

    if (delta > 0) {
      state = advance(state, delta * speed, rng);
      sinceSaveSec += delta;
      if (sinceSaveSec >= rules.save.autosaveSec) store();
    }

    render();
    requestAnimationFrame(frame);
  }

  render();
  requestAnimationFrame(frame);

  // A phone does not fire beforeunload when the player switches away, so the
  // save is taken the moment the page is hidden as well.
  globalThis.addEventListener?.('beforeunload', store);
  globalThis.document?.addEventListener('visibilitychange', () => {
    if (globalThis.document?.visibilityState === 'hidden') store();
  });

  onLanguageChange(render);
}
