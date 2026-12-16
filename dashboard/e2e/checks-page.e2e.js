// The Checks tab (PRO143), against the real serve.js on a synthetic CH_HOME. AGE454: it runs in both page layouts
// (localStorage dashboard.layout): 'side' = master-detail, 'top' = closed accordion rows with Open all / Close all.
//   D=$(mktemp -d); node dashboard/e2e/checks-page-fixture.js $D
//   CH_HOME=$D PORT=3142 node serve.js &
//   playwright-cli open http://localhost:3142/dashboard/checks
//   playwright-cli run-code --filename=dashboard/e2e/checks-page.e2e.js    (throws on failure)
// AGE472: every row says what kind of check it is (Look / Listen / Try in app / In person / Waiting) and a rough time, and the
// page has Group / Sort / type / Tag controls. The default is now Group: Effort, Sort: Shortest first, so card and row order
// below is kind group by kind group (the fixture header lists it); the heading counts every ticket before the type filter.
// Body is a single async function of `page` (playwright-cli run-code contract).
async (page) => {
  const ok = (cond, msg) => { if (!cond) throw new Error(`checks-page e2e: ${msg}`); };
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setViewportSize({ width: 1100, height: 900 });
  // Opening Tasks marks the page unsaved for a moment (on main too); leaving then raises the leave-page prompt, which stops run-code.
  const saved = () => page.waitForFunction(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return !e.defaultPrevented; }, null, { timeout: 15000 });
  const boot = async (layout) => {
    await saved(); await page.goto('http://localhost:3142/dashboard/checks');
    await page.evaluate((l) => { try { localStorage.setItem('dashboard.layout', l); localStorage.removeItem('checks.hideFinished'); for (const k of ['group', 'sort', 'kind', 'tag']) localStorage.removeItem(`checks.${k}`); } catch { /* ignore */ } }, layout);
    await saved(); await page.reload();
    await page.locator('#checksMain .ck-switch').waitFor();
  };
  const li = (id) => page.locator(`#checksMain li[data-ck-id="${id}"]`);
  const card = (id) => page.locator(`#checksMain .ck-card[data-ck-card="${id}"]`);
  const ids = () => page.$$eval('#checksMain li[data-ck-id]', ns => ns.map(n => n.dataset.ckId));
  const cardIds = () => page.$$eval('#checksMain .ck-card', ns => ns.map(n => n.dataset.ckCard));
  const sw = page.locator('#checksMain .ck-switch');
  const active = (sel) => page.evaluate((q) => !!document.activeElement?.closest(q), sel);
  const firstStop = () => page.evaluate(() => {
    const first = document.querySelector('#checksPanel button, #checksPanel input, #checksPanel a[href], #checksPanel [tabindex="0"]');
    return first?.classList.contains('ck-switch');
  });
  const focusName = () => page.evaluate(() => { const d = document.activeElement?.dataset || {}; return d.ckControl || (d.ckKind && `kind:${d.ckKind}`) || d.ckBulk || (document.activeElement?.closest('.ck-card') ? 'card' : document.activeElement?.closest('li') ? 'row' : '?'); });
  const tabs = async (n) => { const seen = []; for (let i = 0; i < n; i++) { await page.keyboard.press('Tab'); seen.push(await focusName()); } return seen.join(); };
  const TYPE_TABS = 'kind:all,kind:look,kind:listen,kind:try,kind:person,kind:waiting';
  const HEADS = ['Quick look, about 1 min (2)', 'Listen, about 3 min (1)', 'Try in the app, about 5 min (2)', 'In person: hardware, sign-in, a pick (1)', 'Waiting (1)'];
  const ORDER = 'COPEN1,CKID1,CAUDIO1,EPART1,CTICKB1,CHARD1,CHELD1';
  const KINDS = { 'COPEN1': ['Look', '~1 min'], 'CKID1': ['Look', '~1 min'], 'CAUDIO1': ['Listen', '~3 min'], 'EPART1': ['Try in app', '~5 min'], 'CTICKB1': ['Try in app', '~5 min'], 'CHARD1': ['In person', '~10 min'], 'CHELD1': ['Waiting', '–'] };
  const kindChecks = async (layout) => {
    const top = layout === 'top';
    const order = top ? ids : cardIds;
    const rowSel = top ? '#checksMain li[data-ck-id]' : '#checksMain .ck-card';
    ok((await order()).join() === ORDER, `${layout}: default order is by kind group, shortest first: ${await order()}`);
    const heads = await page.$$eval(top ? '#checksMain h3.ck-group-head' : '#checksMain li.ck-card-group', ns => ns.map(n => n.innerText.trim()));
    ok(heads.join('|') === HEADS.join('|'), `${layout}: group heads in kind order: ${heads}`);
    if (!top) ok((await page.$$eval('#checksMain li.ck-card-group', ns => ns.every(n => n.getAttribute('role') === 'presentation' && n.tabIndex < 0))), 'side: group heads are presentation, not focusable');
    for (const [id, [kind, mins]] of Object.entries(KINDS)) {
      const row = top ? li(id) : card(id);
      ok((await row.locator('.ck-kind').innerText()) === kind, `${layout}: ${id} kind chip ${kind}`);
      ok((await row.locator('.ck-effort').innerText()) === mins, `${layout}: ${id} effort chip ${mins}`);
      ok((await row.locator('.ck-epic-open').count()) === (id === 'CKID1' ? 1 : 0), `${layout}: ${id} epic chip only on the epic's child`);
    }
    ok((await (top ? li('CKID1') : card('CKID1')).locator('.ck-epic-open').innerText()) === 'epic still open', 'the epic chip text');
    ok((await page.locator('#checksMain .ck-controls [data-ck-control="tag"]').count()) === 0, `${layout}: the Tag select is hidden when no ticket has an area`);
    // Type filter: Listen leaves only the listen ticket, survives a reload; All brings everything back.
    await page.locator('[data-ck-kind="listen"]').click();
    await page.waitForFunction(([sel, n]) => document.querySelectorAll(sel).length === n, [rowSel, 1]);
    ok((await order()).join() === 'CAUDIO1', `${layout}: only the listen ticket stays: ${await order()}`);
    ok((await page.locator('[data-ck-kind="listen"]').getAttribute('aria-pressed')) === 'true', 'the Listen chip is pressed');
    ok((await page.locator('#checksMain h2').innerText()) === 'Checks (7)', 'the heading still counts every ticket');
    ok(await page.evaluate(() => document.activeElement?.dataset.ckKind === 'listen'), 'focus stays on the chip after filtering');
    await saved(); await page.reload();
    await page.locator('#checksMain .ck-controls').waitFor();
    await page.waitForFunction(([sel, n]) => document.querySelectorAll(sel).length === n, [rowSel, 1]);
    ok((await order()).join() === 'CAUDIO1', `${layout}: the type choice survives a reload`);
    await page.locator('[data-ck-kind="all"]').click();
    await page.waitForFunction((sel) => document.querySelectorAll(sel).length > 1, rowSel);
    ok((await order()).join() === ORDER, `${layout}: All brings everything back`);
    // A stored type no ticket carries counts as All.
    await page.evaluate(() => localStorage.setItem('checks.kind', 'bogus'));
    await page.evaluate(() => document.querySelector('#checksMain .ck-switch').click());
    await page.waitForFunction(() => document.querySelector('#checksMain .ck-switch')?.getAttribute('aria-checked') === 'false');
    ok((await order()).length >= 7, `${layout}: a stale type shows everything`);
    await page.locator('#checksMain .ck-switch').click();
    await page.waitForFunction(() => document.querySelector('#checksMain .ck-switch')?.getAttribute('aria-checked') === 'true');
    // Group none + Sort oldest first: one list in entered order.
    await page.locator('[data-ck-control="group"]').selectOption('none');
    await page.locator('[data-ck-control="sort"]').selectOption('oldest');
    await page.waitForFunction(() => !document.querySelector('#checksMain h3.ck-group-head, #checksMain li.ck-card-group'));
    ok((await order()).join() === 'COPEN1,CAUDIO1,EPART1,CTICKB1,CKID1,CHARD1,CHELD1', `${layout}: Oldest first: ${await order()}`);
    await page.locator('[data-ck-control="sort"]').selectOption('newest');
    ok((await order()).join() === 'CHELD1,CHARD1,CKID1,CTICKB1,EPART1,CAUDIO1,COPEN1', `${layout}: Newest first: ${await order()}`);
    await page.locator('[data-ck-control="group"]').selectOption('effort');
    await page.locator('[data-ck-control="sort"]').selectOption('shortest');
    ok((await order()).join() === ORDER, `${layout}: back to the default`);
    await page.evaluate(() => localStorage.setItem('checks.kind', ''));
  };
  const headerChecks = async (layout) => {
    ok((await page.evaluate(() => document.documentElement.dataset.layout)) === layout, `data-layout is ${layout}`);
    ok((await sw.getAttribute('aria-checked')) === 'true', `${layout}: Hide finished is on by default`);
    // PRO150: the switch is findable: inside the viewport, labelled, on the heading line, with a count.
    const box = await sw.boundingBox();
    const vp = page.viewportSize();
    ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= vp.width && box.y + box.height <= vp.height, `${layout}: the switch is inside the viewport`);
    ok(((await sw.innerText()) || '').trim() === 'Hide finished', 'the switch carries the label Hide finished');
    const headBox = await page.locator('#checksMain h2').boundingBox();
    ok(Math.abs((box.y + box.height / 2) - (headBox.y + headBox.height / 2)) < headBox.height, 'the switch sits on the heading line');
    ok(box.x > headBox.x + headBox.width, 'the switch is right of the heading');
    ok(/^\d+ finished hidden$/.test(await page.locator('#checksMain .ck-switch-count').innerText()), 'the count reads "n finished hidden"');
    ok((await page.locator('#checksMain h2').innerText()) === 'Checks (7)', `${layout}: heading counts the visible tickets`);
    ok(await firstStop(), `${layout}: the switch is the first Tab stop in the panel`);
  };

  // ===== Sidebar layout (the default): master-detail =====
  await boot('side');
  await card('COPEN1').waitFor();
  await headerChecks('side');
  const sideCards = await cardIds();
  ok(sideCards.join() === 'COPEN1,CKID1,CAUDIO1,EPART1,CTICKB1,CHARD1,CHELD1', `cards: ${sideCards}`);
  await kindChecks('side');
  await card('COPEN1').click(); // the filter moved the selection; the checks below start from the first ticket
  await page.waitForTimeout(300); // the ring fades in
  ok(!sideCards.includes('CDONE1'), 'CDONE1 is hidden');
  ok((await ids()).join() === 'COPEN1', `the detail pane shows only the first ticket: ${await ids()}`);
  ok((await card('COPEN1').getAttribute('aria-selected')) === 'true', 'the first ticket is selected by default');
  ok((await card('COPEN1').innerText()).includes('1/2 checked'), 'a card carries its n/m checked chip');
  ok((await card('COPEN1').innerText()).includes('Nov 1'), 'a card carries its date');
  ok((await page.$eval('#checksMain .ck-card.ck-selected', n => getComputedStyle(n).boxShadow)).includes('2px'), 'the selected card has a 2px ring');
  ok((await page.locator('#checksMain .ck-bulk-btn').count()) === 0, 'no Open all / Close all in the sidebar layout');
  ok((await li('COPEN1').locator('.rp-checks').count()) === 1, 'the selected ticket shows its checks');
  ok((await page.locator('#checksMain .ck-detail .rp-chip-toggle').isVisible()) === false, 'the detail pane has no open/close toggle');
  await sw.focus();
  ok((await tabs(2 + 6 + 1)) === `group,sort,${TYPE_TABS},card`, 'Tab from the switch reaches Group, Sort, the type chips, then the selected card');
  await page.keyboard.press('ArrowDown');
  ok((await card('CKID1').getAttribute('aria-selected')) === 'true' && (await ids()).join() === 'CKID1', 'ArrowDown selects the next ticket and the pane follows');
  ok(await page.evaluate(() => document.activeElement?.dataset.ckCard === 'CKID1'), 'focus stays on the list');
  await page.keyboard.press('ArrowDown');
  ok((await card('CAUDIO1').getAttribute('aria-selected')) === 'true', 'ArrowDown steps over a group heading to the next card');
  await page.keyboard.press('End');
  ok((await card('CHELD1').getAttribute('aria-selected')) === 'true', 'End selects the last ticket');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Home');
  ok((await ids()).join() === 'COPEN1', 'Home selects the first ticket');
  await page.keyboard.press('Enter');
  ok(await active('#checksMain .ck-detail'), 'Enter moves focus into the detail pane');
  await page.keyboard.press('Escape');
  ok(await page.evaluate(() => document.activeElement?.dataset.ckCard === 'COPEN1'), 'Esc returns to the list');
  await card('EPART1').click();
  ok((await ids()).join() === 'EPART1', 'clicking a card selects it');
  await card('COPEN1').click();
  const sideBox = await page.locator('#checksMain .ck-cards').boundingBox();
  ok(sideBox.width > 250 && sideBox.width < 320, `the list column is about 290px: ${sideBox.width}`);

  // ===== Top bar layout: closed accordion rows =====
  await boot('top');
  await li('COPEN1').waitFor();
  await headerChecks('top');
  const shown = await ids();
  ok(shown.includes('COPEN1') && shown.includes('EPART1'), `COPEN1 and EPART1 show: ${shown}`);
  await kindChecks('top');
  ok(!shown.includes('CDONE1'), `CDONE1 is hidden: ${shown}`);
  ok((await page.locator('#checksMain .rp-checks').count()) === 0, 'every row starts closed');
  ok((await page.locator('#checksMain .ck-card').count()) === 0, 'no master list in the top bar layout');
  // The switch stays first; Open all / Close all come after it.
  await sw.focus();
  await page.keyboard.press('Tab');
  ok(await page.evaluate(() => document.activeElement?.dataset.ckBulk === 'open-all'), 'Tab from the switch lands on Open all');
  await page.keyboard.press('Tab');
  ok(await page.evaluate(() => document.activeElement?.dataset.ckBulk === 'close-all'), 'then Close all');
  ok((await tabs(2 + 6 + 1)) === `group,sort,${TYPE_TABS},row`, 'then Group, Sort, the type chips and the list');
  await page.locator('[data-ck-bulk="open-all"]').click();
  ok((await page.locator('#checksMain .rp-checks').count()) === (await ids()).length, 'Open all opens every row');
  await page.locator('[data-ck-bulk="close-all"]').click();
  ok((await page.locator('#checksMain .rp-checks').count()) === 0, 'Close all closes every row');
  // Shift+Right / Shift+Left in the list.
  await li('EPART1').locator('.rp-chip-toggle').focus();
  await page.keyboard.press('Shift+ArrowRight');
  ok((await page.locator('#checksMain .rp-checks').count()) === (await ids()).length, 'Shift+ArrowRight opens all');
  ok(await page.evaluate(() => document.activeElement?.closest('li')?.dataset.ckId === 'EPART1'), 'focus stays on the same row');
  await page.keyboard.press('Shift+ArrowLeft');
  ok((await page.locator('#checksMain .rp-checks').count()) === 0, 'Shift+ArrowLeft closes all');
  // The person's own open sticks across a redraw (the switch redraws the page).
  await li('COPEN1').locator('.rp-chip-toggle').click();
  ok((await li('COPEN1').locator('.rp-checks').count()) === 1, 'a row opens on its own chip');
  await sw.click();
  await li('CDONE1').waitFor();
  await sw.click();
  await page.waitForFunction(() => !document.querySelector('#checksMain li[data-ck-id="CDONE1"]'));
  ok((await li('COPEN1').locator('.rp-checks').count()) === 1 && (await li('EPART1').locator('.rp-checks').count()) === 0, 'an open row stays open and a closed one stays closed after a redraw');

  // FRO2246: a ticket id in a check's text is a button that opens that ticket; a non-ticket (A4) stays text.
  // The check's board link and still show beside it.
  const idBtn = li('COPEN1').locator('button.rp-text-id[data-ticket="FRO9"]');
  ok((await idBtn.count()) === 1, 'FRO9 in the check text is a button');
  ok((await li('COPEN1').locator('button.rp-text-id[data-ticket="A4"]').count()) === 0, 'A4 is not a ticket, so it stays text');
  ok((await idBtn.getAttribute('aria-label')) === 'Open ticket FRO9', 'the id button is labelled');
  const board = li('COPEN1').locator('a.rp-check-link');
  ok((await board.count()) === 1 && (await board.getAttribute('href')) === 'https://claude.ai/artifact/example', 'the check shows its board link');
  ok((await li('COPEN1').locator('img.ce-still').count()) === 1, 'the check shows its still');
  await li('COPEN1').screenshot({ path: '/private/tmp/claude/fro2246/check-row-ids.png' }).catch(() => {});
  await idBtn.focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.getElementById('taskDetailOverlay')?.classList.contains('visible') && document.getElementById('tdTitle')?.value === 'Ticket FRO9', null, { timeout: 3000 });
  await page.keyboard.press('Escape');

  // Switch off: CDONE1 shows as finished.
  await sw.click();
  await li('CDONE1').waitFor();
  ok((await li('CDONE1').getAttribute('class')).includes('ck-finished'), 'CDONE1 has ck-finished');
  ok((await li('CDONE1').locator('.ck-finished-chip').count()) === 1, 'CDONE1 carries the waits-for-notes-run chip');
  ok((await page.locator('#checksMain .ck-switch').getAttribute('aria-checked')) === 'false', 'switch reads off');
  ok(await page.evaluate(() => document.activeElement?.classList.contains('ck-switch')), 'focus returns to the switch');
  ok((await page.$$eval('#checksMain li.ck-finished', ns => ns.length)) === 1, 'only the finished ticket is marked finished');

  // Switch on again, then reload: the choice is remembered.
  await page.locator('#checksMain .ck-switch').click();
  await page.waitForFunction(() => !document.querySelector('#checksMain li[data-ck-id="CDONE1"]'));
  await page.locator('#checksMain .ck-switch').click();
  await li('CDONE1').waitFor();
  await saved(); await page.reload();
  await li('CDONE1').waitFor();
  ok((await page.locator('#checksMain .ck-switch').getAttribute('aria-checked')) === 'false', 'switch state is remembered after a reload');
  await page.locator('#checksMain .ck-switch').click();
  await page.waitForFunction(() => !document.querySelector('#checksMain li[data-ck-id="CDONE1"]'));
  await saved(); await page.reload();
  await li('COPEN1').waitFor();
  ok((await page.locator('#checksMain .ck-switch').getAttribute('aria-checked')) === 'true', 'switch on is remembered too');

  // Arrow keys move between tickets.
  const toggles = page.locator('#checksMain li[data-ck-id] .rp-chip-toggle');
  await toggles.nth(0).focus();
  await page.keyboard.press('ArrowDown');
  ok(await page.evaluate(() => document.activeElement === document.querySelectorAll('#checksMain li[data-ck-id] .rp-chip-toggle')[1]), 'ArrowDown focuses the second ticket');
  await page.keyboard.press('ArrowUp');
  ok(await page.evaluate(() => document.activeElement === document.querySelectorAll('#checksMain li[data-ck-id] .rp-chip-toggle')[0]), 'ArrowUp focuses the first ticket');
  await li('CKID1').locator('.rp-chip-toggle').focus();
  await page.keyboard.press('ArrowDown');
  ok(await page.evaluate(() => document.activeElement?.closest('li')?.dataset.ckId === 'CAUDIO1'), 'ArrowDown crosses from the Look group into the Listen group');
  await page.keyboard.press('ArrowUp');
  ok(await page.evaluate(() => document.activeElement?.closest('li')?.dataset.ckId === 'CKID1'), 'ArrowUp crosses back');
  await page.keyboard.press('End');
  ok(await page.evaluate(() => document.activeElement === [...document.querySelectorAll('#checksMain li[data-ck-id] .rp-chip-toggle')].pop()), 'End focuses the last ticket');
  await page.keyboard.press('Home');
  ok(await page.evaluate(() => document.activeElement === document.querySelectorAll('#checksMain li[data-ck-id] .rp-chip-toggle')[0]), 'Home focuses the first ticket');

  // Ticking COPEN1's last check animates the row out, then removes it (its row is open: a reload closes the rows).
  await li('COPEN1').locator('.rp-chip-toggle').click();
  await page.evaluate(() => {
    window.__ckLeft = false;
    new MutationObserver(() => {
      if (document.querySelector('#checksMain li.ck-leaving')) window.__ckLeft = true;
    }).observe(document.getElementById('checksMain'), { subtree: true, attributes: true, attributeFilter: ['class'] });
  });
  await li('COPEN1').locator('input[type=checkbox]:not(:checked)').first().check();
  await page.waitForFunction(() => !document.querySelector('#checksMain li[data-ck-id="COPEN1"]'), null, { timeout: 3000 });
  ok(await page.evaluate(() => window.__ckLeft), 'the row got ck-leaving before it went');
  ok(!(await ids()).includes('COPEN1') && (await ids()).includes('EPART1'), 'COPEN1 is gone, EPART1 stays');
  // PRO170: Home is the first tab (Ctrl/Cmd+1); Checks is the 7th, Automations the 8th.
  await page.locator('#checksMain .ck-title').click();
  await page.keyboard.press('Control+1');
  ok(await page.evaluate(() => document.getElementById('homePanel')?.classList.contains('active')), 'Ctrl+1 opens Home');
  await page.keyboard.press('Control+7'); // state.js MAIN_TAB_ORDER: home, tasks, projects, memory, settings, metrics, checks, automations
  ok(await page.evaluate(() => document.getElementById('checksPanel')?.classList.contains('active')), 'Ctrl+7 opens Checks');

  // ===== Sidebar layout again: a ticket that leaves hands the selection to the next; switching redraws in place =====
  // The tick is saved a moment after it: leaving first would raise the unsaved-changes prompt (tasks-main.js beforeunload) and hang goto/reload.
  await page.waitForFunction(async () => {
    const d = await fetch('/tasks.json?scope=live', { cache: 'no-store' }).then(r => r.json());
    const t = d.sections.flatMap(s => s.tasks).find(x => x.id === 'COPEN1');
    return !!t && t.checks.every(c => c.checked);
  }, null, { timeout: 10000 });
  await boot('side');
  await card('EPART1').waitFor();
  ok((await cardIds()).join() === 'CKID1,CAUDIO1,EPART1,CTICKB1,CHARD1,CHELD1', `cards after COPEN1 went: ${await cardIds()}`);
  await card('EPART1').click();
  ok((await ids()).join() === 'EPART1', 'EPART1 is selected');
  await page.locator('#checksMain .ck-detail input[type=checkbox]:not(:checked)').first().click(); // click, not check(): the pane redraws for the next ticket
  await page.waitForFunction(() => !document.querySelector('#checksMain .ck-card[data-ck-card="EPART1"]'), null, { timeout: 3000 });
  ok((await card('CTICKB1').getAttribute('aria-selected')) === 'true' && (await ids()).join() === 'CTICKB1', 'the next ticket is selected when the selected one leaves');
  // The layout button swaps the page in place (no reload, no stale pane).
  await page.locator('#layoutToggle').click();
  await page.waitForFunction(() => document.getElementById('checksMain')?.dataset.layout === 'top');
  ok((await page.locator('#checksMain .ck-card').count()) === 0 && (await li('CTICKB1').locator('.rp-checks').count()) === 0, 'in the top bar layout the row is closed and there is no master list');
  await page.locator('#layoutToggle').click();
  await page.waitForFunction(() => document.getElementById('checksMain')?.dataset.layout === 'side');
  ok((await li('CTICKB1').locator('.rp-checks').count()) === 1 && (await page.locator('#checksMain .ck-card').count()) === 5, 'and back to master-detail');
  ok(errors.length === 0, `page errors: ${errors.join('; ')}`);
}
