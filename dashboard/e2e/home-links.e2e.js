// PRO147: a Home link goes to the thing it names, and Esc comes back to it.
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

  await overview();
  const shownRows = (await page.locator('[data-card="needs"] .hm-run-row').allTextContents()).join('|');

  // "and N more" lands on the first hidden item.
  await more.click();
  await settle();
  let f = await focused();
  ok(await view() === 'lanes' && (f.ask || f.review) && f.seen, `more lands on an item: ${JSON.stringify(f)}`);
  const hidden = /Question \d/.exec(f.text)?.[0];
  ok(hidden && !shownRows.includes(hidden), `the item is a hidden one: ${hidden}`);
  await back('ov-more-needs');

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

  // On the agenda "more": the first hidden Ready epic, in Lanes.
  await overview();
  const onAgenda = (await page.locator('[data-card="agenda"] .hm-run-id').allTextContents()).map(s => s.trim());
  await page.locator('[data-hm-key="ov-more-agenda"]').click();
  await settle();
  const landed = await page.evaluate(() => {
    const a = document.activeElement;
    const r = a.getBoundingClientRect();
    return { ids: [...a.querySelectorAll('[data-ticket]'), a].map(n => n.dataset.ticket).filter(Boolean), seen: r.bottom > 0 && r.top < innerHeight };
  });
  ok(await view() === 'lanes' && landed.seen && /^BAK7\d$/.test(landed.ids[0]) && !onAgenda.includes(landed.ids[0]), `agenda more lands on a hidden epic: ${JSON.stringify(landed)} shown ${onAgenda}`);
  await back('ov-more-agenda');

  // Finished lately "more": the Tickets table with the cursor on the first hidden one.
  await overview();
  await page.locator('[data-hm-key="ov-more-finished"]').click();
  await settle();
  ok(await view() === 'tickets', 'finished more opens Tickets');
  const foot = await page.locator('.ht-foot-id').textContent();
  ok(/^BAK9\d$/.test(foot), `the cursor is on a closed ticket: ${foot}`);
  await back('ov-more-finished');
  ok(!errors.length, `page errors: ${errors.join('; ')}`);
  return 'home-links e2e: OK';
}
