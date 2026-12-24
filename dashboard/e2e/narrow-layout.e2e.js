// PRO146: under 900 px the Home inspector is a closable bottom sheet (shut by default, never saved), and no page
// scrolls sideways at phone width (390x844) on any main tab or Home view. Stills go to $PRO146_OUT, else /private/tmp/claude/pro146.
// AGE473: at phone width the Tickets switch (All tickets / Board / List) stands in for a Tasks entry.
//   D=$(mktemp -d); node dashboard/e2e/home-links-fixture.js $D
//   CH_HOME=$D PORT=3246 node serve.js &
//   playwright-cli open http://127.0.0.1:3246/dashboard/home
//   playwright-cli run-code --filename=dashboard/e2e/narrow-layout.e2e.js    (throws on failure)
async (page) => {
  const ok = (cond, msg) => { if (!cond) throw new Error(`narrow-layout e2e: ${msg}`); };
  const out = (typeof process !== 'undefined' && process.env && process.env.PRO146_OUT) || '/private/tmp/claude/pro146';
  const base = page.url().split('/dashboard')[0];
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const settle = () => page.waitForTimeout(700);
  const anim = () => page.waitForTimeout(350);
  // True as soon as fn() is `want`; a busy machine may take longer than the motion itself.
  const until = async (fn, want = true) => {
    for (const end = Date.now() + 8000; Date.now() < end;) { if ((await fn()) === want) return true; await page.waitForTimeout(100); }
    return false;
  };
  const shot = (name) => page.screenshot({ path: `${out}/${name}.png` });
  const theme = (t) => page.evaluate((v) => document.documentElement.setAttribute('data-theme', v), t);
  const vis = (sel) => page.locator(sel).first().isVisible();
  const view = () => page.evaluate(() => document.querySelector('.hm-view:not(.hm-leave)')?.dataset.view);
  const sheetShown = async () => (await vis('.hm-inspector')) && (await page.evaluate(() => document.querySelector('.hm-inspector').getBoundingClientRect().top < innerHeight - 40));
  const sideways = () => page.evaluate(() => ({ sw: document.scrollingElement.scrollWidth, iw: innerWidth }));
  const noSideways = async (what) => { const s = await sideways(); ok(s.sw <= s.iw + 1, `${what}: page scrolls sideways (${s.sw} > ${s.iw})`); };

  // Phone, Home: the sheet is shut, the floating button is there.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${base}/dashboard/home`);
  await page.evaluate(() => localStorage.clear());
  await page.goto(`${base}/dashboard/home/overview?hproject=bakery`);
  await page.locator('.hm-inspector').waitFor({ state: 'attached' });
  await theme('light');
  await settle();
  ok(await until(sheetShown, false), 'the inspector is hidden on a phone at first');
  const openBtn = page.locator('[data-hm-key="insp-open-sheet"]');
  ok(await openBtn.isVisible(), 'the open button shows');
  ok(await openBtn.getAttribute('aria-label') === 'Show the inspector', 'the open button is labelled');
  const ob = await openBtn.boundingBox();
  ok(ob.width >= 44 && ob.height >= 44, `the open button is 44x44: ${ob.width}x${ob.height}`);
  ok(ob.x + ob.width <= 390 && ob.y + ob.height <= 844, 'the open button is on screen');
  await shot('narrow-closed');

  const closeBtn = page.locator('.hm-insp-toggle');
  const open = async () => { await openBtn.click(); await anim(); ok(await until(sheetShown), 'the sheet opens'); };
  await open();
  ok(await closeBtn.isVisible(), 'the sheet has a visible close control');
  ok(await closeBtn.getAttribute('aria-label') === 'Hide the inspector', 'the close control is labelled');
  const cb = await closeBtn.boundingBox();
  ok(cb.width >= 44 && cb.height >= 44, `the close control is 44x44: ${cb.width}x${cb.height}`);
  const sb = await page.locator('.hm-inspector').boundingBox();
  ok(sb.height <= 844 * 0.71, `the sheet is at most 70vh: ${sb.height}`);
  ok(await page.evaluate(() => document.querySelector('.hm-inspector').contains(document.activeElement)), 'focus moved into the sheet');
  await shot('narrow-sheet-open');
  await theme('dark');
  await shot('narrow-sheet-open-dark');
  await theme('light');
  ok(await page.evaluate(() => localStorage.getItem('home.inspectorOpen')) === null, 'opening the sheet does not save the desktop preference');

  // Close: button, Esc (view unchanged, focus back on the open button), backdrop.
  await closeBtn.click(); await anim();
  ok(await until(sheetShown, false), 'the close button closes the sheet');
  ok(await page.evaluate(() => document.activeElement?.dataset.hmKey) === 'insp-open-sheet', 'focus returns to the open button');
  const v0 = await view();
  await open();
  await page.keyboard.press('Escape'); await anim();
  ok(await until(sheetShown, false), 'Esc closes the sheet');
  ok(await view() === v0, `Esc did not change the view (${v0} -> ${await view()})`);
  ok(await page.evaluate(() => document.activeElement?.dataset.hmKey) === 'insp-open-sheet', 'focus returns after Esc');
  await open();
  await page.mouse.click(195, 60); await anim();
  ok(await until(sheetShown, false), 'a tap on the backdrop closes the sheet');
  ok(await page.evaluate(() => localStorage.getItem('home.inspectorOpen')) === null, 'closing on a phone does not save the desktop preference');

  // Crossing the breakpoint: the desktop column is back, with its own arrow and saved choice.
  await page.setViewportSize({ width: 1280, height: 720 });
  await settle();
  ok(await until(sheetShown), 'at 1280 the inspector column shows');
  ok(!(await openBtn.isVisible()), 'no floating button on desktop');
  const w = () => page.evaluate(() => document.querySelector('.hm-inspector').getBoundingClientRect().width);
  ok(await until(async () => await w() > 200), `the desktop column is wide: ${await w()}`);
  await page.locator('.hm-insp-toggle').click(); await settle();
  ok(await until(async () => await w() < 80), `the arrow collapses the desktop column: ${await w()}`);
  ok(await page.evaluate(() => localStorage.getItem('home.inspectorOpen')) === 'closed', 'the desktop collapse is saved');
  await page.locator('.hm-insp-toggle').click(); await settle();
  ok(await until(async () => await w() > 200), 'the arrow opens it again');
  await page.setViewportSize({ width: 390, height: 844 });
  await settle();
  ok(await until(sheetShown, false), 'back at 390 the sheet is shut again');

  // Phone sweep: every main tab, then every Home view.
  const tabs = await page.evaluate(() => [...document.querySelectorAll('#mainTabToggle button[role="tab"]')].map(b => ({ id: b.id, label: b.textContent.trim() })));
  ok(tabs.length >= 5, `main tabs found: ${tabs.length}`);
  const report = [];
  for (const t of tabs) {
    await page.locator(`#${t.id}`).scrollIntoViewIfNeeded();
    await page.locator(`#${t.id}`).click();
    await settle();
    const s = await sideways();
    report.push(`${t.label}: ${s.sw <= s.iw + 1 ? 'ok' : `SIDEWAYS ${s.sw}>${s.iw}`}`);
    await shot(`tab-${t.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`);
    await noSideways(`tab ${t.label}`);
    const h = await page.locator(`#${t.id}`).boundingBox();
    ok(h.height >= 44, `tab button ${t.label} is at least 44 px tall: ${h.height}`);
  }
  // AGE454: Home's own row of view tabs is gone (the views are top bar entries now: Lanes, Tickets, Map above), so the
  // rest of the sweep is the More menu: Projects, Memory and Settings (AGE473: Tasks is part of Tickets).
  ok((await page.evaluate(() => getComputedStyle(document.querySelector('.hm-views') || document.body).display)) === 'none', "Home's view row is hidden");
  ok(!(await vis('#sideNav')), 'at phone width the sidebar gives way to the top bar');
  // AGE473: the Tickets switch (All tickets / Board / List) stands in for the Tasks entry.
  await page.locator('#navMoreBtn').click();
  ok(await page.locator('#navMoreMenu [data-nav="tasks"]').count() === 0, 'Tasks is not in More');
  await page.keyboard.press('Escape');
  await page.locator('#mainTabToggle > [data-nav="tickets"]').scrollIntoViewIfNeeded();
  await page.locator('#mainTabToggle > [data-nav="tickets"]').click();
  await settle();
  for (const [id, name] of [['listViewBtn', 'List'], ['boardViewBtn', 'Board'], ['allTicketsBtn', 'All tickets']]) {
    await page.locator(`#${id}`).click();
    await settle();
    for (const other of ['allTicketsBtn', 'boardViewBtn', 'listViewBtn']) {
      const b = await page.locator(`#${other}`).boundingBox();
      ok(b && b.x >= 0 && b.x + b.width <= 390, `${name}: ${other} is inside the window: ${JSON.stringify(b)}`);
      ok(b.height >= 44, `${name}: ${other} is at least 44 px tall: ${b.height}`);
    }
    ok(await page.locator(`#${id}`).evaluate(n => n.classList.contains('active')), `${name} is lit`);
    ok(await page.locator('#mainTabToggle > [data-nav="tickets"]').evaluate(n => n.classList.contains('active')), `${name}: Tickets stays lit`);
    await noSideways(`Tickets ${name}`);
    await shot(`tickets-${id}`);
    report.push(`Tickets/${name}: ok (button ${Math.round((await page.locator(`#${id}`).boundingBox()).height)}px tall)`);
  }
  for (const id of ['projects', 'memory', 'settings']) {
    await page.locator('#navMoreBtn').scrollIntoViewIfNeeded();
    await page.locator('#navMoreBtn').click();
    const item = page.locator(`#navMoreMenu [data-nav="${id}"]`);
    await item.waitFor({ state: 'visible' });
    const mb = await item.boundingBox();
    ok(mb.height >= 44, `More item ${id} is at least 44 px tall: ${mb.height}`);
    ok(mb.x >= 0 && mb.x + mb.width <= 390, `More item ${id} is inside the window: ${mb.x}+${mb.width}`);
    await item.click();
    await settle();
    const s = await sideways();
    report.push(`More/${id}: ${s.sw <= s.iw + 1 ? 'ok' : `SIDEWAYS ${s.sw}>${s.iw}`}`);
    await noSideways(`More item ${id}`);
  }
  // AGE483: the right panel is on every page. On a phone each page has its floating button, the sheet opens as a bottom
  // sheet no taller than 70vh, `\\` and Esc shut it, and the page still does not scroll sideways.
  for (const id of ['home', 'checks', 'lanes', 'tickets', 'tasks', 'projects', 'map', 'how-it-runs', 'metrics', 'memory', 'settings']) {
    await page.evaluate((nav) => document.querySelector(`[data-nav="${nav}"]`).click(), id);
    await settle();
    ok(await vis('[data-hm-key="insp-open-sheet"]'), `${id}: the open button is there`);
    ok(await until(sheetShown, false), `${id}: the sheet is shut on arrival`);
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('\\'); await anim();
    ok(await until(sheetShown), `${id}: \\ opens the sheet`);
    await anim();
    const sh = await page.locator('.hm-inspector').boundingBox();
    ok(sh.height <= 844 * 0.71 && sh.x === 0 && sh.width === 390, `${id}: the sheet is a bottom sheet: ${JSON.stringify(sh)}`);
    await shot(`sheet-${id}`);
    await page.keyboard.press('Escape'); await anim();
    ok(await until(sheetShown, false), `${id}: Esc shuts the sheet`);
    await noSideways(`${id} with the panel`);
    report.push(`panel/${id}: ok`);
  }
  ok(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  return report.join('\n');
}
