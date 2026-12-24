// PRO147: a Home link goes to the thing it names, and Esc comes back to it. PRO158: "and N more" opens the card in
// place. AGE474: a reading, a pick and the Needs you heading land on the Checks page, in both page layouts (questions
// and reviews open their ticket window).
//   D=$(mktemp -d); node dashboard/e2e/home-links-fixture.js $D
//   CH_HOME=$D PORT=3146 node serve.js &
//   playwright-cli open http://127.0.0.1:3146/dashboard/home
//   playwright-cli run-code --filename=dashboard/e2e/home-links.e2e.js    (throws on failure)
async (page) => {
  const ok = (cond, msg) => { if (!cond) throw new Error(`home-links e2e: ${msg}`); };
  const base = page.url().split('/dashboard')[0];
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`${base}/dashboard/home`);
  await page.evaluate(() => localStorage.clear());
  const settle = () => page.waitForTimeout(1000);
  const more = page.locator('[data-hm-key="ov-more-needs"]');
  const overview = async () => {
    await page.goto(`${base}/dashboard/home/overview?hproject=bakery`);
    await more.waitFor();
    await settle();
  };
  const view = () => page.evaluate(() => document.querySelector('.hm-view:not(.hm-leave)')?.dataset.view);
  const dialogOpen = () => page.evaluate(() => !!document.getElementById('taskDetailOverlay')?.offsetParent
    || getComputedStyle(document.getElementById('taskDetailOverlay')).display !== 'none');
  const focused = () => page.evaluate(() => {
    const a = document.activeElement;
    const r = a.getBoundingClientRect();
    return { ask: a.dataset.ask || '', review: a.dataset.review || '', key: a.dataset.hmKey || '', text: a.textContent.slice(0, 300), seen: r.bottom > 0 && r.top < innerHeight };
  });
  const back = async (key) => {
    await page.keyboard.press('Escape');
    await settle();
    ok(await view() === 'overview', `Esc returns to Overview (${await view()})`);
    ok((await focused()).key === key, `focus is back on ${key}: ${(await focused()).key}`);
  };

  // AGE474: the named item on the Checks page: the sidebar look selects and focuses its card, the top bar look opens its
  // row and focuses the toggle; it is lit and nothing covers it.
  const landedOn = async (key, layout, what) => {
    const node = layout === 'side' ? `#checksMain .ck-card[data-ck-card="${key}"]` : `#checksMain .ck-row[data-ck-id="${key}"]`;
    await page.waitForFunction((q) => document.querySelector(q)?.classList.contains('hm-landed'), node, { timeout: 3000 });
    await settle();
    const t = await page.evaluate(([q, lay]) => {
      const n = document.querySelector(q);
      const stop = lay === 'side' ? n : n.querySelector(':scope > .ck-row-head > .ck-row-toggle');
      const r = stop.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { focused: document.activeElement === stop, chosen: lay === 'side' ? n.getAttribute('aria-selected') === 'true' : n.classList.contains('ck-open'),
        seen: r.top >= 0 && r.bottom <= innerHeight && (stop === hit || stop.contains(hit) || n.querySelector(':scope > .ck-row-head')?.contains(hit) === true) };
    }, [node, layout]);
    ok(t.focused && t.chosen && t.seen, `${what}: ${key} is chosen, focused and in sight: ${JSON.stringify(t)}`);
  };
  const onChecks = () => page.evaluate(() => !!document.getElementById('checksPanel')?.classList.contains('active'));

  // "and N more" opens each card in place: Enter, arrows into the new rows, Esc closes.
  await overview();
  for (const card of ['needs', 'running', 'agenda', 'finished', 'notes']) {
    const rows = page.locator(`[data-card="${card}"] .hm-run-row:not(.hm-run-leaving)`);
    const btn = page.locator(`[data-hm-key="ov-more-${card}"]`);
    const before = await rows.count();
    const label = (await btn.textContent()).trim();
    const hiddenCount = Number(/^and (\d+) more/.exec(label)?.[1]);
    ok(hiddenCount > 0, `${card} has an "and N more": ${label}`);
    ok(await btn.getAttribute('aria-expanded') === 'false', `${card}: closed`);
    await btn.focus();
    await page.keyboard.press('Enter');
    await settle();
    ok(await view() === 'overview', `${card}: more stays on Overview (${await view()})`);
    ok(await rows.count() === before + hiddenCount, `${card}: ${before} + ${hiddenCount} rows, got ${await rows.count()}`);
    ok((await btn.textContent()).trim() === 'Show fewer' && await btn.getAttribute('aria-expanded') === 'true', `${card}: Show fewer, expanded`);
    ok((await focused()).key === `ov-more-${card}`, `${card}: the focus stays on the button`);
    await page.keyboard.press('ArrowUp');
    const up = await page.evaluate(() => [...document.activeElement.closest('.hm-ov-card').querySelectorAll('.hm-run-row')].indexOf(document.activeElement.closest('.hm-run-row')));
    ok(up === before + hiddenCount - 1, `${card}: ArrowUp reaches the last new row (${up})`);
    await page.keyboard.press('ArrowDown');
    ok((await focused()).key === `ov-more-${card}`, `${card}: ArrowDown goes back to the button`);
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Escape');
    await settle();
    ok((await focused()).key === `ov-more-${card}`, `${card}: Esc returns the focus to the button: ${(await focused()).key}`);
    ok(await rows.count() === before && (await btn.textContent()).trim() === label, `${card}: closed again`);
  }
  ok(await page.locator('[data-card="finished"] .hm-ov-dayhead').count() === 1, 'one heading per day');

  // An open card survives the refresh, its new rows work like the first, and Esc from a followed row finds it open.
  await more.click();
  await page.waitForTimeout(6500);
  ok(await more.getAttribute('aria-expanded') === 'true', 'still open after the refresh');
  const all = page.locator('[data-card="needs"] .hm-run-row .hm-run-id');
  const keys = await all.evaluateAll(ns => ns.map(n => n.dataset.hmKey));
  ok(keys.length > 4, `every Needs you row is listed: ${keys.length}`);
  const jumped = [];
  for (const key of keys) {
    await page.locator(`[data-hm-key="${key}"]`).focus();
    const row = await page.locator(`[data-hm-key="${key}"]`).evaluate(n => ({ kind: n.closest('.hm-run-row')?.dataset.kind, id: n.dataset.ticket || n.textContent.trim() }));
    await page.keyboard.press('Enter');
    if (row.kind === 'review' || row.kind === 'question') {
      await page.waitForTimeout(900);
      // PRO162: a review opens its ticket window on the checks; AGE431: a question on its card.
      ok(await dialogOpen() && await view() === 'overview', `${key} opens the ticket window over Overview`);
      await page.keyboard.press('Escape');
      await settle();
      ok((await focused()).key === key, `${key}: Esc returns the focus to the row: ${(await focused()).key}`);
      continue;
    }
    ok(await onChecks(), `${key} (${row.kind}) opens Checks`);
    await landedOn(row.kind === 'pick' ? `pick:${row.id}` : `interp:${row.id}#I1`, 'side', row.kind);
    jumped.push(row.kind);
    await back(key);
  }
  ok(jumped.sort().join() === 'pick,reading', `a reading and a pick jumped to Checks: ${jumped}`);

  // The same jumps, the Needs you heading, and a filter that hides the target, in both looks.
  const notes = [];
  for (const layout of ['side', 'top']) {
    await page.evaluate((l) => { localStorage.setItem('dashboard.layout', l); localStorage.setItem('checks.area', 'done'); }, layout); // a filter that keeps checks only
    await overview();
    await page.locator('[data-hm-key="ov-more-needs"]').click();
    await settle();
    for (const [kind, item] of [['reading', 'interp:BAK301#I1'], ['pick', 'pick:BAK302']]) {
      const link = page.locator(`[data-card="needs"] .hm-run-row[data-kind="${kind}"] .hm-run-id`);
      const key = await link.getAttribute('data-hm-key');
      await link.focus();
      await page.keyboard.press('Enter');
      ok(await onChecks(), `${layout}: the ${kind} row opens Checks`);
      await landedOn(item, layout, `${layout} ${kind}`);
      ok(await page.evaluate(() => !localStorage.getItem('checks.area')), `${layout}: the filter that hid the ${kind} is cleared`);
      await back(key);
      if (await more.getAttribute('aria-expanded') !== 'true') { await more.click(); await settle(); }
    }
    await page.locator('[data-hm-key="ov-head-needs"]').focus();
    await page.keyboard.press('Enter');
    await settle();
    ok(await onChecks(), `${layout}: the Needs you heading opens Checks`);
    await back('ov-head-needs');
    await overview();
    await page.locator('[data-hm-key="strip-for-you"]').click();
    await settle();
    ok(await onChecks(), `${layout}: the For you strip item opens Checks`);
    await back('strip-for-you');
    // The agenda heading goes to its section (opened), or to Up next in the top bar look.
    await overview();
    await page.locator('[data-hm-key="ov-head-agenda"]').click();
    const target = layout === 'side' ? 'ready' : 'upnext';
    await page.locator(`[data-hl-sec="${target}"]`).waitFor();
    await settle();
    ok(await view() === 'lanes' && await page.evaluate((s) => document.activeElement?.dataset.hlSec === s, target), `${layout}: the agenda heading focuses ${target}`);
    if (layout === 'side') ok(await page.locator('[data-hl-sec="ready"] > .hr-fold').getAttribute('data-open') === 'true', 'and opens it');
  }
  await page.evaluate(() => localStorage.setItem('dashboard.layout', 'side'));
  await overview();

  // A remembered scroll never wins over a link: leave Lanes, every section open, scrolled to its end, then follow the
  // agenda heading: it lands on Ready, just below the section nav.
  await page.locator('#sideNav [data-nav="lanes"]').click(); // AGE454: Home's own row of view tabs is hidden; the views are nav entries
  await page.locator('.hl [data-ck-bulk="open-all"]').click();
  await settle();
  await page.evaluate(() => { document.querySelector('.hm-centre').scrollTop = 1e6; });
  await settle();
  ok(await page.evaluate(() => document.querySelector('.hm-centre').scrollTop > 300), 'Lanes is left scrolled down');
  await page.reload();
  await settle();
  await overview();
  await page.locator('[data-hm-key="ov-head-agenda"]').click();
  await page.locator('[data-hl-sec="ready"]').waitFor();
  await page.waitForTimeout(2000);
  const gap = await page.evaluate(() => document.querySelector('[data-hl-sec="ready"]').getBoundingClientRect().top
    - document.querySelector('.hm-view:not(.hm-leave) .hl-nav').getBoundingClientRect().bottom);
  ok(gap >= -1 && gap <= 24, `the agenda heading lands Ready just below the section nav: ${gap}px`);
  await overview();

  // A question row: Enter opens its ticket window on the question card with its options.
  const row = page.locator('[data-card="needs"] .hm-run-row[data-kind="question"]').first();
  const idKey = await row.locator('.hm-run-id').getAttribute('data-hm-key');
  await row.locator('.hm-run-id').focus();
  await page.keyboard.press('Enter');
  await settle();
  ok(await dialogOpen() && await page.evaluate(() => !!document.activeElement.closest('#tdBody .td-ask-list') && /Round/.test(document.activeElement.closest('li').textContent)),
    'the window is on the question card with its options');
  await page.keyboard.press('Escape');
  await settle();
  ok((await focused()).key === idKey, 'Esc returns the focus to the row');

  // Shift+Enter opens the plain ticket window (no landing).
  await page.keyboard.press('Shift+Enter');
  await settle();
  ok(await dialogOpen() && await view() === 'overview', 'Shift+Enter opens the ticket');
  await page.keyboard.press('Escape');
  await settle();

  // PRO162: a review row opens its ticket window on the checks (Overview stays behind it), with everything the
  // Plan page shows for a check; Esc closes it and the focus returns to the row.
  await overview();
  const reviewRow = page.locator('[data-card="needs"] .hm-run-row[data-kind="review"]').first();
  await reviewRow.locator('.hm-run-title').click();
  await settle();
  ok(await dialogOpen(), 'the review row opens the ticket window');
  ok(await view() === 'overview', `Overview stays behind the window (${await view()})`);
  const win = await page.evaluate(() => {
    const box = document.querySelector('#tdBody .td-review');
    const r = box?.getBoundingClientRect();
    const a = document.activeElement;
    return { tab: document.querySelector('.td-tab.active')?.dataset.tab, seen: !!r && r.top < innerHeight && r.bottom > 0,
      onCheck: a.matches('.td-check-grid .rp-check-pass input') && !a.checked, aria: a.getAttribute('aria-label'),
      rows: box?.querySelectorAll('.rp-check-row .rp-check-pass input').length,
      what: [...document.querySelectorAll('#tdBody .td-check-grid .rp-check-what')].map(n => n.innerText.trim()) };
  });
  ok(win.tab === 'essentials' && win.seen, `the checks are in view on Essentials: ${JSON.stringify(win)}`);
  ok(win.onCheck && /It prints/.test(win.aria), `the focus is on the first unticked check: ${win.aria}`);
  ok(win.rows === 2, `both checks are drawn: ${win.rows}`);
  ok(/Receipt board/.test(win.what[0]) && /No video: a printer/.test(win.what[0]) && /Agent verified/.test(win.what[0]), `the check shows its board link, no-video reason and agent badge: ${win.what[0]}`);
  // Parity: the same check on the Checks page reads the same.
  await page.keyboard.press('Escape');
  await settle();
  ok(!(await dialogOpen()), 'Esc closes the window');
  ok(await page.evaluate(() => !!document.activeElement.closest('.hm-run-row[data-kind="review"]')), `the focus is back on the review row: ${(await focused()).key}`);
  await page.goto(`${base}/dashboard/checks`);
  await page.locator('#checksMain .ck-card[data-ck-card="BAK90"]').click();
  await settle();
  const onPage = await page.evaluate(() => [...document.querySelectorAll('#checksMain .ck-detail .rp-checks .rp-check-what')].map(n => n.innerText.trim()));
  ok(JSON.stringify(onPage) === JSON.stringify(win.what), `the window and the Checks page show the same checks: ${JSON.stringify(onPage)} vs ${JSON.stringify(win.what)}`);
  // Guard (sibling-gap): every review entry on the Overview opens the window with its checks.
  await overview();
  await page.locator('[data-hm-key="ov-more-needs"]').click();
  await settle();
  const ids = await page.locator('[data-card="needs"] .hm-run-row[data-kind="review"] button[data-ticket]').evaluateAll(b => b.map(x => x.dataset.ticket));
  ok(ids.length >= 2, `the Needs you card lists reviews: ${ids}`);
  for (const id of ids) {
    await page.locator(`[data-card="needs"] .hm-run-row[data-kind="review"]:has(button[data-ticket="${id}"]) .hm-run-title`).click();
    await settle();
    const n = await page.evaluate(() => document.querySelectorAll('#tdBody .td-check-grid .rp-check-row .rp-check-pass input').length);
    ok(await dialogOpen() && n > 0, `${id}: the window opens with its checks (${n})`);
    await page.keyboard.press('Escape');
    await settle();
  }

  // PRO189: a long result and a first unticked check deep in the grid: the focused checkbox is inside the visible
  // pane (not just the review box overlapping the window), and a later rebuild of the same ticket keeps it there.
  await overview();
  await page.locator('[data-hm-key="ov-more-needs"]').click();
  await settle();
  await page.locator('[data-card="needs"] .hm-run-row[data-kind="review"]:has(button[data-ticket="BAK80"]) .hm-run-title').click();
  await settle();
  const inPane = () => page.evaluate(() => {
    const a = document.activeElement.getBoundingClientRect();
    const p = document.querySelector('#tdBody .td-tab-panes').getBoundingClientRect();
    return { aria: document.activeElement.getAttribute('aria-label'), inside: a.height > 0 && a.top >= p.top && a.bottom <= p.bottom,
      a: [a.top, a.bottom], pane: [p.top, p.bottom], lines: document.querySelectorAll('#tdBody .td-review .rp-result-line, #tdBody .td-review li').length };
  });
  let deep = await inPane();
  ok(/Till step 25 /.test(deep.aria) && deep.inside, `BAK80: the first check to do is focused and inside the visible pane: ${JSON.stringify(deep)}`);
  await page.waitForTimeout(3000); // a live refresh / URL sync re-open must not move it back
  deep = await inPane();
  ok(/Till step 25 /.test(deep.aria) && deep.inside, `BAK80: still inside the pane after a refresh: ${JSON.stringify(deep)}`);
  await page.keyboard.press('Space');
  await settle();
  ok(await page.evaluate(() => [...document.querySelectorAll('#tdBody .td-check-grid input')].find(i => /Till step 25 /.test(i.getAttribute('aria-label')))?.checked), 'Space ticks the focused check');
  await page.keyboard.press('Escape');
  await settle();

  ok(!errors.length, `page errors: ${errors.join('; ')}`);
  return `home-links e2e: OK (${notes.join('; ')})`;
}
