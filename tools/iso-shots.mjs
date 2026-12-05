// Order 012 §4-1 and 013 §5-1: the five stages photographed at the two screen
// sizes that matter, and the finished house at two more.
//
// Kept as the record of how the 013 shots were taken. It drives the demo that
// order 014 replaced - there is no "next stage" button any more - so it no
// longer runs against the current screen. tools/job-shots.mjs is its successor.
//
// The demo advances on its own, so a plain click-and-capture would race the
// clock. Chromium's fake clock is installed before the page loads, which
// freezes the timers the screen runs on; the only thing that moves the stage
// on is the button this script presses. Reduced motion is switched on for the
// same reason: with the cross-fade cut to nothing, a shot is never caught
// halfway between two stages.
//
// Playwright is not a dependency of the game. Run it from wherever it is
// installed:
//
//     node tools/iso-shots.mjs http://localhost:4173/ docs/screenshots/013
//
// A second argument of a public address works just as well, which is how the
// deployed preview gets checked.

import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';

// The phone shots are taken at twice the size, because that is how they are
// looked at; the desktop ones are big enough already. `keep` says which stages
// are saved: the two narrow-and-wide checks only need the finished house, but
// the run still clicks through to reach it.
const SIZES = [
  { label: '390x844', width: 390, height: 844, scale: 2 },
  { label: '1280x800', width: 1280, height: 800, scale: 1 },
  { label: '360x640', width: 360, height: 640, scale: 2, keep: [5] },
  { label: '768x1024', width: 768, height: 1024, scale: 2, keep: [5] },
];

const STAGES = ['foundation', 'framing', 'dry-in', 'exterior', 'complete'];

const url = process.argv[2] ?? 'http://localhost:4173/';
const out = process.argv[3] ?? 'docs/screenshots/013';

await mkdir(out, { recursive: true });
const browser = await chromium.launch();

for (const size of SIZES) {
  const context = await browser.newContext({
    viewport: { width: size.width, height: size.height },
    deviceScaleFactor: size.scale,
    locale: 'ko-KR',
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  await page.clock.install();
  await page.goto(url, { waitUntil: 'networkidle' });

  for (let stage = 0; stage < STAGES.length; stage += 1) {
    if (stage > 0) await page.getByRole('button').click();
    // The pictures are preloaded, but the first paint of each still has to
    // land before the shutter.
    await page.waitForFunction(
      (step) => {
        const shown = document.querySelector('.iso-art.is-shown');
        return shown instanceof HTMLImageElement
          && shown.complete
          && shown.naturalWidth > 0
          && shown.getAttribute('src') === `art/iso/house/${step}.webp`;
      },
      stage + 1,
      { timeout: 15000 },
    );
    if (size.keep && !size.keep.includes(stage + 1)) continue;
    const file = path.join(out, `${size.label}-${stage + 1}-${STAGES[stage]}.png`);
    await page.screenshot({ path: file });
    const label = await page.locator('.iso-count').textContent();
    const name = await page.locator('.iso-name').textContent();
    console.log(`${file}  ${label} ${name}`);
  }

  await context.close();
}

await browser.close();
