// Order 014 §5-1: the four phone shots and the one desktop shot.
//
// The screen runs on its own clock now, and the cards it deals are random, so
// this script plays rather than poses: it starts the job, waits on the DOM for
// the state the shot is meant to show, and takes it the moment it arrives. A
// state that does not turn up inside the budget is retried in a fresh context,
// which also means a fresh company, because storage goes with the context.
//
// ?fast=1 is appended to whatever address is given, so a stage takes six
// seconds instead of sixty and a whole job fits inside a minute.
//
// Playwright is not a dependency of the game. Run it from wherever it is
// installed:
//
//     node tools/job-shots.mjs http://localhost:4173/ docs/screenshots/014
//
// A public address works the same way, which is how the deployed preview is
// checked.

import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';

const base = process.argv[2] ?? 'http://localhost:4173/';
const out = process.argv[3] ?? 'docs/screenshots/014';

const PHONE = { label: '390x844', width: 390, height: 844, scale: 2 };
const DESKTOP = { label: '1280x800', width: 1280, height: 800, scale: 1 };

const url = (() => {
  const address = new URL(base);
  address.searchParams.set('fast', '1');
  return address.toString();
})();

await mkdir(out, { recursive: true });
const browser = await chromium.launch();

async function open(size) {
  const context = await browser.newContext({
    viewport: { width: size.width, height: size.height },
    deviceScaleFactor: size.scale,
    locale: 'ko-KR',
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  await page.goto(url, { waitUntil: 'networkidle' });
  return { context, page };
}

/** The cards actually standing in the tray: one on its way out is not one. */
const OPEN_CARDS = '.job-card:not(.is-gone)';

async function cardCount(page) {
  return page.locator(OPEN_CARDS).count();
}

async function waitFor(page, check, budgetMs = 60000) {
  const until = Date.now() + budgetMs;
  while (Date.now() < until) {
    if (await check()) return true;
    await page.waitForTimeout(250);
  }
  return false;
}

async function shoot(page, size, name) {
  const file = path.join(out, `${size.label}-${name}.png`);
  // The picture is swapped by decode, so it can lag the state by a frame.
  await page.waitForFunction(() => {
    const shown = document.querySelector('.iso-art.is-shown');
    return shown instanceof HTMLImageElement && shown.complete && shown.naturalWidth > 0;
  }, null, { timeout: 15000 });
  await page.screenshot({ path: file });
  const stage = await page.locator('.iso-name').textContent();
  const cards = await cardCount(page);
  console.log(`${file}  ${stage ?? ''} · ${cards} card(s)`);
}

async function start(page) {
  await page.locator('.job-offer .iso-start').click();
}

/** Runs one attempt at a shot, and says whether it got what it came for. */
async function attempt(size, name, play) {
  const { context, page } = await open(size);
  try {
    const caught = await play(page);
    if (caught) await shoot(page, size, name);
    return caught;
  } finally {
    await context.close();
  }
}

async function take(size, name, play, tries = 6) {
  for (let attemptNo = 1; attemptNo <= tries; attemptNo += 1) {
    if (await attempt(size, name, play)) return;
    console.log(`  ${name}: nothing to shoot on attempt ${attemptNo}, starting over`);
  }
  throw new Error(`${name}: the state never turned up`);
}

// 1. The moment work starts: the money is all still in hand.
await take(PHONE, '1-start', async (page) => {
  await start(page);
  return waitFor(page, async () => (await page.locator('.iso-count').textContent()) === '1/5', 5000);
});

// 2. Two objections in the tray at once, holding a stage payment each.
await take(PHONE, '2-two-cards', async (page) => {
  await start(page);
  return waitFor(page, async () => (await cardCount(page)) === 2);
});

// 3. An appeal the client threw out, stamped on the card it was thrown out on.
await take(PHONE, '3-rejected', async (page) => {
  await start(page);
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    const cards = page.locator(OPEN_CARDS);
    const count = await cards.count();
    for (let i = 0; i < count; i += 1) {
      const appeal = cards.nth(i).locator('.job-action-appeal');
      if (!(await appeal.isEnabled().catch(() => false))) continue;
      await appeal.click().catch(() => {});
      if (await page.locator('.job-stamp.is-stamped').count()) return true;
    }
    await page.waitForTimeout(250);
  }
  return false;
});

// 4. The final account, with the tray cleared inside the deadline.
await take(PHONE, '4-account', async (page) => {
  await start(page);
  const settled = async () => (await page.locator('.job-account:not(.is-hidden)').count()) > 0;
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    if (await settled()) return true;
    const handover = (await page.locator('.job-deadline:not(.is-hidden)').count()) > 0;
    if (handover) {
      const accept = page.locator(`${OPEN_CARDS} .job-action-accept`).first();
      if (await accept.count()) await accept.click().catch(() => {});
    }
    await page.waitForTimeout(250);
  }
  return false;
});

// 5. One card, on a desktop window.
await take(DESKTOP, '5-one-card', async (page) => {
  await start(page);
  return waitFor(page, async () => (await cardCount(page)) === 1);
});

await browser.close();
