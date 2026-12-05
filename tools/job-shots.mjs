// Order 015 §4-2: the four things the order asks to see.
//
// The screen runs on its own clock and the cards it deals are random, so this
// script plays rather than poses: it starts the job, waits on the DOM for the
// state a shot is meant to show, and takes it the moment it arrives. A state
// that does not turn up inside the budget is tried again in a fresh context,
// which also means a fresh company, because storage goes with the context.
//
// ?speed=N is appended to whatever address is given (order 015 §3-5), so the
// hour-long second job fits inside a few seconds. Each shot asks for the speed
// that leaves it room: slow enough that a human click still lands inside the
// window being photographed. It changes no rule.
//
// Playwright is not a dependency of the game. Run it from wherever it is
// installed:
//
//     node tools/job-shots.mjs http://localhost:4173/ docs/screenshots/015
//
// A public address works the same way, which is how the deployed preview is
// checked.

import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';

const base = process.argv[2] ?? 'http://localhost:4173/';
const out = process.argv[3] ?? 'docs/screenshots/015';

const PHONE = { label: '390x844', width: 390, height: 844, scale: 2 };

/** An optional list of scene numbers, for re-running one of them on its own. */
const only = (process.argv[4] ?? '').split(',').map((part) => part.trim()).filter(Boolean);

/** The cards actually standing in the tray: one on its way out is not one. */
const OPEN_CARDS = '.job-card:not(.is-gone):not(.is-spent)';

function addressAt(speed) {
  const address = new URL(base);
  address.searchParams.set('speed', String(speed));
  return address.toString();
}

await mkdir(out, { recursive: true });
const browser = await chromium.launch();

async function open(size, speed) {
  const context = await browser.newContext({
    viewport: { width: size.width, height: size.height },
    deviceScaleFactor: size.scale,
    locale: 'ko-KR',
    reducedMotion: 'reduce',
  });
  context.setDefaultTimeout(5000);
  const page = await context.newPage();
  await page.goto(addressAt(speed), { waitUntil: 'networkidle' });
  return { context, page };
}

async function waitFor(page, check, budgetMs = 45000) {
  const until = Date.now() + budgetMs;
  while (Date.now() < until) {
    if (await check()) return true;
    await page.waitForTimeout(100);
  }
  return false;
}

async function shoot(page, size, name, note) {
  const file = path.join(out, `${size.label}-${name}.png`);
  // The picture is swapped by decode, so it can lag the state by a frame.
  await page
    .waitForFunction(() => {
      const shown = document.querySelector('.iso-art.is-shown');
      return shown instanceof HTMLImageElement && shown.complete && shown.naturalWidth > 0;
    }, null, { timeout: 8000 })
    .catch(() => {});
  await page.screenshot({ path: file });
  console.log(`  ${file}${note ? `  ${note}` : ''}`);
}

/** Takes the offer, if the offer is the thing on screen. */
async function start(page) {
  const offer = page.locator('.job-offer .iso-start');
  if (await offer.isVisible().catch(() => false)) await offer.click().catch(() => {});
}

/** Answers every card the same way until the account turns up. */
async function answerAll(page, action, budgetMs = 30000) {
  const until = Date.now() + budgetMs;
  while (Date.now() < until) {
    if (await page.locator('.job-account:not(.is-hidden)').count()) return true;
    const button = page.locator(`${OPEN_CARDS} .job-action-${action}:not(:disabled)`).first();
    if (await button.count()) await button.click({ timeout: 2000 }).catch(() => {});
    else await page.waitForTimeout(100);
  }
  return false;
}

/**
 * Plays one scene until it can be photographed, starting over in a fresh
 * company if the cards never fall the right way. `play` is handed a `snap`
 * it can call more than once - which is how the before and the after of a
 * single moment end up in the same run rather than in two different ones.
 */
async function take(id, what, { size = PHONE, speed, tries = 8, play }) {
  if (only.length > 0 && !only.includes(id)) return;
  console.log(`${id}. ${what}`);
  for (let attemptNo = 1; attemptNo <= tries; attemptNo += 1) {
    const { context, page } = await open(size, speed);
    const pending = [];
    try {
      const caught = await play(
        page,
        (name, note) => {
          pending.push(name);
          return shoot(page, size, name, note);
        },
        attemptNo,
      );
      if (caught && pending.length > 0) return;
      console.log(`  nothing to shoot on attempt ${attemptNo}, starting over`);
    } finally {
      await context.close();
    }
  }
  throw new Error(`${what}: the state never turned up`);
}

// ---------------------------------------------------------------------------
// 1. The fee for being late, climbing in front of the player. §3-4.
//    Twenty times over: the date falls at thirty seconds, the cap at
//    forty-five, which leaves room to catch it on its way up.
// ---------------------------------------------------------------------------

await take('1', '지체상금이 쌓이는 화면', {
  speed: 20,
  play: async (page, snap) => {
    await start(page);
    // Leave the tray alone: the house goes up, the date goes by, the fee runs.
    const climbing = await waitFor(page, async () => {
      const line = page.locator('.job-deadline.is-late');
      if (!(await line.count())) return false;
      const text = (await line.textContent()) ?? '';
      // Four figures, so the number reads as a cost - and still short of
      // its cap, so it is plainly on its way up rather than finished.
      return /\$[1-9],\d{3}/.test(text) && !text.includes('$10,000');
    });
    if (!climbing) return false;
    await snap('1-late-fee-climbing', (await page.locator('.job-deadline').textContent()) ?? '');
    return true;
  },
});

