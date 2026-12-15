// PRO148: Home > Tickets has the Search tab's filters (project, label, blocked, open checks, notes, created and updated
// dates, and the query words label:x project:y ...), and the Search tab is gone: old links land on Tickets.
//   D=$(mktemp -d); node dashboard/e2e/tickets-filters-fixture.js $D
//   CH_HOME=$D PORT=3248 node serve.js &        (stop it by its exact pid when done)
//   playwright-cli open http://127.0.0.1:3248/dashboard/home
//   playwright-cli run-code --filename=dashboard/e2e/tickets-filters.e2e.js    (throws on failure; stills land in docs/screenshots/)
async (page) => {
  const ok = (cond, msg) => { if (!cond) throw new Error(`tickets-filters e2e: ${msg}`); };
  const base = page.url().split('/dashboard')[0];
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`${base}/dashboard/home`);
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('theme', 'light'); });
  await page.goto(`${base}/dashboard/home/tickets?hproject=bakery`);
  const box = page.locator('.ht-search');
  await box.waitFor();
  await box.fill('tf-');

  const rowIds = () => page.evaluate(() => [...document.querySelectorAll('.ht-body .ht-row:not(.ht-group)')].map(r => r.id.replace('ht-r-', '')).sort());
  const expectIds = async (want, what) => {
    try {
      await page.waitForFunction((w) => {
        const got = [...document.querySelectorAll('.ht-body .ht-row:not(.ht-group)')].map(r => r.id.replace('ht-r-', '')).sort();
        return got.join() === w.join();
      }, [...want].sort(), { timeout: 5000 });
    } catch { /* reported below with the real list */ }
    const got = await rowIds();
    ok(got.join() === [...want].sort().join(), `${what}: wanted ${want} got ${got}`);
  };
  const menu = (cls) => page.locator(`[data-hm-key="sel-${cls}"]`);
  const flag = (name) => page.locator(`[data-hm-key="flag-${name}"]`);
  const reset = async () => {
    await page.locator('[data-hm-key="ht-line-btn2"]').click().catch(() => {});
    await box.fill('tf-');
  };

  const all = ['TF1', 'TF2', 'TF3', 'TF4', 'TF5', 'TF6', 'TF7'];
  await expectIds(all, 'the tf- tickets (the finished one is hidden)');
  ok(await page.locator('.ht-bar [aria-label="Ticket flags"]').count() === 1, 'the bar has the flag toggles');
  await page.screenshot({ path: 'docs/screenshots/tickets-filters.png' });

  // project menu (the project family: bakery and bakery-web)
  const projectOptions = await menu('ht-project-sel').locator('option').allTextContents();
  ok(projectOptions.includes('bakery') && projectOptions.includes('bakery-web'), `project menu lists the projects: ${projectOptions}`);
  await menu('ht-project-sel').selectOption('bakery-web');
  await expectIds(['TF1'], 'project menu');
  await reset();

  // label menu
  await menu('ht-label-sel').selectOption('auth');
  await expectIds(['TF1', 'TF2'], 'label menu');
  ok(/label auth/.test(await page.locator('.ht-line-text').innerText()), 'the summary line says it in words');
  await reset();

  // toggles
  await flag('blocked').click();
  await expectIds(['TF2', 'TF3'], 'blocked (flagged, or waiting on an open ticket)');
  ok(await flag('blocked').getAttribute('aria-pressed') === 'true', 'blocked toggle is pressed');
  await reset();
  await flag('hasCheck').click();
  await expectIds(['TF4'], 'has open checks');
  await reset();
  await flag('hasNote').click();
  await expectIds(['TF5'], 'has notes');
  await reset();

  // date ranges
  await menu('ht-updated-sel').selectOption('7');
  await expectIds(['TF7'], 'updated in the last 7 days');
  await reset();
  await menu('ht-updated-sel').selectOption('older');
  await expectIds(['TF1', 'TF2', 'TF3', 'TF4', 'TF5', 'TF6'], 'updated more than 30 days ago (the fixture dates are old)');
  await reset();
  await menu('ht-created-sel').selectOption('30');
  await expectIds(['TF7'], 'created in the last 30 days');
  await reset();

  // query words typed in the box
  await box.fill('tf- label:auth project:bakery-web');
  await expectIds(['TF1'], 'label: and project: words');
  await box.fill('tf- type:task status:todo is:blocked');
  await expectIds(['TF2', 'TF3'], 'type:, status:, is:blocked words');
  await box.fill('id:TF5');
  await expectIds(['TF5'], 'id:');
  await box.fill('id:TF8');
  await expectIds(['TF8'], 'id: finds a finished ticket without "show done"');
  await box.fill('quince-marker');
  await expectIds([], 'a finished ticket is not listed without "show done"');
  await page.locator('[data-hm-key="ht-done"]').click();
  await expectIds(['TF8'], 'with "show done" its description is searched (the archive loads in full)');
  await page.locator('[data-hm-key="ht-done"]').click();
  await reset();

  // the filters live in the address
  await flag('blocked').click();
  await menu('ht-updated-sel').selectOption('older');
  await page.waitForTimeout(400);
  const at = () => page.evaluate(() => ({ path: location.pathname, q: Object.fromEntries(new URLSearchParams(location.search)) }));
  const url = await at();
  ok(url.q.tblocked === '1' && url.q.tupdated === 'older', `filters are in the address: ${JSON.stringify(url)}`);
  await page.reload();
  await box.waitFor();
  ok(await flag('blocked').getAttribute('aria-pressed') === 'true' && await menu('ht-updated-sel').inputValue() === 'older', 'a reload keeps them');
  await reset();

  // `/` jumps to the box
  await page.locator('.ht-body').click({ position: { x: 5, y: 5 } }).catch(() => {});
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('/');
  ok(await page.evaluate(() => document.activeElement?.classList.contains('ht-search')), '"/" focuses the filter box');

  // the Search tab is gone, and its old links land here
  ok(await page.locator('#searchTabBtn').count() === 0 && await page.locator('#searchPanel').count() === 0, 'no Search tab or panel');
  const tabs = await page.locator('#mainTabToggle [role="tab"], [data-nav]').allTextContents(); // top bar tabs and (AGE454) sidebar entries
  ok(!tabs.some(t => /^Search/.test(t.trim())), `no Search tab button: ${tabs}`);
  await page.goto(`${base}/dashboard/search?q=foo`);
  await page.locator('.ht-search').waitFor();
  const landed = await at();
  ok(landed.path.endsWith('/dashboard/home/tickets') && landed.q.tq === 'foo', `old link lands on Tickets: ${JSON.stringify(landed)}`);
  ok(await page.locator('.ht-search').inputValue() === 'foo', 'the query is in the Tickets box');
  await page.goto(`${base}/dashboard/home`);
  await page.evaluate(() => localStorage.setItem('dashboard.searchPageState', JSON.stringify({ query: 'x' })));
  await page.goto(`${base}/dashboard/search`);
  await page.locator('.ht-search').waitFor();
  ok((await at()).path.endsWith('/dashboard/home/tickets'), 'a bare /dashboard/search lands on Tickets');

  // stills: a filter active, and dark
  await page.goto(`${base}/dashboard/home/tickets?hproject=bakery&tq=tf-&tlabel=auth&tblocked=1`);
  await page.locator('.ht-search').waitFor();
  await page.waitForTimeout(600);
  await page.screenshot({ path: 'docs/screenshots/tickets-filters-active.png' });
  await page.evaluate(() => localStorage.setItem('theme', 'dark'));
  await page.reload();
  await page.locator('.ht-search').waitFor();
  await page.waitForTimeout(600);
  await page.screenshot({ path: 'docs/screenshots/tickets-filters-dark.png' });
  await page.evaluate(() => localStorage.setItem('theme', 'light'));

  ok(!errors.length, `no page errors: ${errors.join('; ')}`);
  return 'tickets-filters e2e ok';
}
