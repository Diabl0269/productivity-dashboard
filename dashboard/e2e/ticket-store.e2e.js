// PRO197: every ticket write goes through the per-ticket save (never /api/save for tickets) and the change
// feed lands ticket by ticket in the store (the same row objects, no whole-tracker fetch).
// Against the real serve.js on a synthetic CH_HOME in the split layout, with one old archive ticket (a stub):
//   D=$(mktemp -d); cp cli/test/fixtures/tasks.sample.json $D/tasks.json; echo '{}' > $D/config.json
//   node -e "const f=process.argv[1],d=JSON.parse(require('fs').readFileSync(f));d.sections.push({id:'archive',name:'Archive',tasks:[{id:'T90',title:'old one',checked:true,priority:'medium',subtasks:[],description:'archived long ago',history:[{at:'2025-01-01T00:00:00.000Z',event:'moved',from:'done',to:'archive'}]}]});require('fs').writeFileSync(f,JSON.stringify(d,null,2))" $D/tasks.json
//   CH_HOME=$D ./ch tasks split
//   CH_HOME=$D node serve.js 3146 &
//   playwright-cli open http://127.0.0.1:3146/dashboard/
//   playwright-cli run-code --filename=dashboard/e2e/ticket-store.e2e.js    (throws on failure)
async (page) => {
  const ok = (cond, msg) => { if (!cond) throw new Error(`ticket-store e2e: ${msg}`); };
  const origin = page.url().match(/^https?:\/\/[^/]+/)[0];
  const errors = [];
  const requests = [];
  const watch = (p, tab) => {
    p.on('pageerror', (e) => errors.push(String(e)));
    p.on('request', (r) => requests.push({ tab, method: r.method(), url: r.url().replace(origin, '') }));
  };
  const tab1 = page;
  const tab2 = await page.context().newPage();
  watch(tab1, 1); watch(tab2, 2);
  const load = async (p) => {
    await p.goto(`${origin}/dashboard/`);
    await p.evaluate(async () => {
      const m = await import('/dashboard/js/tasks-main.js');
      const h = await import('/dashboard/js/http-loader.js');
      for (let i = 0; i < 600; i++) {
        if (Object.values(m.taskState.tasks).flat().length > 0 && h.getLastTaskContent() && h.getLastTaskRev() !== null) return;
        await new Promise(r => setTimeout(r, 100));
      }
      throw new Error('tasks never loaded');
    });
  };
  const flush = (p) => p.evaluate(async () => { const io = await import('/dashboard/js/tasks-io.js'); await io.flushAutoSave(); });
  const stored = async () => {
    const doc = await tab1.evaluate(async () => (await fetch('/tasks.json', { cache: 'no-store' })).json());
    return {
      sections: doc.sections.map(s => ({ id: s.id, name: s.name, ids: s.tasks.map(t => t.id) })),
      byId: Object.fromEntries(doc.sections.flatMap(s => s.tasks.map(t => [t.id, { ...t, section: s.id }]))),
    };
  };

  await load(tab1);
  await flush(tab1); // nothing to save yet; a no-op
  // 1. Store writes: retitle, move, add, remove; then a section rename (how the board renames one).
  const newId = await tab1.evaluate(async () => {
    const store = await import('/dashboard/js/ticket-store.js');
    const { computeNextTaskId } = await import('/dashboard/js/task-fields.js');
    const { taskState } = await import('/dashboard/js/tasks-main.js');
    store.update('T1', { title: 'retitled through the store' });
    store.move('T2', 'review', 0);
    const id = computeNextTaskId(taskState);
    store.add({ taskId: id, title: 'added through the store', description: '', checked: false, priority: 'medium', type: 'task', subtasks: [], labels: [], links: [], blockedBy: [], notes: [], history: [], timeEntries: [], decisions: [] }, { section: 'todo', index: 0 });
    store.remove('T6');
    return id;
  });
  await flush(tab1);
  await tab1.evaluate(async () => {
    const { taskState } = await import('/dashboard/js/tasks-main.js');
    const io = await import('/dashboard/js/tasks-io.js');
    taskState.sections.find(s => s.id === 'in-progress').name = 'Doing';
    io.markChanged(null);
    await io.flushAutoSave();
  });
  let doc = await stored();
  ok(doc.byId.T1.title === 'retitled through the store', `retitle stored: ${doc.byId.T1.title}`);
  ok(doc.byId.T2.section === 'review' && doc.sections.find(s => s.id === 'review').ids[0] === 'T2', 'move stored at the top of Review');
  ok(doc.byId[newId] && doc.sections.find(s => s.id === 'todo').ids[0] === newId, `new ticket ${newId} stored first in To do`);
  ok(!doc.byId.T6, 'removed ticket gone');
  ok(doc.sections.find(s => s.id === 'in-progress').name === 'Doing', 'section rename stored');

  // 2. An archive stub opened (loaded in full) and then edited.
  const stub = await tab1.evaluate(async () => {
    const store = await import('/dashboard/js/ticket-store.js');
    const before = store.isFull('T90');
    await store.ensureFull(['T90']);
    const after = store.isFull('T90');
    store.update('T90', { title: 'old one, edited' });
    return { before, after, description: store.get('T90').description };
  });
  await flush(tab1);
  doc = await stored();
  ok(stub.before === false && stub.after === true, `T90 was a stub and loaded in full: ${JSON.stringify(stub)}`);
  ok(doc.byId.T90.title === 'old one, edited' && doc.byId.T90.description === 'archived long ago', `stub edit kept the stored text: ${JSON.stringify(doc.byId.T90)}`);

  // 3. Another writer (tab two) edits and moves; tab one's feed applies it into the same row objects.
  await tab1.evaluate(async () => {
    const store = await import('/dashboard/js/ticket-store.js');
    window.__pro197 = { t3: store.get('T3'), t4: store.get('T4') };
  });
  const before = requests.length;
  await load(tab2);
  await tab2.evaluate(async () => {
    const store = await import('/dashboard/js/ticket-store.js');
    const io = await import('/dashboard/js/tasks-io.js');
    store.update('T3', { title: 'changed in the other tab' });
    store.move('T4', 'done', 0);
    await io.flushAutoSave();
  });
  const fed = await tab1.evaluate(async () => {
    const store = await import('/dashboard/js/ticket-store.js');
    for (let i = 0; i < 100; i++) {
      if (store.get('T3')?.title === 'changed in the other tab' && store.sectionOf('T4') === 'done') break;
      await new Promise(r => setTimeout(r, 100));
    }
    return {
      title: store.get('T3')?.title, t4: store.sectionOf('T4'),
      sameT3: store.get('T3') === window.__pro197.t3, sameT4: store.get('T4') === window.__pro197.t4,
    };
  });
  ok(fed.title === 'changed in the other tab' && fed.t4 === 'done', `the feed brought the other tab's edit and move: ${JSON.stringify(fed)}`);
  ok(fed.sameT3 && fed.sameT4, `the feed kept the row objects: ${JSON.stringify(fed)}`);
  const tab1After = requests.slice(before).filter(r => r.tab === 1);
  ok(!tab1After.some(r => /\/tasks\.json/.test(r.url)), `tab one fetched no whole tracker after load: ${JSON.stringify(tab1After.map(r => r.url))}`);
  ok(tab1After.some(r => r.url.startsWith('/api/tasks/changes')), 'tab one heard the change through the feed');

  ok(!requests.some(r => r.method === 'POST' && r.url === '/api/save'), `no whole-tracker save: ${JSON.stringify(requests.filter(r => r.url === '/api/save'))}`);
  ok(!errors.length, `no page errors: ${errors.join('; ')}`);
  await tab2.close();
  return JSON.stringify({ newId, stub, fed, posts: requests.filter(r => r.method === 'POST').map(r => r.url) });
}
