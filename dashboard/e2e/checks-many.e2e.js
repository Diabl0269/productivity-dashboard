// AGE584: the Checks page with many items (60, 24 of them decisions), against the real serve.js on a synthetic CH_HOME.
// Everything opens closed, one press opens or closes all, nothing redraws the page, and a refresh keeps rows and focus.
//   D=$(mktemp -d); node dashboard/e2e/checks-many-fixture.js $D
//   CH_HOME=$D PORT=3149 node serve.js &
//   playwright-cli open http://localhost:3149/dashboard/checks
//   playwright-cli run-code --filename=dashboard/e2e/checks-many.e2e.js    (throws on failure)
async (page) => {
  const ok = (cond, msg) => { if (!cond) throw new Error(`checks-many e2e: ${msg}`); };
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setViewportSize({ width: 1440, height: 900 });
  // No service worker here: it fetches pictures itself, past page.route, and the slow-picture check below needs that.
  await page.addInitScript(() => { if (navigator.serviceWorker) navigator.serviceWorker.register = () => new Promise(() => {}); });
  const saved = () => page.waitForFunction(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return !e.defaultPrevented; }, null, { timeout: 15000 });
  const boot = async (layout) => {
    await saved(); await page.goto('http://localhost:3149/dashboard/checks');
    await page.evaluate(async () => { for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister(); });
    await page.evaluate((l) => { for (const k of Object.keys(localStorage)) if (k.startsWith('checks.')) localStorage.removeItem(k); localStorage.setItem('dashboard.layout', l); }, layout);
    await saved(); await page.reload();
    await page.locator(layout === 'top' ? '#checksMain .ck-row' : '#checksMain .ck-card').first().waitFor();
  };
  const row = id => page.locator(`#checksMain .ck-row[data-ck-id="${id}"]`);
  const toggle = id => row(id).locator(':scope > .ck-row-head > .ck-row-toggle');
  const count = sel => page.locator(`#checksMain ${sel}`).count();
  const focusRow = () => page.evaluate(() => (document.activeElement?.classList.contains('ck-row-toggle') ? document.activeElement.closest('.ck-row').dataset.ckId : ''));
  const closed = () => page.waitForFunction(() => !document.querySelector('#checksMain .ck-open, #checksMain .ck-row-card'), null, { timeout: 3000 });

  // ===== Top bar look =====
  await boot('top');
  ok((await count('.ck-row')) === 60, `60 rows: ${await count('.ck-row')}`);
  ok((await count('.ck-row:not([data-ck-type="check"])')) === 24, '24 of them decisions');
  ok((await count('.ck-open')) === 0 && (await count('.ck-row-card')) === 0, 'no row of any type starts open');
  ok((await page.$$eval('#checksMain .ck-row-toggle', ns => ns.every(n => n.getAttribute('aria-expanded') === 'false' && n.getAttribute('aria-label')))), 'every row says it is closed and has a name');
  const shape = await page.$$eval('#checksMain .ck-row', (ns) => ns.map((n) => { const r = n.getBoundingClientRect(); return { h: r.height, w: r.width, x: r.x, kind: !!n.querySelector('.ck-kind'), mins: n.querySelector('.ck-effort')?.textContent }; }));
  ok(shape.every(s => s.h < 44 && s.w === shape[0].w && s.x === shape[0].x && s.w > 1000), 'every row is one full-width line');
  ok(shape.every(s => s.kind && /^(~\d+ min|–)$/.test(s.mins)), 'every row shows its kind and time');
  ok((await row('ask:MASK1#1').locator('.ck-row-title').innerText()) === 'Question number 1: round or square?', 'a question row says the question');

  ok((await row('ask:MASK4#1').locator('.ck-row-head').innerText()).includes('Unblocks a run') && (await count('.ck-row-head .rp-tag-unblocks')) === 1, 'a question a run waits for says so while closed');

  // A slow picture never moves the page: its row is as tall before it arrives as after.
  let release;
  const gate = new Promise((r) => { release = r; });
  await page.route(/slow\.png/, async (r) => { await gate; await r.continue(); });
  await toggle('MCHK5').click();
  await row('MCHK5').locator('img.ce-still').first().waitFor({ state: 'attached' });
  await page.waitForTimeout(400);
  const still = () => row('MCHK5').evaluate(n => ({ h: n.offsetHeight, loaded: n.querySelector('img.ce-still').naturalWidth }));
  const waiting = await still();
  release();
  await page.waitForFunction(() => document.querySelector('#checksMain .ck-row[data-ck-id="MCHK5"] img.ce-still').naturalWidth > 0);
  const arrived = await still();
  ok(waiting.loaded === 0 && waiting.h > 300 && waiting.h === arrived.h, `no jump when a picture arrives: ${JSON.stringify([waiting, arrived])}`);
  await page.unroute(/slow\.png/);
  await toggle('MCHK5').click();
  await closed();

  // Open all / Close all act on every type, in place: the same row nodes stay.
  await page.evaluate(() => { window.__rows = [...document.querySelectorAll('#checksMain .ck-row')]; });
  await page.locator('[data-ck-bulk="open-all"]').click();
  ok((await count('.ck-open')) === 60 && (await count('.ck-row-card')) === 60, 'Open all opens all 60');
  await page.waitForFunction(() => document.querySelector('#checksMain .ce-still')?.naturalWidth === 2880, null, { timeout: 5000 });
  ok(await page.$$eval('#checksMain .ce-still', ns => ns.every((n) => { const r = n.getBoundingClientRect(); return r.width <= 521 && r.height <= 341 && r.right <= n.closest('.rp-check-what').getBoundingClientRect().right + 1; })), 'a full screenshot fits its check');
  await page.locator('[data-ck-bulk="close-all"]').click();
  await closed();
  ok(await page.evaluate(() => window.__rows.every(n => n.isConnected)), 'nothing was redrawn');

  // A row opens smoothly: partway through the fold it is neither shut nor fully open.
  await toggle('MCHK1').focus();
  const mid = await page.evaluate(async () => {
    const li = document.activeElement.closest('.ck-row');
    const before = li.offsetHeight;
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    const seen = [];
    for (let i = 0; i < 60; i++) { await new Promise(r => requestAnimationFrame(r)); seen.push(li.offsetHeight); }
    return { before, seen, end: li.offsetHeight };
  });
  ok(mid.end > mid.before && mid.seen.some(h => h > mid.before + 2 && h < mid.end - 2), `the fold slides: ${mid.before} -> ${mid.end}`);
  ok((await focusRow()) === 'MCHK1', 'focus stays on the row');

  // A data refresh (another writer changed a ticket) keeps the open row, focus and scroll.
  await toggle('ask:MASK2#1').click();
  ok((await row('ask:MASK2#1').locator('.rp-ask-q button[data-ticket="MCHK3"]').count()) === 1, 'a ticket named in a question is still a button');
  await page.waitForTimeout(350); // the row above has finished opening
  await toggle('MCHK30').focus();
  const at = await page.evaluate(() => document.getElementById('checksPanel').scrollTop);
  ok(at > 200, `the page is scrolled: ${at}`);
  await page.evaluate(() => { document.querySelector('#checksMain .ck-row').dataset.old = '1'; });
  await page.evaluate(async () => { const m = await import('/dashboard/js/checks-view.js'); m.refreshChecksView(); });
  ok((await count('.ck-row[data-old]')) === 0, 'the page was redrawn');
  ok((await count('.ck-open')) === 2 && (await toggle('MCHK1').getAttribute('aria-expanded')) === 'true', 'the open rows are still open, no other is');
  ok((await focusRow()) === 'MCHK30', `focus is back on its row: ${await focusRow()}`);
  ok(Math.abs((await page.evaluate(() => document.getElementById('checksPanel').scrollTop)) - at) < 2, 'and the page did not scroll');
  // The same inside a card: the control you were on keeps focus.
  await toggle('MCHK1').focus();
  await page.keyboard.press('Enter');
  const inside = await page.evaluate(() => document.activeElement.getAttribute('aria-label'));
  await page.evaluate(async () => { const m = await import('/dashboard/js/checks-view.js'); m.refreshChecksView(); });
  ok(inside && (await page.evaluate(() => document.activeElement.getAttribute('aria-label'))) === inside, `focus stays on "${inside}"`);
  // Esc comes back from a tick box too.
  await row('MCHK1').locator('input[type=checkbox]').first().focus();
  await page.keyboard.press('Escape');
  ok((await focusRow()) === 'MCHK1', 'Esc on a tick box returns to the row');
  await page.keyboard.press('Shift+ArrowLeft');
  await closed();

  // AGE576: an answered question leaves the list while its Undo waits in the bottom message; focus moves to the next row.
  await toggle('ask:MASK3#1').click();
  await row('ask:MASK3#1').locator('.rp-ask-option[data-option="B"]').click();
  await row('ask:MASK3#1').waitFor({ state: 'detached' });
  ok((await count('.ck-row')) === 59, 'the answered row left');
  ok((await page.locator('#answerToasts .answer-toast').count()) === 1, 'one message for one answer');
  await page.waitForFunction(() => document.activeElement?.classList.contains('ck-row-toggle'), null, { timeout: 3000 });
  await toggle('MCHK1').click();
  await page.locator('[data-ck-bulk="close-all"]').click();
  await closed();
  await page.locator('#answerToasts .answer-toast-undo').click();
  await row('ask:MASK3#1').waitFor();
  await page.waitForFunction(() => document.activeElement?.closest('.ck-row')?.dataset.ckId === 'ask:MASK3#1', null, { timeout: 3000 });
  ok((await count('.ck-row')) === 60, 'Undo brings the row back');
  ok((await count('#answerToasts .answer-toast')) === 0 || (await page.locator('#answerToasts .answer-toast:not(.answer-toast-leaving)').count()) === 0, 'and the message goes');
  await page.locator('[data-ck-bulk="close-all"]').click();
  await closed();

  // Filters narrow the list and never reopen anything; together they can leave nothing, and Show all clears them.
  await page.locator('[data-ck-control="effort"]').selectOption('max2');
  await page.waitForFunction(() => document.querySelectorAll('#checksMain .ck-row').length < 60);
  ok((await page.$$eval('#checksMain .ck-effort', ns => ns.every(n => ['~1 min', '~2 min'].includes(n.textContent)))), '2 min or less keeps only those');
  await page.locator('[data-ck-kind="person"]').click();
  await page.locator('.ck-show-all').waitFor();
  await page.locator('.ck-show-all').click();
  await page.waitForFunction(() => document.querySelectorAll('#checksMain .ck-row').length === 60);
  ok((await page.locator('[data-ck-control="effort"]').inputValue()) === '', 'Show all clears the Effort filter too');
  await page.locator('[data-ck-control="waited"]').selectOption('d7');
  await page.waitForFunction(() => document.querySelectorAll('#checksMain .ck-row').length < 60);
  ok((await row('MCHK36').count()) === 0 && (await row('MCHK1').count()) === 1, 'Waited a week or more drops the item added today');
  await page.locator('[data-ck-control="waited"]').selectOption('');
  ok((await count('.ck-open')) === 0, 'still nothing open');

  // PRO235: a divider between the two chip groups on one line; none when the second group wraps.
  const divider = () => page.evaluate(() => {
    const [a, b] = document.querySelectorAll('#checksMain .ck-chip-groups > .ck-types');
    const line = document.querySelector('#checksMain .ck-chip-line').getBoundingClientRect();
    const r = b.getBoundingClientRect();
    return { sameLine: Math.abs(r.top - a.getBoundingClientRect().top) < 4, shown: r.left >= line.left && getComputedStyle(b).borderLeftWidth === '1px' };
  });
  const wide = await divider();
  ok(wide.sameLine && wide.shown, `the divider shows on one line: ${JSON.stringify(wide)}`);
  await page.setViewportSize({ width: 860, height: 900 });
  const narrow = await divider();
  ok(!narrow.sameLine && !narrow.shown, `no stray divider when wrapped: ${JSON.stringify(narrow)}`);
  await page.setViewportSize({ width: 420, height: 800 });
  ok(await page.evaluate(() => { const p = document.getElementById('checksPanel'); return p.scrollWidth <= p.clientWidth + 1; }), 'a phone-width page does not scroll sideways');
  await page.setViewportSize({ width: 1440, height: 900 });

  // Reduced motion: a row opens at once.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await toggle('MCHK1').focus();
  const jump = await page.evaluate(() => {
    const li = document.activeElement.closest('.ck-row');
    const before = li.offsetHeight;
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    return li.offsetHeight - before;
  });
  ok(jump > 20, `no slide under reduced motion: ${jump}`);
  await page.emulateMedia({ reducedMotion: null });

  // ===== Sidebar look: the item fills the pane, and more cards fit =====
  await boot('side');
  const pane = await page.evaluate(() => {
    const d = document.querySelector('#checksMain .ck-detail').getBoundingClientRect();
    const c = document.querySelector('#checksMain .ck-detail .rp-review-item').getBoundingClientRect();
    const list = document.querySelector('#checksMain .ck-cards').getBoundingClientRect();
    return { pane: d.width, card: c.width, cards: [...document.querySelectorAll('#checksMain .ck-card')].filter(n => n.getBoundingClientRect().bottom <= Math.min(list.bottom, innerHeight)).length };
  });
  ok(pane.card === pane.pane && pane.pane > 700, `a question fills the detail pane: ${JSON.stringify(pane)}`);
  ok(pane.cards >= 6, `at least 6 cards fit: ${pane.cards}`);
  await page.locator('#checksMain .ck-card[data-ck-card="MCHK1"]').click();
  // A narrow pane on a wide enough window: the note goes under the check instead of being squeezed beside it.
  await page.setViewportSize({ width: 900, height: 900 });
  const note = await page.evaluate(() => { const r = [...document.querySelectorAll('#checksMain .ck-detail .rp-check-row')].find(n => n.querySelector('input[type=checkbox]')); return { x: r.children[1].getBoundingClientRect().x, nx: r.children[2].getBoundingClientRect().x, w: r.children[2].getBoundingClientRect().width }; });
  ok(note.x === note.nx && note.w > 250, `the note has room at 900 px: ${JSON.stringify(note)}`);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.keyboard.press('Enter');
  await page.locator('#checksMain .ck-detail input[type=checkbox]').first().focus();
  await page.keyboard.press('Escape');
  ok(await page.evaluate(() => document.activeElement?.dataset.ckCard === 'MCHK1'), 'Esc on a tick box returns to the list');
  ok(errors.length === 0, `page errors: ${errors.join('; ')}`);
}
