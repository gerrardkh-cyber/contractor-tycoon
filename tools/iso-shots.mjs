// Order 012 §4-1: the five stages, photographed at both screen sizes.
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
//     node tools/iso-shots.mjs http://localhost:4173/ docs/screenshots/012
//
// A second argument of a public address works just as well, which is how the
// deployed preview gets checked.

import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';

// The phone shots are taken at twice the size, because that is how they are
// looked at; the desktop ones are big enough already.
const SIZES = [
  { label: '390x844', width: 390, height: 844, scale: 2 },
  { label: '1280x800', width: 1280, height: 800, scale: 1 },
];

const STAGES = ['foundation', 'framing', 'dry-in', 'exterior', 'complete'];

const url = process.argv[2] ?? 'http://localhost:4173/';
const out = process.argv[3] ?? 'docs/screenshots/012';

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
    const file = path.join(out, `${size.label}-${stage + 1}-${STAGES[stage]}.png`);
    await page.screenshot({ path: file });
    const label = await page.locator('.iso-count').textContent();
    const name = await page.locator('.iso-name').textContent();
    console.log(`${file}  ${label} ${name}`);
  }

  await context.close();
}

await browser.close();
