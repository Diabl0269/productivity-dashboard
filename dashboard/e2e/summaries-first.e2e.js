// PRO200: every ticket loads as a summary first (unless hot) and in full when its window opens.
// Against the real serve.js on a synthetic CH_HOME:
//   D=$(mktemp -d); node dashboard/e2e/summaries-first-fixture.js $D
//   CH_HOME=$D PORT=3155 node serve.js 3155 &        (stop it by its pid when done)
//   playwright-cli open http://127.0.0.1:3155/dashboard/
//   playwright-cli run-code --filename=dashboard/e2e/summaries-first.e2e.js    (throws on failure)
// Checks: the board and Home draw cold tickets from their summaries with no fill request; epic readiness is the same
// as from full tickets; the ticket window is drawn once the full ticket is here (full description on first paint, no loader for a fast fetch); a
// change made elsewhere to an opened ticket arrives in full; a word only in a cold ticket's description is found.
async (page) => {
  const ok = (cond, msg) => { if (!cond) throw new Error(`summaries-first e2e: ${msg}`); };
  const origin = page.url().match(/^https?:\/\/[^/]+/)[0];
  const errors = [];
  const fills = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('request', (r) => { if (/\/api\/tickets\?(ids|all|section)=/.test(r.url())) fills.push(r.url().replace(origin, '')); });
  const loaded = async (p) => p.evaluate(async () => {
    const m = await import('/dashboard/js/tasks-main.js');
    const h = await import('/dashboard/js/http-loader.js');
    for (let i = 0; i < 300; i++) {
      if (Object.values(m.taskState.tasks).flat().length > 0 && h.getLastTaskContent() && h.getLastTaskRev() !== null) return;
      await new Promise(r => setTimeout(r, 100));
    }
    throw new Error('tasks never loaded');
  });

  // 1. The board: cold tickets are summaries, drawn with their preview; nothing is filled.
  await page.goto(`${origin}/dashboard/`);
  await loaded(page);
  await page.locator('#board .task-card[data-task-id="SF1"]').waitFor({ state: 'attached' });
  const board = await page.evaluate(async () => {
    const store = await import('/dashboard/js/ticket-store.js');
    const card = document.querySelector('#board .task-card[data-task-id="SF1"]');
    return {
      kinds: Object.fromEntries(['SF1', 'SF2', 'SF3', 'SE1', 'SE2'].map(id => [id, store.get(id).stub ? 'summary' : 'full'])),
      note: card.querySelector('.card-note')?.textContent || '',
      stubMark: card.dataset.stub,
    };
  });
  ok(board.kinds.SF1 === 'summary' && board.kinds.SF2 === 'summary' && board.kinds.SE2 === 'summary', `cold tickets are summaries: ${JSON.stringify(board.kinds)}`);
  ok(board.kinds.SF3 === 'full', 'a ticket with an open check arrives in full');
  ok(/First line of the card for saffron/.test(board.note) && !/deepmarker/.test(board.note), `the card shows the preview: ${board.note.slice(0, 80)}`);
  ok(board.stubMark === '1', 'the card is marked as a summary');

  // 2. Epic readiness from summaries equals the rule on full tickets (not "no How to check it").
  const ready = await page.evaluate(async () => {
    const store = await import('/dashboard/js/ticket-store.js');
    const { openEpicReadiness } = await import('/shared/epic-ready.js');
    const r = openEpicReadiness(store.doc()).find(x => x.id === 'SE1');
    return { ready: r?.ready, reasons: (r?.reasonDetails || []).map(x => x.kind) };
  });
  ok(ready.ready === true && !ready.reasons.includes('no-check'), `the epic is Ready from summaries: ${JSON.stringify(ready)}`);

  // 3. Home > Tickets draws from summaries; a word only in a cold description is found through the server's search.
  await page.goto(`${origin}/dashboard/home/tickets`);
  const box = page.locator('.ht-search');
  await box.waitFor({ timeout: 10000 });
  await page.waitForFunction(() => document.querySelectorAll('.ht-body .ht-row:not(.ht-group)').length >= 6, null, { timeout: 10000 });
  await box.fill('cardamom-deepmarker');
  await page.waitForFunction(() => {
    const rows = [...document.querySelectorAll('.ht-body .ht-row:not(.ht-group)')];
    return rows.length === 1 && /Another cold ticket/.test(rows[0].textContent);
  }, null, { timeout: 10000 });
  ok(!fills.length, `nothing was loaded in full for the board, Home or the search: ${fills}`);

  // 4. The ticket window: never an empty description for a cold ticket; the full text once it shows.
  await page.goto(`${origin}/dashboard/`);
  await loaded(page);
  await page.locator('#board .task-card[data-task-id="SF1"]').waitFor({ state: 'attached' });
  const seen = await page.evaluate(async () => {
    const store = await import('/dashboard/js/ticket-store.js');
    const d = await import('/dashboard/js/task-detail.js');
    const t = store.get('SF1');
    const frames = [];
    let on = true;
    // Every frame the window is past its loader (PRO177 keeps the loader up until the full ticket lands), the
    // description it holds must be the full text, never the summary's empty one.
    const look = () => {
      const ta = document.querySelector('textarea[aria-label="Description"]');
      const waiting = !!document.querySelector('#tdBody .load-wait');
      if (ta && !waiting) frames.push(ta.value);
      if (on) requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
    d.openTaskDetail(t, { focusTitle: false });
    for (let i = 0; i < 100 && t.stub; i++) await new Promise(r => setTimeout(r, 50));
    await new Promise(r => setTimeout(r, 800));
    on = false;
    return { frames: [...new Set(frames)].map(v => (/saffron-deepmarker/.test(v) ? 'full' : `not full: ${v.slice(0, 40)}`)), stub: t.stub };
  });
  ok(seen.stub === false, 'opening loaded the ticket in full');
  ok(seen.frames.length > 0 && seen.frames.every(v => v === 'full'), `the description was only ever shown in full: ${JSON.stringify(seen.frames)}`);

  // 4b. First paint: a MutationObserver set up before the open sees the full description in the first body drawn
  // (the full text is fetched before the window is drawn), and never a loader.
  const first = await page.evaluate(async () => {
    const store = await import('/dashboard/js/ticket-store.js');
    const d = await import('/dashboard/js/task-detail.js');
    const t = store.get('SF2');
    const out = { firstValue: null, sawLoader: false, wasSummary: !!t.stub };
    const mo = new MutationObserver(() => {
      if (document.querySelector('#tdBody .load-wait')) out.sawLoader = true;
      const ta = document.querySelector('textarea[aria-label="Description"]');
      if (ta && out.firstValue === null) out.firstValue = ta.value;
    });
    mo.observe(document.body, { childList: true, subtree: true, attributes: true });
    d.openTaskDetail(t, { focusTitle: false });
    for (let i = 0; i < 60 && out.firstValue === null; i++) await new Promise(r => setTimeout(r, 50));
    await new Promise(r => setTimeout(r, 300));
    mo.disconnect();
    return out;
  });
  ok(first.wasSummary, 'SF2 was a summary before it opened');
  ok(/cardamom-deepmarker/.test(first.firstValue || ''), `the first window drawn holds the full description: ${(first.firstValue || '').slice(0, 40)}`);
  ok(!first.sawLoader, 'a fast fetch draws no loader');

  // 5. Another writer edits the opened (now full) ticket: the change arrives in full and the row updates.
  const tab2 = await page.context().newPage();
  tab2.on('pageerror', (e) => errors.push(`tab2: ${e}`));
  await tab2.goto(`${origin}/dashboard/`);
  await loaded(tab2);
  await tab2.evaluate(async () => {
    const store = await import('/dashboard/js/ticket-store.js');
    const io = await import('/dashboard/js/tasks-io.js');
    await store.ensureFull(['SF1']);
    store.update('SF1', { description: `${store.get('SF1').description}\nEdited in another tab: nutmeg-marker.` });
    await io.flushAutoSave();
  });
  await tab2.close();
  const after = await page.evaluate(async () => {
    const store = await import('/dashboard/js/ticket-store.js');
    for (let i = 0; i < 150; i++) {
      if (/nutmeg-marker/.test(store.get('SF1').description || '')) break;
      await new Promise(r => setTimeout(r, 100));
    }
    const row = store.get('SF1');
    return { stub: row.stub, edited: /nutmeg-marker/.test(row.description || ''), kept: /saffron-deepmarker/.test(row.description || '') };
  });
  ok(after.edited && after.kept && after.stub === false, `the feed brought the opened ticket's change in full: ${JSON.stringify(after)}`);

  ok(!errors.length, `no page errors: ${errors.join('; ')}`);
  return JSON.stringify({ board, ready, fills, frames: seen.frames.length });
}
