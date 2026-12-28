// PRO245: the Checks page plays the look checks one at a time, against the real serve.js on a synthetic CH_HOME.
// Nothing passes unless Fine is pressed, a comment keeps the check open, and the player carries on where it stopped.
//   D=$(mktemp -d); node dashboard/e2e/check-player-fixture.js $D
//   CH_HOME=$D PORT=3150 node serve.js &
//   playwright-cli open http://localhost:3150/dashboard/checks --browser=chrome   (Chrome: the clips are H.264)
//   playwright-cli run-code --filename=dashboard/e2e/check-player.e2e.js    (throws on failure; a fresh fixture each run)
async (page) => {
  const ok = (cond, msg) => { if (!cond) throw new Error(`check-player e2e: ${msg}`); };
  const BASE = 'http://localhost:3150';
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setViewportSize({ width: 1440, height: 900 });
  const saved = () => page.waitForFunction(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return !e.defaultPrevented; }, null, { timeout: 15000 });
  const boot = async (layout) => {
    await saved(); await page.goto(`${BASE}/dashboard/checks`);
    await page.evaluate((l) => { localStorage.setItem('dashboard.layout', l); }, layout);
    await saved(); await page.reload();
    await page.locator(layout === 'top' ? '#checksMain .ck-row' : '#checksMain .ck-card').first().waitFor();
  };
  const dialog = page.locator('dialog.ckp');
  const counter = () => dialog.locator('.ckp-counter').innerText();
  const pane = () => dialog.locator('.ckp-pane').last();
  const question = () => pane().locator('.ckp-question').innerText();
  const settled = () => page.waitForFunction(() => { const d = document.querySelector('dialog.ckp'); return d && !d.hasAttribute('data-busy') && d.querySelectorAll('.ckp-pane').length === 1; }, null, { timeout: 8000 });
  const onCard = async (text) => { await settled(); ok((await question()).includes(text), `expected the card "${text}", got "${await question()}"`); };
  const closed = () => dialog.waitFor({ state: 'detached', timeout: 8000 });
  const press = async (key) => { await page.keyboard.press(key); await settled(); };
  const ticket = id => page.evaluate(async (tid) => {
    const doc = await (await fetch('/tasks.json', { cache: 'no-store' })).json();
    for (const s of doc.sections) { const t = s.tasks.find(x => x.id === tid); if (t) return { section: s.id, checked: !!t.checked, checks: t.checks || [], notes: t.reviewNotes || [] }; }
    return null;
  }, id);
  const ticked = async (id) => { await saved(); return (await ticket(id)).checks.filter(c => c.checked).map(c => c.text); };
  const focused = () => page.evaluate(() => document.activeElement?.className || document.activeElement?.tagName);
  const playAll = page.locator('#checksMain .ck-play-all');
  const input = dialog.locator('.ckp-note .td-review-note-input');

  // ===== Entry points =====
  await boot('top');
  await page.evaluate(() => localStorage.removeItem('checks.player.skipped'));
  ok((await playAll.innerText()) === 'Play looks (6)', `head button: ${await playAll.innerText()}`);
  ok((await page.locator('#checksMain .ck-row .ck-play').count()) === 3, 'three tickets have looks, so three row buttons');
  ok((await page.locator('#checksMain .ck-row[data-ck-id="T9"] .ck-play').innerText()) === '▶ 3', 'the epic counts its three looks (no sound, no linked question)');
  const heights = await page.$$eval('#checksMain .ck-row', ns => ns.map(n => n.getBoundingClientRect().height));
  ok(heights.every(h => h < 44), `rows stay one line: ${heights}`);
  ok((await page.locator('#checksMain .ck-row[data-ck-id^="ask:"] .ck-play').count()) === 0, 'no button on a question');

  // A row's button plays that ticket only, and Close gives focus back to it.
  await page.locator('#checksMain .ck-row[data-ck-id="T9"] .ck-play').click();
  await onCard('does the clip match the still?');
  ok((await counter()) === '1 of 3', `scope: ${await counter()}`);
  ok((await pane().locator('video').count()) === 1 && (await pane().locator('img.ce-still').count()) === 1, 'clip and still both show');
  await press('Escape');
  await closed();
  await page.waitForFunction(() => document.activeElement?.dataset.ckPlay === 'T9', null, { timeout: 3000 });
  ok((await page.locator('#checksMain .ck-row.ck-open').count()) === 0, 'the row button did not open the row');

  // ===== Play all: Fine, Skip, comment, close =====
  await playAll.click();
  await onCard('first square');
  ok((await counter()) === '1 of 6', `counter: ${await counter()}`);
  ok((await focused()).includes('ckp-pane'), `focus starts on the card, not on Fine: ${await focused()}`);
  await page.waitForFunction(() => { const v = document.querySelector('dialog.ckp video'); return v && !v.paused && v.videoWidth > 0; }, null, { timeout: 8000 });
  ok(await pane().locator('video').evaluate(v => v.muted && v.loop && v.controls && v.playsInline), 'the clip is muted, loops and has controls');
  await press('Space');
  ok(await pane().locator('video').evaluate(v => v.paused), 'Space pauses');
  await press('Space');
  ok(await pane().locator('video').evaluate(v => !v.paused), 'Space plays again');
  ok((await ticked('T2')).length === 0, 'opening and pausing ticked nothing');
  const boxBefore = await pane().locator('.ckp-media').boundingBox();
  // A double-click on Fine ticks one check only.
  await dialog.locator('.ckp-fine').dblclick();
  await onCard('second square');
  ok((await ticked('T2')).join() === 'Does the first square slide in?', `Fine ticked the first: ${await ticked('T2')}`);
  const boxAfter = await pane().locator('.ckp-media').boundingBox();
  ok(Math.abs(boxBefore.height - boxAfter.height) < 1 && Math.abs(boxBefore.y - boxAfter.y) < 1, `the media box does not move between cards: ${JSON.stringify([boxBefore, boxAfter])}`);
  await press('s');
  await onCard('still look sharp');
  ok((await counter()) === '3 of 6', 'skip moves on');
  ok((await pane().locator('video').count()) === 0 && (await pane().locator('img.ce-still').count()) === 1, 'a still without a clip');
  // Letters are plain text in the comment box; Enter saves and stays, Cmd+Enter saves, ticks and moves on (PRO251).
  await press('c');
  ok((await input.evaluate(n => n === document.activeElement && n.value === '')), 'C focuses the box without typing c');
  await dialog.locator('.ckp-note input[type=file]').evaluate((node) => {
    const dt = new DataTransfer();
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpE3wAAAABJRU5ErkJggg==';
    dt.items.add(new File([Uint8Array.from(atob(png), c => c.charCodeAt(0))], 'x.png', { type: 'image/png' }));
    node.files = dt.files;
    node.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await input.focus();
  await page.keyboard.type('fsc u soft edges');
  ok((await counter()) === '3 of 6', 'typing moved nothing');
  await press('Enter');
  await onCard('still look sharp');
  ok((await counter()) === '3 of 6', 'Enter stays on the check');
  ok((await input.evaluate(n => n === document.activeElement && n.value === '')), 'the box is empty and focused again');
  ok((await dialog.locator('.td-note-thumb').count()) === 0, 'the saved image is not staged again');
  ok((await pane().locator('.ckp-state-note').count()) === 1, 'the note is listed');
  await saved();
  ok((await ticked('T3')).length === 0, 'Enter ticks nothing');
  await page.keyboard.type('and a second one');
  await press('Meta+Enter');
  await onCard('does the clip match the still?');
  await saved();
  let t3 = await ticket('T3');
  ok(t3.notes.map(n => n.text).join() === 'fsc u soft edges,and a second one' && t3.notes.every(n => n.check === 'Does the still look sharp?'), `both notes kept: ${JSON.stringify(t3.notes)}`);
  ok((t3.notes[0].images || []).length === 1 && !(t3.notes[1].images || []).length, `the image is on the first note only: ${JSON.stringify(t3.notes)}`);
  ok(t3.checks[0].checked, 'Cmd+Enter ticked the check');
  await press('ArrowLeft');
  await onCard('still look sharp');
  await input.focus();
  await press('Meta+Enter'); // empty box, already ticked: moves on, never unticks
  await onCard('does the clip match the still?');
  ok((await ticked('T3')).length === 1, 'still ticked');
  await press('Escape');
  await closed();

  // ===== Reload: carries on; the skipped one goes last =====
  await boot('top');
  ok((await playAll.innerText()) === 'Play looks (4)', `what is left: ${await playAll.innerText()}`);
  await playAll.focus();
  await press('Enter');
  await onCard('does the clip match the still?');
  ok((await counter()) === '1 of 4', `resumed: ${await counter()}`);
  ok((await ticked('T2')).length === 1 && (await ticked('T3')).length === 1 && (await ticked('T9')).length === 0, 'only Fine and Cmd+Enter tick');

  // A held key passes nothing.
  await page.evaluate(() => { for (const key of ['f', 'Enter', 's']) document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key, repeat: true, bubbles: true, cancelable: true })); });
  await settled();
  ok((await counter()) === '1 of 4' && (await ticked('T9')).length === 0, 'held keys did nothing');
  await press('c');
  await input.evaluate(n => n.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, repeat: true, bubbles: true, cancelable: true })));
  await settled();
  ok((await counter()) === '1 of 4' && (await ticked('T9')).length === 0, 'a held Cmd+Enter did nothing');
  await press('Escape');

  // ===== Keyboard only: a comment typed, then Fine, keeps both =====
  await press('c');
  await page.keyboard.type('nice fit f');
  await press('Escape');
  ok((await dialog.count()) === 1 && (await focused()).includes('ckp-pane'), 'Esc leaves the box, not the player');
  ok((await ticket('T9')).notes.length === 0, 'leaving the box saves nothing yet');
  for (let i = 0; i < 20 && !(await focused()).includes('ckp-fine'); i++) await page.keyboard.press('Tab');
  ok((await focused()).includes('ckp-fine'), `Tab reaches Fine: ${await focused()}`);
  await press('Enter');
  await onCard('missing clip');
  ok((await focused()).includes('ckp-fine'), 'focus stays on the button that was pressed');
  await saved();
  let e = await ticket('T9');
  ok(e.checks[0].checked && e.notes.length === 1 && e.notes[0].text === 'nice fit f', `both kept: ${JSON.stringify([e.checks[0], e.notes])}`);
  // A clip that will not load says so.
  await pane().locator('.ckp-media-none').waitFor({ timeout: 8000 });
  ok((await pane().locator('.ckp-media-none').innerText()).includes('would not load'), 'broken clip');
  await press('ArrowLeft');
  await onCard('does the clip match the still?');
  ok((await pane().locator('.ckp-state').innerText()).includes('You passed this one') && (await pane().locator('.ckp-state').innerText()).includes('nice fit f'), 'Back shows its state');
  await press('s'); // Next
  await onCard('missing clip');
  await press('s'); // skip the broken one
  await onCard('last clip loop');
  ok((await pane().locator('.rp-check-agent').count()) === 1 && (await pane().locator('.rp-check-link').count()) === 1 && (await pane().locator('.ce-group-head button').count()) === 1, 'badge, board link, Open project');

  // ===== The last check of a ticket moves it to Done; Back and Undo take it back =====
  await press('f');
  await onCard('second square'); // skipped before the reload, so it comes last
  ok((await counter()) === '4 of 4', `skipped last: ${await counter()}`);
  await press('f');
  await dialog.locator('.ckp-end').waitFor();
  await settled();
  ok((await dialog.locator('.ckp-end-counts').innerText()) === '3 fine · 0 commented · 1 skipped', `end card: ${await dialog.locator('.ckp-end-counts').innerText()}`);
  await saved();
  let t2 = await ticket('T2');
  ok(t2.section === 'done' && t2.checks.every(c => c.checked), `T2 went to Done: ${JSON.stringify(t2)}`);
  ok((await dialog.locator('.ckp-message').innerText()).includes('T2: every check passed'), 'the move is said inside the player');
  await press('ArrowLeft');
  await onCard('second square');
  await press('u');
  await saved();
  t2 = await ticket('T2');
  ok(t2.section === 'review' && t2.checks[0].checked && !t2.checks[1].checked, `Undo brought T2 back: ${JSON.stringify(t2)}`);

  // ===== Skipped round =====
  await press('s');
  await dialog.locator('.ckp-end').waitFor();
  await dialog.locator('.ckp-again').click();
  await onCard('missing clip');
  ok((await counter()) === '1 of 2', `the skipped ones: ${await counter()}`);

  // A ticket id closes the player before the ticket window opens; the comment typed first is saved.
  await press('c');
  await page.keyboard.type('clip is gone');
  await pane().locator('button[data-ticket="T9"]').click();
  await closed();
  await page.locator('#taskDetailOverlay:not([hidden])').waitFor();
  await saved();
  ok((await ticket('T9')).notes.some(n => n.text === 'clip is gone'), 'saved on the way out');
  await page.keyboard.press('Escape');

  // ===== A comment that cannot be saved stays, with the reason in the dialog =====
  await boot('top');
  await playAll.click();
  await settled();
  const at = await question();
  await page.route(/api\/note-image/, r => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"disk full"}' }));
  await dialog.locator('.ckp-note input[type=file]').evaluate((node) => {
    const dt = new DataTransfer();
    dt.items.add(new File([new Uint8Array([137, 80, 78, 71])], 'x.png', { type: 'image/png' }));
    node.files = dt.files;
    node.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await dialog.locator('.td-note-thumb').waitFor();
  await dialog.locator('.ckp-fine').click();
  await settled();
  ok((await question()) === at && (await ticked('T2')).length === 1, 'nothing moved, nothing ticked');
  ok((await dialog.locator('.ckp-message.ckp-error').innerText()).includes('disk full'), `the error shows: ${await dialog.locator('.ckp-message').innerText()}`);
  await input.focus();
  await press('Meta+Enter');
  ok((await question()) === at && (await ticked('T2')).length === 1, 'Cmd+Enter with a failed save ticks nothing');
  await dialog.locator('.hp-dlg-close').click();
  await settled();
  ok((await dialog.count()) === 1, 'Close stays too');
  await page.unroute(/api\/note-image/);
  await dialog.locator('.td-note-thumb-remove').click();
  await dialog.locator('.hp-dlg-close').click();
  await closed();

  // ===== Reduced motion cuts, motion slides =====
  await playAll.click();
  await settled();
  const sliding = () => page.evaluate(async () => {
    document.querySelector('dialog.ckp .ckp-skip').click();
    const seen = [];
    for (let i = 0; i < 30; i++) { await new Promise(r => requestAnimationFrame(r)); seen.push([...document.querySelectorAll('dialog.ckp .ckp-pane')].map(p => Math.round(new DOMMatrix(getComputedStyle(p).transform).m41))); }
    return seen;
  });
  ok((await sliding()).some(f => f.length === 2 && f[0] < -20 && f[1] > 20), 'the next card slides in as the old one slides out');
  await settled();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await press('ArrowLeft');
  ok((await sliding()).every(f => f.length === 1 && f[0] === 0), 'no slide under reduced motion');
  await page.emulateMedia({ reducedMotion: null });
  await dialog.locator('.hp-dlg-close').click();
  await closed();

  // ===== Sidebar layout and a phone width =====
  await boot('side');
  await page.evaluate(() => localStorage.removeItem('checks.player.skipped'));
  const n = await page.locator('#checksMain .ck-card .ck-play').count();
  ok(n === 1, `one ticket has a look left: ${n}`);
  const card = page.locator('#checksMain .ck-card[data-ck-card="T2"]');
  await card.click();
  await card.locator('.ck-play').focus();
  await press('Enter');
  ok((await counter()).startsWith('1 of '), 'Enter on a card button opens the player');
  await page.setViewportSize({ width: 390, height: 800 });
  const fit = await page.evaluate(() => { const d = document.querySelector('dialog.ckp'); const b = [...d.querySelectorAll('.ckp-actions .ckp-btn')].map(x => x.getBoundingClientRect()); return { wide: d.querySelector('.hp-card').scrollWidth <= 391, buttons: b.every(r => r.left >= 0 && r.right <= 390 && r.bottom <= 800) }; });
  ok(fit.wide && fit.buttons, `fits a phone: ${JSON.stringify(fit)}`);
  await press('Escape');
  await closed();
  await page.waitForFunction(() => document.activeElement?.dataset.ckPlay === 'T2', null, { timeout: 3000 });
  await page.setViewportSize({ width: 1440, height: 900 });
  await saved();
  ok(errors.length === 0, `page errors: ${errors.join('; ')}`);
  return 'check-player ok';
}
