// PRO245: other sessions write the tracker while the player is open. Run in two halves around real `ch` commands:
//   fresh fixture + serve.js on PORT 3150 as in check-player.e2e.js, then
//   playwright-cli run-code --filename=dashboard/e2e/check-player-elsewhere.e2e.js      (opens the player on T2)
//   CH_HOME=$D node cli/index.js tasks update T2 --title "Renamed elsewhere" --add-subtask "Added elsewhere"
//   playwright-cli run-code --filename=dashboard/e2e/check-player-elsewhere.e2e.js      (Fine, then the rest)
async (page) => {
  const ok = (cond, msg) => { if (!cond) throw new Error(`check-player elsewhere e2e: ${msg}`); };
  const dialog = page.locator('dialog.ckp');
  const pane = () => dialog.locator('.ckp-pane').last();
  const settled = () => page.waitForFunction(() => { const d = document.querySelector('dialog.ckp'); return d && !d.hasAttribute('data-busy') && d.querySelectorAll('.ckp-pane').length === 1; }, null, { timeout: 8000 });
  const onCard = async (text) => { await settled(); const q = await pane().locator('.ckp-question').innerText(); ok(q.includes(text), `expected "${text}", got "${q}"`); };
  const saved = p => p.waitForFunction(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return !e.defaultPrevented; }, null, { timeout: 15000 });
  const ticket = id => page.evaluate(async (tid) => {
    const doc = await (await fetch('/tasks.json', { cache: 'no-store' })).json();
    for (const s of doc.sections) { const t = s.tasks.find(x => x.id === tid); if (t) return { section: s.id, title: t.title, subtasks: (t.subtasks || []).length, checks: t.checks || [] }; }
    return null;
  }, id);

  if (!await dialog.count()) {
    await page.goto('http://localhost:3150/dashboard/checks');
    await page.evaluate(() => { localStorage.setItem('dashboard.layout', 'top'); localStorage.removeItem('checks.player.skipped'); });
    await page.reload();
    await page.locator('#checksMain .ck-row[data-ck-id="T2"] .ck-play').click();
    await onCard('first square');
    return 'phase 1: player open on T2, now edit it with ch';
  }

  // Fine right after the ch edit: the tick and the edit both survive.
  await dialog.locator('.ckp-fine').click();
  await onCard('second square');
  await saved(page);
  await page.waitForTimeout(800);
  let t = await ticket('T2');
  ok(t.title === 'Renamed elsewhere' && t.subtasks === 1 && t.checks[0].checked && !t.checks[1].checked, `both changes survive: ${JSON.stringify(t)}`);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });

  // A second dashboard (another tab) ticks checks while this player is open.
  await page.locator('#checksMain .ck-play-all').click();
  await settled();
  const other = await page.context().newPage();
  await other.goto('http://localhost:3150/dashboard/checks');
  await other.locator('#checksMain .ck-row').first().waitFor();
  const elsewhere = (fn, args) => other.evaluate(async ([body, a]) => {
    const [store, detail, io] = await Promise.all(['ticket-store', 'task-detail', 'tasks-io'].map(m => import(`/dashboard/js/${m}.js`)));
    await new Function('store', 'detail', 'io', 'a', `return (async () => { ${body} })()`)(store, detail, io, a);
    await io.saveNow();
  }, [fn, args]);
  // waitForFunction takes a promise as truthy at once, so poll the player's own store by hand.
  const heard = async (body) => {
    for (let i = 0; i < 150; i++) {
      if (await page.evaluate(async b => new Function('t', b)((await import('/dashboard/js/ticket-store.js')).get('T9')), body)) return;
      await page.waitForTimeout(100);
    }
    ok(false, `the page never heard of the other tab's change: ${body}`);
  };
  const tick = (id, i) => elsewhere(`const t = store.get(a[0]); detail.toggleReviewCheck(t, t.checks[a[1]]);`, [id, i]);

  // The page's order puts the just-edited ticket first: skip past it.
  if ((await pane().locator('.ckp-question').innerText()).includes('second square')) await dialog.locator('.ckp-skip').click();

  // The card in front is ticked elsewhere: Fine must not untick it, stale page or fresh.
  await onCard('still look sharp');
  await tick('T3', 0);
  await saved(other);
  await dialog.locator('.ckp-fine').click();
  await onCard('does the clip match the still?');
  await saved(page);
  await page.waitForTimeout(1200);
  ok((await ticket('T3')).checks[0].checked, 'T3 stays ticked');

  // The next card's check is ticked elsewhere once the page has heard of it: it is passed over.
  await tick('T9', 1);
  await heard('return t.checks[1].checked');
  await dialog.locator('.ckp-skip').click();
  await onCard('last clip loop');
  ok((await dialog.locator('.ckp-counter').innerText()) !== '', 'still counting');

  // The card in front vanishes: Fine passes over it quietly and ticks nothing else.
  await elsewhere(`const t = store.get('T9'); t.checks = t.checks.filter(c => c.text !== 'Does the last clip loop cleanly?'); detail.commitReviewChange(t);`);
  await heard("return !t.checks.some(c => c.text.includes('last clip'))");
  await dialog.locator('.ckp-fine').click();
  await settled();
  await saved(page);
  const p9 = await ticket('T9');
  ok(!p9.checks.some(c => c.checked && !['Is the missing clip handled?'].includes(c.text)), `nothing else ticked: ${JSON.stringify(p9.checks.map(c => [c.text, c.checked]))}`);
  await other.close();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  return 'check-player elsewhere ok';
}
