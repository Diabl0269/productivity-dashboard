// PRO145: the Notes tab's source chips, by mouse and keyboard, and the choice after a reload.
//   D=$(mktemp -d); node dashboard/e2e/home-memory-fixture.js $D
//   CH_HOME=$D PORT=3145 node serve.js &
//   playwright-cli open http://127.0.0.1:3145/dashboard/home
//   playwright-cli run-code --filename=dashboard/e2e/home-notes-filter.e2e.js    (throws on failure)
async (page) => {
  const ok = (cond, msg) => { if (!cond) throw new Error(`home-notes-filter e2e: ${msg}`); };
  const base = page.url().split('/dashboard')[0];
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`${base}/dashboard/home`);
  await page.evaluate(() => localStorage.clear());
  await page.goto(`${base}/dashboard/home/overview?hproject=bakery`);
  await page.locator('[data-hm-key="insp-notes"]').click();
  const chip = (id) => page.locator(`[data-hm-key="notes-source-${id}"]`);
  const texts = () => page.locator('.hn-list[aria-label="Open notes"] .td-review-note-text').allInnerTexts();
  await chip('all').waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.hn-item').length === 3);
  const counts = await page.locator('.hn-sources .ht-fchip-count').allInnerTexts();
  ok(counts.join() === '3,1,1,1', `counts ${counts.join()}`);

  await chip('mine').click();
  ok((await texts()).join() === 'Try a rye special', `mine: ${await texts()}`);
  // Keyboard: Tab to the next chip, Enter presses it, focus stays through the redraw and a poll.
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  ok((await texts()).join() === 'Receipt font is small', `checks: ${await texts()}`);
  await page.waitForTimeout(6000);
  ok(await page.evaluate(() => document.activeElement?.dataset?.hmKey) === 'notes-source-checks', 'focus stays on the chip');

  await page.reload();
  await chip('checks').waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.hn-item').length === 1);
  ok(await chip('checks').getAttribute('aria-pressed') === 'true', 'the choice is back after a reload');

  // An empty result names the filter.
  await page.goto(`${base}/dashboard/home/map?where=display&hproject=bakery`);
  await page.locator('.hn-empty').waitFor();
  ok(/from checks/.test(await page.locator('.hn-empty').innerText()), 'the empty state names the filter');
  ok(!errors.length, `page errors: ${errors.join('; ')}`);
  return 'home-notes-filter e2e: OK';
}
