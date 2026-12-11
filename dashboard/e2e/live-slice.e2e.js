// PRO168: the dashboard loads the live slice (archive tickets as stubs) and loads an archived ticket in full on demand.
// Against the real serve.js on a synthetic CH_HOME:
//   D=$(mktemp -d); node dashboard/e2e/live-slice-fixture.js $D
//   CH_HOME=$D node serve.js 3146 &        (stop it by its pid when done)
//   playwright-cli open http://127.0.0.1:3146/dashboard/
//   playwright-cli run-code --filename=dashboard/e2e/live-slice.e2e.js    (throws on failure)
async (page) => {
  const ok = (cond, msg) => { if (!cond) throw new Error(`live-slice e2e: ${msg}`); };
  const origin = page.url().match(/^https?:\/\/[^/]+/)[0];
  const errors = [];
  const tasksRequests = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('request', (r) => { if (/\/tasks\.json/.test(r.url())) tasksRequests.push(r.url()); });
  await page.goto(`${origin}/dashboard/`);
  const state = await page.evaluate(async () => {
    const m = await import('/dashboard/js/tasks-main.js');
    const h = await import('/dashboard/js/http-loader.js');
    for (let i = 0; i < 100; i++) {
      if (Object.values(m.taskState.tasks).flat().length > 0 && h.getLastTaskContent()) break;
      await new Promise(r => setTimeout(r, 100));
    }
    const arch = m.taskState.tasks.archive || [];
    return { stubs: arch.map(t => [t.taskId, t.stub === true, t.description || '']), etag: h.getLastTaskEtag() };
  });
  ok(tasksRequests.some(u => u.includes('scope=live')), `the first load asked for the live slice: ${tasksRequests}`);
  ok(state.stubs.length === 3 && state.stubs.every(([, stub, desc]) => stub && !desc), `archived tickets are stubs: ${JSON.stringify(state.stubs)}`);
  ok(/-live/.test(state.etag || ''), `the tag is the live representation: ${state.etag}`);

  // PRO148: the archived title is found by Home > Tickets with "show done" on (free text loads the archive in full),
  // and its description matches. (This used to be the Search tab.)
  await page.goto(`${origin}/dashboard/home/tickets?tdone=1`);
  const box = page.locator('.ht-search');
  const rowsEl = page.locator('.ht-body .ht-row:not(.ht-group)');
  await box.waitFor({ timeout: 10000 });
  await box.fill('zebra-marker');
  await page.waitForFunction(() => document.querySelectorAll('.ht-body .ht-row:not(.ht-group)').length === 3, null, { timeout: 10000 });
  const rows = await rowsEl.count();
  ok(rows === 3, `the description search found the three archived tickets once filled: ${rows}`);
  await box.fill('pomegranate');
  await page.waitForFunction(() => document.querySelectorAll('.ht-body .ht-row:not(.ht-group)').length === 1, null, { timeout: 10000 });
  ok(/Old archived pomegranate/.test(await rowsEl.first().innerText()), 'the archived title is found');

  // Opening it shows the full description.
  await rowsEl.first().locator('.ht-title').click({ force: true });
  await page.keyboard.press('Enter');
  await page.locator('#taskDetailOverlay.visible').waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll('#taskDetailOverlay textarea')].some(t => t.value.includes('pomegranate-zebra-marker')), null, { timeout: 10000 });

  // A fresh page that has not searched: opening a stub fills just that ticket.
  await page.goto(`${origin}/dashboard/`);
  const opened = await page.evaluate(async () => {
    const m = await import('/dashboard/js/tasks-main.js');
    const d = await import('/dashboard/js/task-detail.js');
    for (let i = 0; i < 100 && !(m.taskState.tasks.archive || []).length; i++) await new Promise(r => setTimeout(r, 100));
    const t = m.taskState.tasks.archive.find(x => x.taskId === 'LV11');
    const was = t.stub === true && !t.description;
    d.openTaskDetail(t, { focusTitle: false });
    for (let i = 0; i < 100 && t.stub === true; i++) await new Promise(r => setTimeout(r, 100));
    return { was, now: t.stub, desc: t.description };
  });
  ok(opened.was && opened.now === false && /quince-zebra-marker/.test(opened.desc), `opening a stub loaded it in full: ${JSON.stringify(opened)}`);
  ok(!errors.length, `no page errors: ${errors.join('; ')}`);
  return JSON.stringify({ tasksRequests });
}