// ---------------------------------------------------------------------------
// 2. A card answered under a thumb: the row holds its place, and only goes
//    once the hand is off. §1-1. Both halves of the one moment.
// ---------------------------------------------------------------------------

await take('2', '카드 처리 중 레이아웃 고정 (사라지기 전후)', {
  speed: 20,
  play: async (page, snap) => {
    await start(page);
    // Three in the tray: with one answered there are still two to look at,
    // which is what makes the second shot show the row below move up.
    const ready = await waitFor(page, async () => (await page.locator(OPEN_CARDS).count()) >= 3);
    if (!ready) return false;

    const measure = () =>
      page.evaluate(() => {
        const list = document.querySelector('.job-cards');
        const live = [...document.querySelectorAll('.job-card:not(.is-gone)')];
        const topOf = (card) => (card ? Math.round(card.getBoundingClientRect().top) : -1);
        return {
          rows: live.length,
          spent: document.querySelectorAll('.job-card.is-spent:not(.is-gone)').length,
          height: Math.round(list.getBoundingClientRect().height),
          firstTop: topOf(live[0]),
          secondTop: topOf(live[1]),
        };
      });

    const before = await measure();

    // A thumb lands, and the top card is answered with it still down.
    await page.dispatchEvent('body', 'pointerdown');
    await page.locator(`${OPEN_CARDS} .job-action-accept:not(:disabled)`).first().click();
    await page.waitForTimeout(500);

    const held = await measure();
    const frozen =
      held.spent > 0 &&
      held.rows === before.rows &&
      held.height === before.height &&
      held.secondTop === before.secondTop;
    if (!frozen) return false;

    await snap(
      '2a-layout-held-card-answered',
      `${held.rows} rows, ${held.spent} answered, list ${held.height}px, 2nd row at ${held.secondTop}px`,
    );

    // The hand comes off. The hold lapses and the answered row finally leaves.
    await page.waitForTimeout(2200);
    const freed = await measure();
    if (freed.spent !== 0 || freed.rows < 2) return false;

    await snap(
      '2b-layout-released-card-gone',
      `the answered row has gone: the row that was at ${held.secondTop}px is now at ${freed.firstTop}px`,
    );
    return true;
  },
});

// ---------------------------------------------------------------------------
// 3. The account, with the causes opened up. §2-2.
// ---------------------------------------------------------------------------

await take('3', '정산 화면 (원인 펼친 상태)', {
  // The second job, because this account is meant to have everything in it:
  // money signed away, money spent putting things right, and last job's
  // unfinished work coming back with a bill.
  speed: 100,
  tries: 10,
  play: async (page, snap, attemptNo) => {
    await start(page);
    // The first job signs every real fault away, which is what leaves
    // something in the house for the client to come back for.
    if (!(await answerAll(page, 'accept'))) return false;
    await page.locator('.job-account .iso-start').click().catch(() => {});
    await page.waitForTimeout(200);
    await start(page);

    // The second job is played the way a player plays: some put right, some
    // signed away, so both figures have a card behind them.
    let turn = 0;
    const until = Date.now() + 90000;
    while (Date.now() < until) {
      if (await page.locator('.job-account:not(.is-hidden)').count()) break;
      const action = turn % 2 === 0 ? 'fix' : 'accept';
      const button = page.locator(`${OPEN_CARDS} .job-action-${action}:not(:disabled)`).first();
      if (await button.count()) {
        await button.click({ timeout: 2000 }).catch(() => {});
        turn += 1;
      } else await page.waitForTimeout(100);
    }
    if (!(await page.locator('.job-account:not(.is-hidden)').count())) return false;

    const opened = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('button.job-account-open')].filter((b) => !b.disabled);
      rows.forEach((row) => row.click());
      return rows.length;
    });
    // All three of them if the cards allow it; after enough tries, two.
    if (opened < (attemptNo > 6 ? 2 : 3)) return false;
    await page.waitForTimeout(300);

    // Eight figures with three cause lists open is more than one phone screen
    // holds, and the account scrolls for exactly that reason. Both ends of it.
    await page.evaluate(() => {
      document.querySelector('.job-account-rows')?.scrollTo({ top: 0 });
    });
    await snap('3a-settlement-causes-open-top', `${opened} of 3 figures opened`);

    await page.evaluate(() => {
      const rows = document.querySelector('.job-account-rows');
      if (rows) rows.scrollTop = rows.scrollHeight;
    });
    await page.waitForTimeout(200);
    await snap('3b-settlement-causes-open-foot', 'the rest of the same account');
    return true;
  },
});

// ---------------------------------------------------------------------------
// 4. A defect claim falling due in the middle of the next job. §3-3.
// ---------------------------------------------------------------------------

await take('4', '하자 청구 알림', {
  speed: 100,
  play: async (page, snap) => {
    await start(page);
    // Signing a real fault away is what leaves it unrepaired in the house.
    if (!(await answerAll(page, 'accept'))) return false;
    await page.locator('.job-account .iso-start').click().catch(() => {});
    await page.waitForTimeout(200);
    await start(page);

    const shown = await waitFor(
      page,
      async () => (await page.locator('.job-notice.is-shown').count()) > 0,
      45000,
    );
    if (!shown) return false;
    await snap('4-defect-claim-notice', (await page.locator('.job-notice-text').first().textContent()) ?? '');
    return true;
  },
});

await browser.close();
console.log('done');
