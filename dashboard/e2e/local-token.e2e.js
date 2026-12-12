// The local token (server/local-auth.js): the served dashboard can still save, through real UI edits.
// Against the real serve.js on a throwaway CH_HOME (serve-mock.js has no gate):
//   D=$(mktemp -d); cp cli/test/fixtures/tasks.sample.json $D/tasks.json; echo '{}' > $D/config.json
//   CH_HOME=$D node serve.js 3147 &        (stop it by its pid when done)
//   playwright-cli open http://127.0.0.1:3147/dashboard/
//   playwright-cli run-code --filename=dashboard/e2e/local-token.e2e.js    (throws on failure)
//   grep 'Edited through the token page' $D/tasks.json                     (the edit is on disk)
async (page) => {
  const ok = (cond, msg) => { if (!cond) throw new Error(`local-token e2e: ${msg}`); };
  const origin = page.url().match(/^https?:\/\/[^/]+/)[0];
  const errors = [];
  const writes = [];
  const refused = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('response', (r) => {
    const req = r.request();
    if (r.status() === 403) refused.push(`${req.method()} ${r.url()}`);
    if (req.method() !== 'GET') writes.push({ method: req.method(), path: r.url().slice(origin.length), status: r.status(), token: !!req.headers()['x-dashboard-token'] });
  });
  // An async predicate to waitForFunction counts as truthy at once, so poll inside the page instead.
  const loaded = () => page.evaluate(async () => {
    const m = await import('/dashboard/js/tasks-main.js');
    const h = await import('/dashboard/js/http-loader.js');
    for (let i = 0; i < 600; i++) {
      if (Object.values(m.taskState.tasks).flat().length > 0 && h.getLastTaskContent()) return;
      await new Promise(r => setTimeout(r, 100));
    }
    throw new Error('tasks never loaded');
  });
  const onDisk = () => page.evaluate(async () => (await fetch('/tasks.json', { cache: 'no-store' })).json());

  // Warm-up: the default sections the fixture lacks are added through the whole-tracker save (/api/save).
  await page.goto(`${origin}/dashboard/`);
  await loaded();
  await page.evaluate(async () => { const io = await import('/dashboard/js/tasks-io.js'); io.markChanged(null); await io.flushAutoSave(); });
  ok(writes.some(w => w.path === '/api/save' && w.status === 200), `the whole-tracker save went through: ${JSON.stringify(writes)}`);

  // A real UI edit, on a nested SPA route (its own injection path): open a ticket, retype its title, press Enter.
  await page.goto(`${origin}/dashboard/home/tickets`);
  await loaded();
  ok(await page.evaluate(() => document.characterSet) === 'UTF-8', 'the injected script did not break the charset');
  const row = page.locator('.ht-body .ht-row:not(.ht-group)').filter({ hasText: 'Implement CLI parser' });
  await row.locator('.ht-title').click({ force: true });
  await page.keyboard.press('Enter');
  await page.locator('#taskDetailOverlay.visible').waitFor();
  const title = `Edited through the token page ${Date.now()}`;
  const before = writes.length;
  const input = page.locator('#tdTitle');
  await input.fill(title);
  await input.press('Enter');
  let found = false;
  for (let i = 0; i < 50 && !found; i++) {
    await page.waitForTimeout(100);
    found = (await onDisk()).sections.flatMap(s => s.tasks).some(t => t.id === 'T3' && t.title === title);
  }
  ok(found, `the new title reached the server's file; writes: ${JSON.stringify(writes)}`);
  const mine = writes.slice(before).filter(w => /^\/api\/(tickets|save)$/.test(w.path));
  ok(mine.length && mine.every(w => w.status === 200 && w.token), `the edit saved with the token: ${JSON.stringify(mine)}`);
  ok(!refused.length, `no 403 responses: ${refused.join(', ')}`);
  ok(!errors.length, `no page errors: ${errors.join('; ')}`);

  // Control: the gate is on. The same write from outside the page's fetch (no injected header) is refused.
  const bare = await page.request.post(`${origin}/api/tickets`, { data: { changes: [], moves: [], removes: [] } });
  ok(bare.status() === 403, `a write without the token is refused: ${bare.status()}`);
  return JSON.stringify({ title, writes });
}
