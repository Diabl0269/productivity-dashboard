// PRO141: Home comes back as it was left: across the tab bar, a reload and a bare /dashboard/home.
//   D=$(mktemp -d); node dashboard/e2e/home-memory-fixture.js $D
//   CH_HOME=$D PORT=3145 node serve.js &
//   playwright-cli open http://127.0.0.1:3145/dashboard/home
//   playwright-cli run-code --filename=dashboard/e2e/home-memory.e2e.js    (throws on failure)
async (page) => {
  const ok = (cond, msg) => { if (!cond) throw new Error(`home-memory e2e: ${msg}`); };
  const base = page.url().split('/dashboard')[0];
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setViewportSize({ width: 1280, height: 520 });
  await page.goto(`${base}/dashboard/home`);
  await page.evaluate(() => localStorage.clear());
  await page.goto(`${base}/dashboard/home`);
  const view = () => page.evaluate(() => document.querySelector('.hm-view:not(.hm-leave)')?.dataset.view);
  const place = () => page.locator('.hm-where').getAttribute('title');
  const top = () => page.evaluate(() => document.querySelector('.hm-centre').scrollTop);
  const settle = () => page.waitForTimeout(900);

  // Map: pick a place by link, then Tickets with a filter and a table scroll, then Lanes scrolled.
  await page.goto(`${base}/dashboard/home/map?where=counter&hproject=bakery`);
  await page.locator('.hm-where[data-on="true"]').waitFor();
  const picked = await place();
  await page.locator('#sideNav [data-nav="tickets"]').click();
  await page.locator('[data-hm-key="state-waiting"], [data-hm-key="state-all"]').first().waitFor();
  await page.locator('[data-hm-key="type-epic"]').click();
  await settle();
  await page.evaluate(() => { document.querySelector('.ht-scroll').scrollTop = 600; });
  await page.locator('#sideNav [data-nav="lanes"]').click();
  await page.locator('.hl-sec').first().waitFor();
  await page.locator('.hl [data-ck-bulk="open-all"]').click(); // AGE474: sections start closed; opened ones are remembered
  await settle();
  await page.evaluate(() => { document.querySelector('.hm-centre').scrollTop = 300; });
  await settle();
  const lanesTop = await top();
  ok(lanesTop > 100, `Lanes should be long enough to scroll (got ${lanesTop})`);

  const checkLanes = async (how) => {
    await page.locator('.hl-sec').first().waitFor();
    await settle();
    ok(await view() === 'lanes', `${how}: view is ${await view()}`);
    ok(await place() === picked, `${how}: place is "${await place()}"`);
    ok(Math.abs(await top() - lanesTop) <= 2, `${how}: scroll is ${await top()}, left at ${lanesTop}`);
  };

  // AGE454: Home's views are entries of their own, so each entry comes back as it was left; Cmd+1 keeps the last view.
  await page.locator('#tasksTabBtn').click();
  await page.locator('#sideNav [data-nav="lanes"]').click();
  await checkLanes('sidebar away and back');
  await page.reload();
  await checkLanes('reload');
  await page.goto(`${base}/dashboard/tasks`);
  await page.goto(`${base}/dashboard/home`);
  await checkLanes('bare /dashboard/home');
  await page.goto(`${base}/dashboard/tasks`);
  await page.keyboard.press('Control+1');
  await checkLanes('opened elsewhere, then Ctrl+1');

  await page.locator('#sideNav [data-nav="tickets"]').click();
  await settle();
  await page.reload();
  await page.locator('.ht-row').first().waitFor();
  await settle();
  ok(await page.locator('[data-hm-key="type-epic"]').getAttribute('aria-pressed') === 'true', 'the ticket filter is back');
  const tableTop = await page.evaluate(() => document.querySelector('.ht-scroll').scrollTop);
  ok(tableTop > 300, `the ticket table scroll is back (got ${tableTop})`);

  // An open Lanes fold comes back too, and a closed one stays closed.
  await page.locator('#sideNav [data-nav="lanes"]').click();
  const fold = (id) => page.locator(`[data-hl-sec="${id}"] > .hr-fold`).getAttribute('data-open');
  await page.locator('[data-hl-sec="auto"] > .hr-fold-row .hr-fold-btn').click();
  await page.waitForTimeout(400);
  await page.reload();
  await page.locator('[data-hl-sec="lanes"] > .hr-fold').waitFor({ state: 'attached' });
  await settle();
  ok(await fold('ready') === 'true' && await fold('lanes') === 'true' && await fold('auto') === 'false', `the folds come back: ${await fold('ready')} ${await fold('auto')} ${await fold('lanes')}`);
  // The notes list (on the Checks page since AGE474) is still open after leaving it, and after a reload there.
  await page.locator('#sideNav [data-nav="checks"]').click();
  await page.getByRole('button', { name: 'Show notes' }).click();
  await page.locator('#sideNav [data-nav="lanes"]').click();
  await settle();
  await page.locator('#sideNav [data-nav="checks"]').click();
  await page.getByRole('button', { name: 'Hide notes' }).waitFor({ timeout: 5000 });
  await page.reload();
  await page.getByRole('button', { name: 'Hide notes' }).waitFor({ timeout: 5000 });
  await page.locator('#sideNav [data-nav="lanes"]').click();
  await settle();

  // A link that names a place wins over what is remembered.
  await page.goto(`${base}/dashboard/home/map?where=display&hproject=bakery`);
  await page.locator('.hm-where[data-on="true"]').waitFor();
  ok(await place() !== picked && /Display/.test(await place()), `?where= wins: ${await place()}`);
  // A cleared place stays cleared.
  await page.keyboard.press('Escape');
  await page.goto(`${base}/dashboard/home`);
  await settle();
  ok(await view() === 'map', 'the view is kept after Esc');
  ok(await page.locator('.hm-where').getAttribute('data-on') === 'false', 'the cleared place stays cleared');
  ok(!errors.length, `page errors: ${errors.join('; ')}`);
  return 'home-memory e2e: OK';
}
