// PRO166: two open tabs save one ticket at a time and both edits stick, each save a few KB.
// Against the real serve.js on a synthetic CH_HOME in the split layout:
//   D=$(mktemp -d); cp cli/test/fixtures/tasks.sample.json $D/tasks.json; echo '{}' > $D/config.json
//   CH_HOME=$D ./ch tasks split
//   CH_HOME=$D node serve.js 3145 &
//   playwright-cli open http://127.0.0.1:3145/dashboard/
//   playwright-cli run-code --filename=dashboard/e2e/ticket-save.e2e.js    (throws on failure)
async (page) => {
  const ok = (cond, msg) => { if (!cond) throw new Error(`ticket-save e2e: ${msg}`); };
  const origin = page.url().match(/^https?:\/\/[^/]+/)[0];
  const errors = [];
  const saves = [];
  const watch = (p, tab) => {
    p.on('pageerror', (e) => errors.push(String(e)));
    p.on('request', (r) => {
      if (r.method() === 'POST' && /\/api\/(tickets|save)$/.test(r.url())) saves.push({ tab, url: r.url(), bytes: (r.postData() || '').length });
    });
  };
  const tab1 = page;
  const tab2 = await page.context().newPage();
  watch(tab1, 1); watch(tab2, 2);
  const load = async (p) => {
    await p.goto(`${origin}/dashboard/`);
    // An async predicate to waitForFunction counts as truthy at once, so poll inside the page instead.
    await p.evaluate(async () => {
      const m = await import('/dashboard/js/tasks-main.js');
      const h = await import('/dashboard/js/http-loader.js');
      for (let i = 0; i < 600; i++) {
        if (Object.values(m.taskState.tasks).flat().length > 0 && h.getLastTaskContent()) return;
        await new Promise(r => setTimeout(r, 100));
      }
      throw new Error('tasks never loaded');
    });
  };
  // Warm-up: the dashboard adds its default sections (Inbox, Review...) the fixture lacks; that one
  // structural change saves as a `sections` op of the per-ticket save (PRO197). Save it once, then load both tabs fresh.
  await load(tab1);
  await tab1.evaluate(async () => { const io = await import('/dashboard/js/tasks-io.js'); io.markChanged(null); await io.flushAutoSave(); });
  const warmUp = saves.splice(0); // empty when the store already has every default section
  await load(tab1);
  await load(tab2);
  // The edit the task-detail title field makes: change the ticket, then markChanged (debounced autosave).
  const edit = (p, fn) => p.evaluate(async (src) => {
    const { taskState } = await import('/dashboard/js/tasks-main.js');
    const io = await import('/dashboard/js/tasks-io.js');
    const task = new Function('state', src)(taskState);
    io.markChanged(task);
  }, fn);
  const title = `Edited in tab one ${Date.now()}`;
  const ids = await tab1.evaluate(async () => {
    const { taskState: s } = await import('/dashboard/js/tasks-main.js');
    const from = ['todo', 'in-progress', 'done'].find(id => (s.tasks[id] || []).length > 1);
    const list = s.tasks[from];
    return { retitle: list[0].taskId, move: list[list.length - 1].taskId, from };
  });
  await edit(tab1, `const t = Object.values(state.tasks).flat().find(x => x.taskId === '${ids.retitle}'); t.title = '${title}'; return t;`);
  await edit(tab2, `const t = state.tasks['${ids.from}'].find(x => x.taskId === '${ids.move}'); state.tasks['${ids.from}'] = state.tasks['${ids.from}'].filter(x => x !== t); t.section = 'review'; state.tasks.review.unshift(t); return t;`);
  await tab1.waitForTimeout(1500);

  const doc = await tab1.evaluate(async () => (await fetch('/tasks.json', { cache: 'no-store' })).json());
  const where = Object.fromEntries(doc.sections.flatMap(s => s.tasks.map(t => [t.id, { s: s.id, title: t.title }])));
  ok(where[ids.retitle].title === title, `tab one's title stuck: ${JSON.stringify(where[ids.retitle])}`);
  ok(where[ids.move].s === 'review', `tab two's move stuck: ${JSON.stringify(where[ids.move])}`);
  ok(saves.filter(x => x.tab === 1).length && saves.filter(x => x.tab === 2).length, `two saves seen: ${JSON.stringify(saves)}`);
  ok(saves.every(s => s.url.endsWith('/api/tickets')), `every save went per ticket: ${JSON.stringify(saves)}`);
  ok(saves.every(s => s.bytes < 5000), `each save is a few KB: ${JSON.stringify(saves)}`);
  ok(!errors.length, `no page errors: ${errors.join('; ')}`);
  await tab2.close();
  return JSON.stringify({ warmUp, saves });
}
