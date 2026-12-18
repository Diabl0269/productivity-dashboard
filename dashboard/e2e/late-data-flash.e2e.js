// PRO177: nothing on screen is replaced when late data lands, and a slow load shows a loader.
// Against the real serve.js on a synthetic CH_HOME, with every slow answer delayed here:
//   D=$(mktemp -d); node dashboard/e2e/late-data-flash-fixture.js $D
//   CH_HOME=$D PORT=3147 node serve.js &        (stop it by its pid when done)
//   playwright-cli open http://127.0.0.1:3147/dashboard/
//   playwright-cli run-code --filename=dashboard/e2e/late-data-flash.e2e.js    (throws on failure)
// run-code has no setTimeout or URL: waits go through page.waitForTimeout.
async (page) => {
  const ok = (cond, msg) => { if (!cond) throw new Error(`late-data-flash e2e: ${msg}`); };
  const origin = page.url().match(/^https?:\/\/[^/]+/)[0];
  const errors = [];
  const log = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  const delay = async (pattern, ms, body) => page.route(pattern, async (route) => {
    await page.waitForTimeout(ms);
    if (body) return route.fulfill({ json: body });
    return route.fulfill({ response: await route.fetch() });
  });
  await delay(/\/api\/home(\?|$)/, 900);
  await delay(/\/api\/review-app(\?|$)/, 2000, { app: '/Applications/Sample.app', builtAt: '2026-01-02T03:04:00Z' });
  await delay(/\/api\/build-freshness(\?|$)/, 2600, { state: 'current', mergedAt: '2026-01-01T00:00:00Z' });
  await delay(/\/api\/tickets(\?|$)/, 1500);

  // ---- Lanes: one placeholder, one draw, late build lines filled in place ----
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${origin}/dashboard/home/lanes`);
  await page.locator('.hm-view .load-wait').waitFor({ state: 'attached' });
  await page.evaluate(() => { window.__wait = document.querySelector('.hm-view .load-wait'); window.__view = document.querySelector('.hm-view'); });
  await page.waitForTimeout(450);
  ok(await page.evaluate(() => window.__wait.isConnected && getComputedStyle(window.__wait).opacity === '1'), 'the loader is visible while /api/home is out');
  log.push('lanes: loader visible while waiting');

  await page.locator('li[data-review="LF2"]').waitFor();
  await page.locator('li[data-review="LF2"] .rp-chip-toggle').click(); // its check, with the late build chip
  await page.locator('li[data-review="LF2"] .rp-check-what').first().waitFor();
  await page.evaluate(() => {
    window.__kept = ['.hm-view', '.hl', '.hl-nav', 'li[data-review="LF2"]', 'li[data-review="LF2"] .rp-title', 'li[data-review="LF2"] .rp-check-what']
      .map((s) => [s, document.querySelector(s)]);
    window.__slot = document.querySelector('li[data-review="LF2"] .rp-build-slot');
  });
  ok(await page.evaluate(() => window.__view === document.querySelector('.hm-view')), 'the view was not mounted again when the config answered');
  ok(await page.evaluate(() => !!window.__slot && !document.querySelector('.rp-check-build')), 'the build lines are still out');

  await page.locator('li[data-review="LF2"] .rp-check-build').waitFor();
  await page.locator('li[data-review="LF2"] .rp-build').waitFor();
  await page.waitForTimeout(900);
  const lanes = await page.evaluate(() => ({
    replaced: window.__kept.filter(([s, n]) => !n || n !== document.querySelector(s)).map(([s]) => s),
    slotFilled: window.__slot.isConnected && window.__slot.textContent,
    chip: document.querySelector('li[data-review="LF2"] .rp-check-build').textContent,
  }));
  ok(!lanes.replaced.length, `replaced after a late answer: ${lanes.replaced}`);
  ok(/Your app: in your build/.test(lanes.slotFilled), `the note filled its own line: ${lanes.slotFilled}`);
  ok(/Sample\.app/.test(lanes.chip), `the chip filled: ${lanes.chip}`);
  log.push(`lanes: kept view, list, card, title and check nodes; note="${lanes.slotFilled}" chip="${lanes.chip}"`);

  // ---- an archived ticket: loader, then only its boxes ----
  await page.goto(`${origin}/dashboard/tasks`);
  await page.locator('#board .task-card').first().waitFor({ state: 'attached' });
  await page.waitForTimeout(1200);
  const opened = await page.evaluate(async () => {
    const m = await import('/dashboard/js/tasks-main.js');
    const d = await import('/dashboard/js/task-detail.js');
    const t = m.taskState.tasks.archive.find((x) => x.taskId === 'LF3');
    window.__t = t;
    window.__card = document.querySelector('#board .task-card');
    d.openTaskDetail(t, { focusTitle: false });
    return { stub: t.stub === true };
  });
  ok(opened.stub, 'the archived ticket opened as a stub');
  // PRO200: the window waits up to 150 ms for the full text; a slower fetch draws it with a loader.
  await page.locator('#tdBody .load-wait').first().waitFor({ state: 'attached' });
  await page.evaluate(() => {
    window.__kept = ['.td-header', '#tdTitle', '.td-focus-strip', '.td-tabs', '.td-tab-panes', '[data-field-id="priority"]', '[data-field-id="status"]', '.td-form-footer']
      .map((s) => [s, document.querySelector(s)]);
    document.querySelector('#tdTitle').focus();
  });
  await page.waitForTimeout(600);
  const essentials = '[data-pane="essentials"]';
  ok(await page.evaluate((s) => getComputedStyle(document.querySelector(`${s} > .load-wait`)).opacity === '1', essentials), 'the ticket shows a loader while waiting');
  ok(await page.evaluate(() => getComputedStyle(document.querySelector('[data-field-id="priority"]')).visibility === 'hidden'), 'fields that would move are not shown yet');
  await page.evaluate(() => {
    window.__shifts = 0;
    new PerformanceObserver((l) => l.getEntries().forEach((e) => { window.__shifts += e.value; })).observe({ type: 'layout-shift' });
  });
  log.push('ticket: loader visible while waiting');
  await page.locator(`${essentials} > .load-wait`).waitFor({ state: 'detached' });
  await page.waitForTimeout(300);
  ok(await page.evaluate(() => window.__shifts < 0.01), 'nothing that was on screen moved when the ticket landed');
  const panel = await page.evaluate(() => ({
    replaced: window.__kept.filter(([s, n]) => !n || n !== document.querySelector(s)).map(([s]) => s),
    description: document.querySelector('textarea[aria-label="Description"]').value,
    review: !!document.querySelector('[data-pane="essentials"] .td-review-result'),
    history: document.querySelectorAll('.td-entry-card-activity').length,
    behind: window.__card.isConnected,
    focus: document.activeElement?.id,
  }));
  ok(!panel.replaced.length, `replaced when the full ticket landed: ${panel.replaced}`);
  ok(/only the full ticket carries/.test(panel.description) && panel.history === 1 && panel.review, `description and history filled: ${JSON.stringify(panel)}`);
  ok(panel.behind, 'the board behind the panel was not redrawn');
  ok(panel.focus === 'tdTitle', `focus stayed: ${panel.focus}`);
  log.push('ticket: kept header, title, strip, tabs, fields and focus; board behind untouched; description and history filled');

  await page.unrouteAll({ behavior: 'ignoreErrors' });
  ok(!errors.length, `no page errors: ${errors.join('; ')}`);
  return log.join('\n');
}
