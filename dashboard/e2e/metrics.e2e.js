// Metrics tab smoke test against the mock server.
//   PORT=3140 node dashboard/e2e/serve-mock.js &
//   playwright-cli open http://localhost:3140/dashboard/
//   playwright-cli run-code --filename=dashboard/e2e/metrics.e2e.js     (prints "metrics e2e ok" or throws)
// Body is a single async function of `page` (playwright-cli run-code contract).
async (page) => {
  const base = 'http://localhost:3140/dashboard';
  const ok = (cond, msg) => { if (!cond) throw new Error(`metrics e2e: ${msg}`); };
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${base}/`);
  await page.click('#metricsTabBtn');
  await page.waitForSelector('.mc-insight');
  ok(await page.getAttribute('#metricsTabBtn', 'aria-current') === 'page', 'nav entry marked as the current page (AGE454: the sidebar entries use aria-current, the top bar tabs aria-selected)');
  ok(page.url().endsWith('/dashboard/metrics'), `url is /metrics, got ${page.url()}`);
  ok((await page.locator('.mc-tile').count()) === 12, '8 headline tiles + 4 cost tiles');
  // Cost section: tiles with $ at API prices, per-ticket / per-epic / per-shipped tables.
  ok((await page.locator('#mcH-cost').count()) === 1, 'Cost section heading');
  ok((await page.locator('.mc-tile:has-text("Total at API prices") .mc-tile-value').innerText()) === '$412.50', 'total cost tile');
  ok((await page.locator('[aria-label="Cost per ticket"] tbody tr').count()) === 3, 'cost per ticket rows');
  ok((await page.locator('[aria-label="Cost per ticket"] tbody tr').first().innerText()).includes('$88.40'), 'top ticket cost shown');
  ok((await page.locator('.mc-note:has-text("Limit hits")').innerText()).includes("a week's limit ≈ $295"), 'limits line with the calibrated week');
  ok((await page.locator('[aria-label="Cost per ticket"] thead th').allInnerTexts()).some((t) => /% wk/i.test(t)), '% wk column when calibrated');
  ok(/% wk/i.test((await page.locator('[aria-label="Cost per ticket"] thead th').allInnerTexts())[3] || ''), '% wk sits right after Cost, visible without scrolling');
  ok((await page.locator('[aria-label="Cost per ticket"] tbody tr').first().innerText()).includes('30.0%'), 'top ticket share of a week');
  ok((await page.locator('[aria-label="Cost per epic"] tbody tr').count()) === 1, 'epic row');
  ok((await page.locator('[aria-label="Cost per shipped ticket by model label"] tbody tr').count()) === 3, 'per-shipped rows by label');
  ok((await page.locator('[aria-label="Likely cost per ticket by model label"] tbody tr').count()) === 3, 'likely cost rows by label');
  ok((await page.locator('.mc-stage.is-bottleneck').count()) === 1, 'one bottleneck stage highlighted');
  // Where in-progress time went: five-part bar with legend, a plain verdict and a contents row, and a per-ticket table.
  ok((await page.locator('.mc-splitbar').count()) === 2, 'typical bar and total bar');
  ok((await page.locator('.mc-splitbar').first().getAttribute('aria-label')).startsWith('Average ticket'), 'typical bar leads');
  ok((await page.locator('.mc-splitbar').first().locator('.mc-split').count()) === 5, 'typical bar has five segments');
  ok((await page.locator('.mc-splitkey').count()) === 5, 'split legend has five entries');
  const splitLabel = await page.locator('.mc-splitbar').last().getAttribute('aria-label');
  ok(/left in progress 2\sd\s16\sh/.test(splitLabel), `split bar label carries days and hours, got "${splitLabel}"`); // no-break spaces
  ok(/waited their turn behind another ticket of the same run/.test(await page.locator('.mc-verdict').innerText()), 'time card opens with the plain verdict');
  ok((await page.locator('.mc-nav-link').count()) >= 12, 'contents row has a link per section plus Likely cost per ticket');
  await page.locator('.mc-nav-link:has-text("Likely cost per ticket")').click();
  ok(await page.evaluate(() => document.activeElement && document.activeElement.id) === 'mcC-likely-cost', 'a contents link jumps to its card and focuses it');
  ok(!(await page.locator('.mc-stale').count()), 'no out-of-date banner against a current payload');
  ok((await page.locator('[aria-label="Where in-progress time went"] tbody tr').count()) === 3, 'split table rows');
  ok((await page.locator('[aria-label="Where in-progress time went"] tbody tr').first().innerText()).includes('AGE12'), 'most idle ticket first');
  await page.waitForSelector('.mc-svg');
  ok((await page.locator('.mc-chart .mc-svg').count()) >= 8, 'charts drawn');
  ok((await page.locator('.mc-chart table').count()) >= 8, 'every chart has a hidden table');
  ok((await page.locator('.mc-chart svg[role="img"][aria-label]').count()) >= 8, 'charts are labelled');

  // Range + project persist in the URL; Tasks facets keep their own params.
  await page.click('.mc-seg-btn[data-range="7d"]');
  await page.waitForFunction(() => location.search.includes('mrange=7d'));
  await page.selectOption('#mcProject', 'my-app');
  await page.waitForFunction(() => location.search.includes('mproject=my-app'));
  await page.reload();
  await page.waitForSelector('.mc-insight');
  ok(await page.getAttribute('.mc-seg-btn[data-range="7d"]', 'aria-pressed') === 'true', 'range restored from URL');
  ok(await page.inputValue('#mcProject') === 'my-app', 'project restored from URL');

  await page.waitForSelector('#metricsMain[aria-busy="false"]');
  // Sortable table: Enter on a header button flips aria-sort, focus stays on it.
  await page.focus('#mcRecentHost th:has-text("Stalls") button');
  await page.keyboard.press('Enter');
  const sortVal = await page.getAttribute('#mcRecentHost th:has-text("Stalls")', 'aria-sort');
  ok(sortVal === 'descending', `sorted by stalls desc, got ${sortVal}`);
  await page.keyboard.press('Space');
  ok(await page.getAttribute('#mcRecentHost th:has-text("Stalls")', 'aria-sort') === 'ascending', 'sorted by stalls asc');

  // Ticket link opens the ticket detail (fixtures know T-ids only; an unknown id toasts instead).
  await page.locator('.mc-link').first().focus();
  await page.keyboard.press('Enter');

  // Refresh data shows the busy state, then a note.
  await page.click('#mcRefresh');
  ok(await page.getAttribute('#mcRefresh', 'aria-busy') === 'true', 'refresh busy');
  await page.waitForSelector('.mc-note.ok');

  // Hotkey (AGE488): Ctrl+<the number on Metrics' button> from another tab: 9 in the sidebar, 7 in the top bar.
  await page.click('#tasksTabBtn');
  const metricsKey = await page.evaluate(() => document.querySelector('[data-nav="metrics"] > .tab-shortcut')?.textContent.replace(/\D/g, ''));
  if (!/^[79]$/.test(metricsKey || '')) throw new Error(`metrics e2e: Metrics has no Cmd number badge (${metricsKey})`);
  await page.keyboard.press(`Control+${metricsKey}`);
  await page.waitForSelector('#metricsPanel.active');

  // Narrow viewport: no horizontal page scroll.
  await page.setViewportSize({ width: 420, height: 900 });
  await page.waitForTimeout(400);
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= 421 && document.getElementById('metricsPanel').scrollWidth <= 421), 'no horizontal overflow at 420px');
  ok(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  return 'metrics e2e ok';
}
