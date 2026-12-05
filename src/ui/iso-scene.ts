// Order 012 §3: one house, built in five stages, on a phone held upright.
//
// The art is the whole of the drawing: one picture a stage, cross-faded. There
// is no grid and no depth sort, because a picture needs neither.
//
// The scene is split into layers that all share one box. Today only the
// building layer has anything in it; a later order can put workers and plant
// into the layers above it and they will land on the lot this picture already
// shows, without touching the geometry here.
//
// No game rule lives in this file. It runs a clock and swaps two images.

import { button, el, setAttr, setBar, setText } from './dom';
import { injectIsoStyles } from './iso-style';
import { initLanguage, onLanguageChange, strings } from './strings';
import { theme } from './theme';

/** The five stages, in the order they are built. */
const STAGES = ['foundation', 'framing', 'dryIn', 'exterior', 'complete'] as const;

type StageId = (typeof STAGES)[number];

/**
 * Relative on purpose: the same build is served from the game's own address
 * and from /preview/ beside it, and a leading slash would break the second.
 */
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
        setAttr(node, 'aria-label', nameOf(STAGES[step] ?? 'foundation'));
      };
      next.decode().then(reveal, reveal);
    },
  };
}

/** Holds the five pictures in the browser's cache so a swap never blinks. */
function preload(): void {
  for (let step = 0; step < STAGES.length; step += 1) {
    new Image().src = pictureFor(step);
  }
}

export function mount(root: HTMLElement): void {
  injectIsoStyles();
  initLanguage();
  document.title = strings.iso.title;
  preload();

  const layers = createLayers();
  const scene = el('div', { class: 'iso-scene' }, [layers.node]);

  const count = el('span', { class: 'iso-count' });
  const name = el('span', { class: 'iso-name' });
  const fill = el('div', { class: 'iso-bar-fill' });
  const bar = el('div', {
    class: 'iso-bar',
    role: 'progressbar',
    'aria-valuemin': 0,
    'aria-valuemax': 100,
  }, [fill]);

  let step = 0;
  /** Milliseconds spent on this stage, or on the pause after handover. */
  let spent = 0;
  let resting = false;

  const next = button(strings.iso.next, () => advance(), { class: 'iso-next' });

  const panel = el('div', { class: 'iso-panel' }, [
    el('div', { class: 'iso-panel-inner' }, [
      el('div', { class: 'iso-head' }, [count, name]),
      bar,
      next,
    ]),
  ]);

  root.append(el('div', { class: 'iso-app' }, [scene, panel]));

  function label(): void {
    const stage = STAGES[step] ?? 'foundation';
    setText(count, strings.iso.stageCount(step + 1, STAGES.length));
    setText(name, nameOf(stage));
    setText(next, strings.iso.next);
    setAttr(bar, 'aria-label', strings.iso.progress);
    setAttr(layers.node, 'aria-label', nameOf(stage));
  }

  /** How far the build has come, counting part-finished stages. */
  function progress(): number {
    if (resting) return 1;
    return (step + Math.min(spent / theme.iso.stageMs, 1)) / STAGES.length;
  }

  /** The bar and the figure a screen reader is given, kept to one number. */
  function showProgress(): void {
    const ratio = progress();
    setBar(bar, ratio);
    setAttr(bar, 'aria-valuenow', String(Math.round(ratio * 100)));
  }

  function advance(): void {
    // Handover wraps straight back to the foundation, pause or no pause.
    step = step === STAGES.length - 1 ? 0 : step + 1;
    spent = 0;
    resting = false;
    layers.show(step);
    label();
    showProgress();
  }

  layers.show(step);
  label();
  showProgress();

  let last = 0;
  function frame(now: number): void {
    const delta = last === 0 ? 0 : Math.min(now - last, theme.iso.stageMs);
    last = now;
    spent += delta;

    if (resting) {
      if (spent >= theme.iso.restMs) advance();
    } else if (spent >= theme.iso.stageMs) {
      if (step === STAGES.length - 1) {
        // Handover stands for a moment before the next house starts.
        resting = true;
        spent = 0;
      } else {
        advance();
      }
    }

    showProgress();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  onLanguageChange(label);
}
