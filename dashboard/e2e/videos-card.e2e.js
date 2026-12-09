// One "Videos" card that shows two files (Short, Homepage clip): each list under its subheading, reorder/drop written
// to the right file, and an info button whose tooltip opens by keyboard and closes on Esc.
//   D=$(mktemp -d); node dashboard/e2e/videos-card-fixture.js $D
//   CH_HOME=$D PORT=3148 node serve.js &
//   playwright-cli open http://127.0.0.1:3148/dashboard/home
//   playwright-cli run-code --filename=dashboard/e2e/videos-card.e2e.js    (throws on failure; screenshots land in docs/screenshots/videos-card*.png)
async (page) => {
  const ok = (cond, msg) => { if (!cond) throw new Error(`videos-card e2e: ${msg}`); };
  const base = page.url().split('/dashboard')[0];
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${base}/dashboard/home/overview?hproject=bakery`);
  const card = page.locator('[data-card="queue-videos"]');
  await card.locator('.hm-q-row').first().waitFor();
  await page.waitForTimeout(600);
  ok((await page.locator('.hm-q-card').count()) === 1, 'exactly one queue card');
  const heads = await card.locator('.hm-q-heading').allTextContents();
  ok(JSON.stringify(heads) === JSON.stringify(['Shorts', 'Homepage clips']), `subheadings ${JSON.stringify(heads)}`);
  ok((await card.locator('.hm-q-kind').count()) === 0, 'rows carry no kind chip');
  ok((await card.locator('.hm-q-row').count()) === 5, 'five rows');
  await card.screenshot({ path: 'docs/screenshots/videos-card.png' });

  // Keyboard: Alt+Down moves a clip inside its own file; ArrowDown walks from the last Short to the first clip.
  const first = card.locator('.hm-q-row').nth(3);
  await first.focus();
  await page.keyboard.press('Alt+ArrowDown');
  await page.waitForTimeout(500);
  ok((await card.locator('.hm-q-row .hm-q-title').nth(3).textContent()) === 'Till demo', 'the clip moved down in its list');
  await card.locator('.hm-q-row').nth(2).focus();
  await page.keyboard.press('ArrowDown');
  ok((await page.evaluate(() => document.activeElement.querySelector('.hm-q-title')?.textContent)) === 'Till demo', 'ArrowDown crosses into the second list');
  // Delete drops the focused clip (marks it skipped in the clips file only).
  await page.keyboard.press('Delete');
  await page.waitForTimeout(500);
  ok((await card.locator('.hm-q-row').count()) === 4, 'the dropped clip left the card');

  // The info button: reachable, opens by keyboard, closes on Esc.
  const info = card.locator('.hm-ov-info');
  const tip = card.locator('[role="tooltip"]');
  ok(await tip.isHidden(), 'the tooltip starts closed');
  await info.focus();
  await page.keyboard.press('Enter');
  await tip.waitFor({ state: 'visible' });
  ok((await info.getAttribute('aria-expanded')) === 'true', 'aria-expanded is true while open');
  ok((await tip.locator('p').count()) === 4, 'four paragraphs');
  await card.evaluate(c => c.scrollIntoView({ block: 'start' }));
  await page.waitForTimeout(200);
  await page.screenshot({ path: 'docs/screenshots/videos-card-tooltip.png' });
  await page.keyboard.press('Escape');
  await tip.waitFor({ state: 'hidden' });
  ok((await page.evaluate(() => document.activeElement.className)).includes('hm-ov-info'), 'the focus stays on the button after Esc');
  ok(errors.length === 0, `page errors: ${errors.join('; ')}`);
  return 'ok';
}
