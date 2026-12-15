// The Checks tab (PRO143), against the real serve.js on a synthetic CH_HOME. AGE454: it runs in both page layouts
// (localStorage dashboard.layout): 'side' = master-detail, 'top' = closed accordion rows with Open all / Close all.
//   D=$(mktemp -d); node dashboard/e2e/checks-page-fixture.js $D
//   CH_HOME=$D PORT=3142 node serve.js &
//   playwright-cli open http://localhost:3142/dashboard/checks
//   playwright-cli run-code --filename=dashboard/e2e/checks-page.e2e.js    (throws on failure)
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
    await page.evaluate((l) => { try { localStorage.setItem('dashboard.layout', l); localStorage.removeItem('checks.hideFinished'); } catch { /* ignore */ } }, layout);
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
    ok((await page.locator('#checksMain h2').innerText()) === 'Checks (3)', `${layout}: heading counts the visible tickets`);
    ok(await firstStop(), `${layout}: the switch is the first Tab stop in the panel`);
  };

  // ===== Sidebar layout (the default): master-detail =====
  await boot('side');
  await card('C-OPEN').waitFor();
  await headerChecks('side');
  const sideCards = await cardIds();
  ok(sideCards.join() === 'C-OPEN,E-PART,C-TICKB', `cards: ${sideCards}`);
  ok(!sideCards.includes('C-DONE'), 'C-DONE is hidden');
  ok((await ids()).join() === 'C-OPEN', `the detail pane shows only the first ticket: ${await ids()}`);
  ok((await card('C-OPEN').getAttribute('aria-selected')) === 'true', 'the first ticket is selected by default');
  ok((await card('C-OPEN').innerText()).includes('1/2 checked'), 'a card carries its n/m checked chip');
  ok((await card('C-OPEN').innerText()).includes('Nov 1'), 'a card carries its date');
  ok((await page.$eval('#checksMain .ck-card.ck-selected', n => getComputedStyle(n).boxShadow)).includes('2px'), 'the selected card has a 2px ring');
  ok((await page.locator('#checksMain .ck-bulk-btn').count()) === 0, 'no Open all / Close all in the sidebar layout');
  ok((await li('C-OPEN').locator('.rp-checks').count()) === 1, 'the selected ticket shows its checks');
  ok((await page.locator('#checksMain .ck-detail .rp-chip-toggle').isVisible()) === false, 'the detail pane has no open/close toggle');
  await sw.focus();
  await page.keyboard.press('Tab');
  ok(await active('#checksMain .ck-card'), 'Tab from the switch lands on the selected card');
  await page.keyboard.press('ArrowDown');
  ok((await card('E-PART').getAttribute('aria-selected')) === 'true' && (await ids()).join() === 'E-PART', 'ArrowDown selects the next ticket and the pane follows');
  ok(await page.evaluate(() => document.activeElement?.dataset.ckCard === 'E-PART'), 'focus stays on the list');
  await page.keyboard.press('End');
  ok((await card('C-TICKB').getAttribute('aria-selected')) === 'true', 'End selects the last ticket');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Home');
  ok((await ids()).join() === 'C-OPEN', 'Home selects the first ticket');
  await page.keyboard.press('Enter');
  ok(await active('#checksMain .ck-detail'), 'Enter moves focus into the detail pane');
  await page.keyboard.press('Escape');
  ok(await page.evaluate(() => document.activeElement?.dataset.ckCard === 'C-OPEN'), 'Esc returns to the list');
  await card('E-PART').click();
  ok((await ids()).join() === 'E-PART', 'clicking a card selects it');
  await card('C-OPEN').click();
  const sideBox = await page.locator('#checksMain .ck-cards').boundingBox();
  ok(sideBox.width > 250 && sideBox.width < 320, `the list column is about 290px: ${sideBox.width}`);

  // ===== Top bar layout: closed accordion rows =====
  await boot('top');
  await li('C-OPEN').waitFor();
  await headerChecks('top');
  const shown = await ids();
  ok(shown.includes('C-OPEN') && shown.includes('E-PART'), `C-OPEN and E-PART show: ${shown}`);
  ok(!shown.includes('C-DONE'), `C-DONE is hidden: ${shown}`);
  ok((await page.locator('#checksMain .rp-checks').count()) === 0, 'every row starts closed');
  ok((await page.locator('#checksMain .ck-card').count()) === 0, 'no master list in the top bar layout');
  // The switch stays first; Open all / Close all come after it.
  await sw.focus();
  await page.keyboard.press('Tab');
  ok(await page.evaluate(() => document.activeElement?.dataset.ckBulk === 'open-all'), 'Tab from the switch lands on Open all');
  await page.keyboard.press('Tab');
  ok(await page.evaluate(() => document.activeElement?.dataset.ckBulk === 'close-all'), 'then Close all');
  await page.keyboard.press('Tab');
  ok(await active('#checksMain li'), 'then the list');
  await page.locator('[data-ck-bulk="open-all"]').click();
  ok((await page.locator('#checksMain .rp-checks').count()) === (await ids()).length, 'Open all opens every row');
  await page.locator('[data-ck-bulk="close-all"]').click();
  ok((await page.locator('#checksMain .rp-checks').count()) === 0, 'Close all closes every row');
  // Shift+Right / Shift+Left in the list.
  await li('E-PART').locator('.rp-chip-toggle').focus();
  await page.keyboard.press('Shift+ArrowRight');
  ok((await page.locator('#checksMain .rp-checks').count()) === (await ids()).length, 'Shift+ArrowRight opens all');
  ok(await page.evaluate(() => document.activeElement?.closest('li')?.dataset.ckId === 'E-PART'), 'focus stays on the same row');
  await page.keyboard.press('Shift+ArrowLeft');
  ok((await page.locator('#checksMain .rp-checks').count()) === 0, 'Shift+ArrowLeft closes all');
  // The person's own open sticks across a redraw (the switch redraws the page).
  await li('C-OPEN').locator('.rp-chip-toggle').click();
  ok((await li('C-OPEN').locator('.rp-checks').count()) === 1, 'a row opens on its own chip');
  await sw.click();
  await li('C-DONE').waitFor();
  await sw.click();
  await page.waitForFunction(() => !document.querySelector('#checksMain li[data-ck-id="C-DONE"]'));
  ok((await li('C-OPEN').locator('.rp-checks').count()) === 1 && (await li('E-PART').locator('.rp-checks').count()) === 0, 'an open row stays open and a closed one stays closed after a redraw');

  // FRO2246: a ticket id in a check's text is a button that opens that ticket; a non-ticket (A4) stays text.
  // The check's board link and still show beside it.
  const idBtn = li('C-OPEN').locator('button.rp-text-id[data-ticket="FRO9"]');
  ok((await idBtn.count()) === 1, 'FRO9 in the check text is a button');
  ok((await li('C-OPEN').locator('button.rp-text-id[data-ticket="A4"]').count()) === 0, 'A4 is not a ticket, so it stays text');
  ok((await idBtn.getAttribute('aria-label')) === 'Open ticket FRO9', 'the id button is labelled');
  const board = li('C-OPEN').locator('a.rp-check-link');
  ok((await board.count()) === 1 && (await board.getAttribute('href')) === 'https://claude.ai/artifact/example', 'the check shows its board link');
  ok((await li('C-OPEN').locator('img.ce-still').count()) === 1, 'the check shows its still');
  await li('C-OPEN').screenshot({ path: '/private/tmp/claude/fro2246/check-row-ids.png' }).catch(() => {});
  await idBtn.focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.getElementById('taskDetailOverlay')?.classList.contains('visible') && document.getElementById('tdTitle')?.value === 'Ticket FRO9', null, { timeout: 3000 });
  await page.keyboard.press('Escape');

  // Switch off: C-DONE shows as finished.
  await sw.click();
  await li('C-DONE').waitFor();
  ok((await li('C-DONE').getAttribute('class')).includes('ck-finished'), 'C-DONE has ck-finished');
  ok((await li('C-DONE').locator('.ck-finished-chip').count()) === 1, 'C-DONE carries the waits-for-notes-run chip');
  ok((await page.locator('#checksMain .ck-switch').getAttribute('aria-checked')) === 'false', 'switch reads off');
  ok(await page.evaluate(() => document.activeElement?.classList.contains('ck-switch')), 'focus returns to the switch');
  ok((await page.$$eval('#checksMain li.ck-finished', ns => ns.length)) === 1, 'only the finished ticket is marked finished');

  // Switch on again, then reload: the choice is remembered.
  await page.locator('#checksMain .ck-switch').click();
  await page.waitForFunction(() => !document.querySelector('#checksMain li[data-ck-id="C-DONE"]'));
  await page.locator('#checksMain .ck-switch').click();
  await li('C-DONE').waitFor();
  await saved(); await page.reload();
  await li('C-DONE').waitFor();
  ok((await page.locator('#checksMain .ck-switch').getAttribute('aria-checked')) === 'false', 'switch state is remembered after a reload');
  await page.locator('#checksMain .ck-switch').click();
  await page.waitForFunction(() => !document.querySelector('#checksMain li[data-ck-id="C-DONE"]'));
  await saved(); await page.reload();
  await li('C-OPEN').waitFor();
  ok((await page.locator('#checksMain .ck-switch').getAttribute('aria-checked')) === 'true', 'switch on is remembered too');

  // Arrow keys move between tickets.
  const toggles = page.locator('#checksMain li[data-ck-id] .rp-chip-toggle');
  await toggles.nth(0).focus();
  await page.keyboard.press('ArrowDown');
  ok(await page.evaluate(() => document.activeElement === document.querySelectorAll('#checksMain li[data-ck-id] .rp-chip-toggle')[1]), 'ArrowDown focuses the second ticket');
  await page.keyboard.press('ArrowUp');
  ok(await page.evaluate(() => document.activeElement === document.querySelectorAll('#checksMain li[data-ck-id] .rp-chip-toggle')[0]), 'ArrowUp focuses the first ticket');
  await page.keyboard.press('End');
  ok(await page.evaluate(() => document.activeElement === [...document.querySelectorAll('#checksMain li[data-ck-id] .rp-chip-toggle')].pop()), 'End focuses the last ticket');
  await page.keyboard.press('Home');
  ok(await page.evaluate(() => document.activeElement === document.querySelectorAll('#checksMain li[data-ck-id] .rp-chip-toggle')[0]), 'Home focuses the first ticket');

  // Ticking C-OPEN's last check animates the row out, then removes it (its row is open: a reload closes the rows).
  await li('C-OPEN').locator('.rp-chip-toggle').click();
  await page.evaluate(() => {
    window.__ckLeft = false;
    new MutationObserver(() => {
      if (document.querySelector('#checksMain li.ck-leaving')) window.__ckLeft = true;
    }).observe(document.getElementById('checksMain'), { subtree: true, attributes: true, attributeFilter: ['class'] });
  });
  await li('C-OPEN').locator('input[type=checkbox]:not(:checked)').first().check();
  await page.waitForFunction(() => !document.querySelector('#checksMain li[data-ck-id="C-OPEN"]'), null, { timeout: 3000 });
  ok(await page.evaluate(() => window.__ckLeft), 'the row got ck-leaving before it went');
  ok(!(await ids()).includes('C-OPEN') && (await ids()).includes('E-PART'), 'C-OPEN is gone, E-PART stays');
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
    const t = d.sections.flatMap(s => s.tasks).find(x => x.id === 'C-OPEN');
    return !!t && t.checks.every(c => c.checked);
  }, null, { timeout: 10000 });
  await boot('side');
  await card('E-PART').waitFor();
  ok((await cardIds()).join() === 'E-PART,C-TICKB', `cards after C-OPEN went: ${await cardIds()}`);
  ok((await ids()).join() === 'E-PART', 'E-PART is selected');
  await page.locator('#checksMain .ck-detail input[type=checkbox]:not(:checked)').first().click(); // click, not check(): the pane redraws for the next ticket
  await page.waitForFunction(() => !document.querySelector('#checksMain .ck-card[data-ck-card="E-PART"]'), null, { timeout: 3000 });
  ok((await card('C-TICKB').getAttribute('aria-selected')) === 'true' && (await ids()).join() === 'C-TICKB', 'the next ticket is selected when the selected one leaves');
  // The layout button swaps the page in place (no reload, no stale pane).
  await page.locator('#layoutToggle').click();
  await page.waitForFunction(() => document.getElementById('checksMain')?.dataset.layout === 'top');
  ok((await page.locator('#checksMain .ck-card').count()) === 0 && (await li('C-TICKB').locator('.rp-checks').count()) === 0, 'in the top bar layout the row is closed and there is no master list');
  await page.locator('#layoutToggle').click();
  await page.waitForFunction(() => document.getElementById('checksMain')?.dataset.layout === 'side');
  ok((await li('C-TICKB').locator('.rp-checks').count()) === 1 && (await page.locator('#checksMain .ck-card').count()) === 1, 'and back to master-detail');
  ok(errors.length === 0, `page errors: ${errors.join('; ')}`);
}
