// PRO147: a Home link goes to the thing it names, and Esc comes back to it. PRO158: "and N more" opens the card in
// place, and every jump lands with the target's top just below the Lanes section nav.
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

  // The landed card's title is inside the window and below the section nav.
  const titleSeen = async (what) => {
    const t = await page.evaluate(() => {
      const a = document.activeElement;
      const title = a.querySelector(':scope > .rp-title');
      const r = title.getBoundingClientRect();
      const zone = a.closest('.hm-centre');
      return { top: r.top, bottom: r.bottom, cardTop: a.getBoundingClientRect().top,
        atEnd: zone.scrollTop + zone.clientHeight >= zone.scrollHeight - 2, nav: document.querySelector('.hm-view:not(.hm-leave) .hl-nav').getBoundingClientRect().bottom,
        height: innerHeight, cardHeight: a.offsetHeight, titleMarked: title.classList.contains('hm-landed'), cardMarked: a.classList.contains('hm-landed') };
    });
    ok(t.top >= t.nav && t.bottom <= t.height, `${what}: the title is on screen below the nav: ${JSON.stringify(t)}`);
    ok(t.atEnd || (t.cardTop >= t.nav && t.cardTop - t.nav <= 24), `${what}: the card starts just below the nav: ${JSON.stringify(t)}`);
    return t;
  };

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

  // An open card survives the refresh, its new rows work like the first, and Esc from Lanes finds it open.
  await more.click();
  await page.waitForTimeout(6500);
  ok(await more.getAttribute('aria-expanded') === 'true', 'still open after the refresh');
  const all = page.locator('[data-card="needs"] .hm-run-row .hm-run-id');
  const keys = await all.evaluateAll(ns => ns.map(n => n.dataset.hmKey));
  ok(keys.length > 4, `every Needs you row is listed: ${keys.length}`);
  let tall = 0;
  for (const key of keys) {
    await page.locator(`[data-hm-key="${key}"]`).focus();
    await page.keyboard.press('Enter');
    await page.waitForTimeout(900);
    ok(await view() === 'lanes', `${key} opens Lanes`);
    const t = await titleSeen(key);
    if (t.cardHeight > 720) { tall++; ok(t.titleMarked && !t.cardMarked, `${key}: only the title of a tall card is marked: ${JSON.stringify(t)}`); }
    await back(key);
  }
  ok(tall >= 1, 'one landed card is taller than the window');

  // A question hidden by a For you tag chip: the filter is cleared and its card is landed on.
  await page.evaluate(() => localStorage.setItem('forYou.tag', 'design'));
  await overview();
  const other = page.locator('[data-card="needs"] .hm-run-row[data-kind="question"]', { hasText: 'Question 2' });
  const otherKey = await other.locator('.hm-run-id').getAttribute('data-hm-key');
  await other.locator('.hm-run-id').focus();
  await page.keyboard.press('Enter');
  await settle();
  ok((await focused()).ask && /Question 2/.test((await focused()).text), `the filtered question is landed on: ${JSON.stringify(await focused())}`);
  ok(!await dialogOpen(), 'no ticket window');
  ok(await page.evaluate(() => !localStorage.getItem('forYou.tag')), 'the tag filter is cleared');
  await titleSeen('filtered question');
  await back(otherKey);

  // A remembered scroll never wins over a link: leave Lanes scrolled to its end, then follow a row.
  await page.locator('[data-hm-key="view-lanes"]').click();
  await settle();
  await page.evaluate(() => { document.querySelector('.hm-centre').scrollTop = 1e6; });
  await settle();
  await page.reload();
  await settle();
  await overview();

  // A question row: Enter opens the question with its options, and no ticket window.
  const row = page.locator('[data-card="needs"] .hm-run-row[data-kind="question"]').first();
  const idKey = await row.locator('.hm-run-id').getAttribute('data-hm-key');
  await row.locator('.hm-run-id').focus();
  await page.keyboard.press('Enter');
  await settle();
  f = await focused();
  ok(f.ask && f.seen && /Round/.test(f.text), `the question card is focused: ${JSON.stringify(f)}`);
  ok(!await dialogOpen(), 'no ticket window');
  await back(idKey);

  // Shift+Enter and "Open ticket" open the ticket.
  await page.keyboard.press('Shift+Enter');
  await settle();
  ok(await dialogOpen() && await view() === 'overview', 'Shift+Enter opens the ticket');
  await page.keyboard.press('Escape');
  await settle();
  await row.locator('.hm-ov-open').click();
  await settle();
  ok(await dialogOpen(), 'Open ticket opens the ticket');
  await page.keyboard.press('Escape');
  await settle();

  // A review row (the oldest, so shown first) opens its checks.
  await overview();
  await page.locator('[data-card="needs"] .hm-run-row[data-kind="review"] .hm-run-title').first().click();
  await settle();
  f = await focused();
  ok(f.review === 'BAK90' && /It prints/.test(f.text), `the review card is open on its checks: ${JSON.stringify(f)}`);

  ok(!errors.length, `page errors: ${errors.join('; ')}`);
  return 'home-links e2e: OK';
}
