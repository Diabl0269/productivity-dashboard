// PRO201: searching the archive asks the server (GET /api/tickets/search) and never downloads the whole archive.
// Uses the live-slice fixture (three archived tickets whose descriptions hold a marker word each). Against the real serve.js:
//   D=$(mktemp -d); node dashboard/e2e/live-slice-fixture.js $D
//   CH_HOME=$D node serve.js 3147 &        (stop it by its pid when done)
//   playwright-cli open http://127.0.0.1:3147/dashboard/
//   playwright-cli run-code --filename=dashboard/e2e/archive-search.e2e.js    (throws on failure)
async (page) => {
  const ok = (cond, msg) => { if (!cond) throw new Error(`archive-search e2e: ${msg}`); };
  const origin = page.url().match(/^https?:\/\/[^/]+/)[0];
  const errors = [];
  const requests = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('request', (r) => { if (/\/api\/tickets/.test(r.url())) requests.push(r.url()); });
  await page.goto(`${origin}/dashboard/tasks`);
  await page.waitForFunction(async () => {
    const m = await import('/dashboard/js/tasks-main.js');
    return (m.taskState.tasks.archive || []).length === 3;
  }, null, { timeout: 15000 });

  // 1. The archive column: open it, type a word only a full description holds.
  const col = page.locator('.archive-column');
  await col.locator('.archive-header').click();
  const input = col.locator('.archive-search-input');
  await input.waitFor({ state: 'visible', timeout: 10000 });
  const visibleCards = () => col.locator('.task-card:visible');
  ok(await visibleCards().count() === 3, 'all three archived cards show before searching');
  // the box sits at a fixed distance under its column header (page scrolling aside), before and during the search
  const gap = async () => (await input.boundingBox()).y - (await col.locator('.archive-header').boundingBox()).y;
  const before = await gap();
  await input.pressSequentially('quince-zebra', { delay: 30 });
  const during = await gap();
  ok(before === during, `the box did not move while searching: ${before} vs ${during}`);
  await page.waitForFunction(() => document.querySelectorAll('.archive-column .task-card:not([style*="display: none"])').length === 1, null, { timeout: 10000 });
  ok(/quince/.test(await visibleCards().first().innerText()), 'the quince ticket is the one left');
  await input.fill('');
  await page.waitForFunction(() => document.querySelectorAll('.archive-column .task-card:not([style*="display: none"])').length === 3, null, { timeout: 10000 });

  // 2. Home > Tickets with done shown: free text in the description finds the archived ticket.
  await page.goto(`${origin}/dashboard/home/tickets?tdone=1`);
  const box = page.locator('.ht-search');
  await box.waitFor({ timeout: 10000 });
  await box.fill('kumquat-zebra-marker');
  await page.waitForFunction(() => document.querySelectorAll('.ht-body .ht-row:not(.ht-group)').length === 1, null, { timeout: 10000 });
  ok(/Old archived kumquat/.test(await page.locator('.ht-body .ht-row:not(.ht-group)').first().innerText()), 'Home found the kumquat ticket by its description');

  ok(requests.some(u => u.includes('/api/tickets/search')), `the server was asked: ${requests}`);
  ok(!requests.some(u => /\/api\/tickets\?.*section=archive/.test(u)), `the whole archive was never downloaded: ${requests}`);
  ok(!errors.length, `no page errors: ${errors.join('; ')}`);
  return JSON.stringify({ requests });
}
