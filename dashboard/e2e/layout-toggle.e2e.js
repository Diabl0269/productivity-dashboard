// AGE454: the two page layouts (sidebar default, top bar with a More menu) and their one-click toggle, against the
// real serve.js on a synthetic CH_HOME (layout-toggle-fixture.js: the Home links fixture plus 25 tickets in review).
// AGE473: in the top bar Tasks is part of Tickets (the All tickets / Board / List switch).
//   D=$(mktemp -d); node dashboard/e2e/layout-toggle-fixture.js $D
//   CH_HOME=$D PORT=3454 node serve.js &
//   playwright-cli open http://localhost:3454/dashboard/home
//   playwright-cli run-code --filename=dashboard/e2e/layout-toggle.e2e.js    (throws on failure)
// Body is a single async function of `page` (playwright-cli run-code contract).
async (page) => {
  let last = '';
  const ok = (cond, msg) => { last = msg; if (!cond) throw new Error(`layout-toggle e2e: ${msg}`); };
  try {
  const base = page.url().split('/dashboard')[0];
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const shots = '/tmp/claude-501/shots';
  await page.setViewportSize({ width: 1280, height: 800 });

  // domcontentloaded: the page's long-lived requests can hold 'load' open for the full timeout
  // Opening Tasks marks the page unsaved for a moment (on main too); leaving then raises the leave-page prompt, which stops run-code.
  const saved = () => page.waitForFunction(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return !e.defaultPrevented; }, null, { timeout: 15000 });
  const go = async (url) => { await saved(); return page.goto(url, { waitUntil: 'domcontentloaded' }); };
  const layout = () => page.evaluate(() => document.documentElement.dataset.layout);
  const stored = () => page.evaluate(() => localStorage.getItem('dashboard.layout'));
  const vis = (sel) => page.locator(sel).first().isVisible();
  const homeView = () => page.evaluate(() => document.querySelector('.hm-view:not(.hm-leave)')?.dataset.view);
  const panel = (id) => page.waitForFunction((p) => document.getElementById(p)?.classList.contains('active'), id, { timeout: 15000 });
  const activeNav = () => page.$$eval('[data-nav].active', ns => ns.map(n => n.dataset.nav));
  const boot = async (path, lay, extra) => {
    await go(`${base}/dashboard/home`);
    await page.evaluate(([l]) => { try { if (l) localStorage.setItem('dashboard.layout', l); else localStorage.removeItem('dashboard.layout'); } catch { /* ignore */ } }, [lay]);
    await go(`${base}/dashboard/${path}`);
    if (extra) await extra();
  };
  const homeReady = () => page.waitForFunction(() => !!document.querySelector('.hm-view:not(.hm-leave)'), null, { timeout: 20000 });
  const settle = () => page.waitForTimeout(500);

  // What each entry opens: [id, tab panel, Home view (or null)]
  const ENTRIES = [
    ['home', 'homePanel', 'overview'], ['checks', 'checksPanel', null], ['lanes', 'homePanel', 'lanes'],
    ['tickets', 'homePanel', 'tickets'], ['tasks', 'tasksPanel', null], ['projects', 'projectsPanel', null], ['map', 'homePanel', 'map'],
    ['how-it-runs', 'homePanel', 'how-it-runs'], ['metrics', 'metricsPanel', null],
    ['memory', 'memoryPanel', null], ['settings', 'settingsPanel', null],
  ];
  const expectAt = async ([id, panelId, view], how) => {
    last = `${how}: waiting for ${id}`;
    await panel(panelId);
    if (view) await page.waitForFunction((v) => document.querySelector('.hm-view:not(.hm-leave)')?.dataset.view === v, view, { timeout: 15000 });
    ok((await activeNav()).join() === id, `${how}: only "${id}" is active, got ${await activeNav()}`);
    ok((await page.locator(`[data-nav="${id}"]`).first().getAttribute('aria-current')) === 'page', `${how}: ${id} has aria-current`);
    const others = await page.$$eval('[data-nav]:not(.active)', ns => ns.filter(n => n.getAttribute('aria-current')).length);
    ok(others === 0, `${how}: no other entry has aria-current`);
  };

  // ===== default: the sidebar =====
  await boot('home', null);
  await homeReady();
  ok((await layout()) === 'side', `the sidebar is the default: ${await layout()}`);
  ok(await vis('#sideNav'), 'the sidebar shows');
  ok(!(await vis('#mainTabToggle')), 'the top bar tabs are hidden in the sidebar layout');
  ok(!(await vis('.hm-views')), "Home's second row of view tabs is hidden");
  const sideW = (await page.locator('#sideNav').boundingBox()).width;
  ok(sideW >= 160 && sideW <= 180, `the sidebar is about 170px wide: ${sideW}`);
  ok((await page.locator('#sideNav').getAttribute('role')) === 'navigation' && !!(await page.locator('#sideNav').getAttribute('aria-label')), 'the sidebar is a labelled navigation');
  ok((await page.locator('#sideNav .sn-head').allTextContents()).join() === 'Now,Work,System', 'sidebar group headings');
  ok((await page.$$eval('#sideNav [data-nav]', ns => ns.map(n => n.dataset.nav))).join() === ENTRIES.map(e => e[0]).join(), 'sidebar entries and their order');
  const toggle = page.locator('#layoutToggle');
  ok((await toggle.getAttribute('aria-label')) === 'Layout: sidebar (click for top bar)', 'toggle label (sidebar)');
  ok((await toggle.getAttribute('aria-pressed')) === 'true', 'toggle is pressed in the sidebar layout');
  ok((await page.evaluate(() => fetch('/dashboard/index.html').then(r => r.text()).then(t => t.indexOf('dashboard.layout') > 0 && t.indexOf('dashboard.layout') < t.indexOf('rel="stylesheet"')))), 'the layout is applied by the head script before any stylesheet (no flash)');
  await page.screenshot({ path: `${shots}/toggle-home-side.png` });

  // every sidebar entry navigates and shows active; Home returns to the Overview
  for (const e of ENTRIES) {
    await page.locator(`#sideNav [data-nav="${e[0]}"]`).click();
    await expectAt(e, 'sidebar click');
  }
  await page.locator('#sideNav [data-nav="lanes"]').click();
  await expectAt(['lanes', 'homePanel', 'lanes'], 'sidebar');
  await page.locator('#sideNav [data-nav="home"]').click();
  await expectAt(['home', 'homePanel', 'overview'], 'sidebar Home goes back to Overview');
  ok(!page.url().includes('lanes'), `the address follows the view: ${page.url()}`);
  // other ways to change page keep the sidebar in step. AGE488: Ctrl+number follows the drawn order; a bare number does nothing.
  await page.keyboard.press('Control+5');
  await expectAt(['tasks', 'tasksPanel', null], 'Ctrl+5 (Tasks is fifth in the sidebar)');
  await page.keyboard.press('Control+1');
  await panel('homePanel');
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('3');
  await expectAt(['home', 'homePanel', 'overview'], 'a bare 3 changes nothing');
  await page.keyboard.press('Control+3');
  await expectAt(['lanes', 'homePanel', 'lanes'], 'Ctrl+3 (Lanes)');
  await page.keyboard.press('Control+7');
  await expectAt(['map', 'homePanel', 'map'], 'Ctrl+7 (Map)');
  await page.keyboard.press('Control+2');
  await expectAt(['checks', 'checksPanel', null], 'Ctrl+2 (Checks)');
  // every numbered sidebar button wears its number, in the order drawn
  const badges = await page.$$eval('#sideNav button', bs => bs.map(b => [b.dataset.nav, b.querySelector(':scope > .tab-shortcut')?.textContent.replace(/\D/g, '') || '']));
  ok(JSON.stringify(badges.slice(0, 9).map(b => b[1])) === JSON.stringify(['1', '2', '3', '4', '5', '6', '7', '8', '9']), `sidebar badges 1-9 top to bottom: ${JSON.stringify(badges)}`);
  ok(badges.slice(9).every(b => b[1] === ''), 'entries past the ninth have no badge');
  await go(`${base}/dashboard/home/map`);
  await homeReady();
  await expectAt(['map', 'homePanel', 'map'], 'an old Home address');
  await go(`${base}/dashboard/checks`);
  await expectAt(['checks', 'checksPanel', null], 'an old Checks address');
  // arrows move through the sidebar
  await page.locator('#sideNav [data-nav="checks"]').focus();
  await page.keyboard.press('ArrowDown');
  ok(await page.evaluate(() => document.activeElement?.dataset.nav === 'lanes'), 'ArrowDown moves to the next entry');
  await page.keyboard.press('ArrowUp');
  ok(await page.evaluate(() => document.activeElement?.dataset.nav === 'checks'), 'ArrowUp moves back');

  // ===== Checks with 25+ tickets, sidebar: one ticket's checks =====
  await go(`${base}/dashboard/checks`);
  await page.locator('#checksMain .ck-card').first().waitFor({ timeout: 10000 });
  ok((await page.locator('#checksMain .ck-card').count()) >= 25, 'a card per ticket');
  ok((await page.locator('#checksMain li[data-ck-id]').count()) === 1, 'only the selected ticket shows its checks');
  // AGE489: the first item can be a decision, which has no check grid: select a ticket's card.
  await page.locator('#checksMain .ck-card:has(.rp-chip-review)').first().click();
  ok((await page.locator('#checksMain .rp-checks').count()) === 1, 'one check grid');
  await page.screenshot({ path: `${shots}/toggle-checks-side.png` });

  // ===== the toggle =====
  await toggle.click();
  await settle();
  ok((await layout()) === 'top' && (await stored()) === 'top', 'the toggle switches to the top bar and saves it');
  ok(!(await vis('#sideNav')) && (await vis('#mainTabToggle')), 'top bar shows, sidebar hides');
  ok((await toggle.getAttribute('aria-label')) === 'Layout: top bar (click for sidebar)' && (await toggle.getAttribute('aria-pressed')) === 'false', 'toggle label and pressed state follow');
  ok((await page.locator('#checksMain .ck-card').count()) === 0 && (await page.locator('#checksMain li[data-ck-id]').count()) >= 25, 'Checks redrew in place as rows');
  ok((await page.locator('#checksMain .rp-checks').count()) === 0, '25+ tickets open with every row closed');
  await page.screenshot({ path: `${shots}/toggle-checks-top.png` });
  await page.locator('[data-ck-bulk="open-all"]').click();
  ok((await page.locator('#checksMain .rp-checks').count()) >= 25, 'Open all opens them');
  await page.locator('[data-ck-bulk="close-all"]').click();
  await page.waitForFunction(() => !document.querySelector('#checksMain .rp-checks'), null, { timeout: 3000 }); // Close all closes them
  await saved(); await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('#checksMain li[data-ck-id]').first().waitFor({ timeout: 10000 });
  ok((await layout()) === 'top', 'the choice survives a reload');
  ok(!(await vis('#sideNav')), 'and the sidebar stays hidden');

  // ===== top bar: entries, More menu =====
  ok((await page.$$eval('#mainTabToggle > [data-nav]:not([hidden])', ns => ns.map(n => n.dataset.nav))).join() === 'home,checks,lanes,tickets,map,how-it-runs,metrics', 'top bar entries');
  ok(!(await vis('#mainTabToggle > [data-nav="tasks"]')), 'Tasks has no tab of its own in the top bar (AGE473)');
  ok(!(await vis('.hm-views')), "Home's second row is hidden in the top bar layout too");
  for (const e of ENTRIES.filter(x => ['home', 'checks', 'lanes', 'tickets', 'map', 'how-it-runs', 'metrics'].includes(x[0]))) {
    await page.locator(`#mainTabToggle > [data-nav="${e[0]}"]`).click();
    await expectAt(e, 'top bar click');
  }
  // AGE488: the same keys in the top bar: 1-7 are the bar left to right, 8 opens More, a bare number does nothing.
  await page.locator('#mainTabToggle > [data-nav="home"]').click();
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('3');
  await expectAt(['home', 'homePanel', 'overview'], 'top bar: a bare 3 changes nothing');
  await page.keyboard.press('Control+3');
  await expectAt(['lanes', 'homePanel', 'lanes'], 'top bar Ctrl+3');
  await page.keyboard.press('Control+7');
  await expectAt(['metrics', 'metricsPanel', null], 'top bar Ctrl+7 (Metrics)');
  await page.keyboard.press('Control+2');
  await expectAt(['checks', 'checksPanel', null], 'top bar Ctrl+2');
  const topBadges = await page.$$eval('#mainTabToggle > button:not([hidden]), #mainTabToggle > .nav-more > button', bs => bs.map(b => b.querySelector(':scope > .tab-shortcut')?.textContent.replace(/\D/g, '') || ''));
  ok(JSON.stringify(topBadges) === JSON.stringify(['1', '2', '3', '4', '5', '6', '7', '8']), `top bar badges 1-7 and More 8: ${JSON.stringify(topBadges)}`);
  await page.keyboard.press('Control+8');
  await page.waitForFunction(() => document.getElementById('navMoreBtn')?.getAttribute('aria-expanded') === 'true', null, { timeout: 15000 });
  ok(await page.evaluate(() => document.activeElement?.dataset.nav === 'projects'), 'Ctrl+8 opens More with focus on its first item');
  await page.keyboard.press('Escape');
  await go(`${base}/dashboard/home`);
  await homeReady();
  await page.screenshot({ path: `${shots}/toggle-home-top.png` });
  const more = page.locator('#navMoreBtn');
  const menu = page.locator('#navMoreMenu');
  ok((await more.getAttribute('aria-haspopup')) === 'menu' && (await more.getAttribute('aria-expanded')) === 'false', 'More has aria-haspopup and is collapsed');
  ok(!(await menu.isVisible()), 'the menu is closed');
  await more.focus();
  await page.keyboard.press('ArrowDown');
  await menu.waitFor({ state: 'visible' });
  ok((await more.getAttribute('aria-expanded')) === 'true', 'ArrowDown opens the menu');
  ok((await menu.locator('button').allTextContents()).map(t => t.replace(/[^A-Za-z ]/g, '').trim()).join() === 'Projects,Memory,Settings', 'the menu lists Projects, Memory, Settings, not Tasks (AGE473)');
  ok(await page.evaluate(() => document.activeElement?.dataset.nav === 'projects'), 'focus is on the first item');
  await page.keyboard.press('ArrowDown');
  ok(await page.evaluate(() => document.activeElement?.dataset.nav === 'memory'), 'ArrowDown moves down the menu');
  await page.keyboard.press('End');
  ok(await page.evaluate(() => document.activeElement?.dataset.nav === 'settings'), 'End goes to the last item');
  await page.keyboard.press('Home');
  ok(await page.evaluate(() => document.activeElement?.dataset.nav === 'projects'), 'Home goes to the first item');
  await page.screenshot({ path: `${shots}/toggle-more-menu.png` });
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.getElementById('navMoreBtn')?.getAttribute('aria-expanded') === 'false', null, { timeout: 15000 });
  ok(await page.evaluate(() => document.activeElement?.id === 'navMoreBtn'), 'Esc closes the menu and returns to More');
  await more.click();
  await menu.waitFor({ state: 'visible' });
  await page.locator('header h1').click();
  await page.waitForFunction(() => document.getElementById('navMoreBtn')?.getAttribute('aria-expanded') === 'false', null, { timeout: 15000 });
  ok(true, 'an outside click closes the menu');
  await more.focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expectAt(['settings', 'settingsPanel', null], 'More menu by keyboard');
  ok((await more.getAttribute('aria-expanded')) === 'false', 'choosing an item closes the menu');
  ok(await more.evaluate(n => n.classList.contains('active')), 'More shows active when a page inside it is open');
  for (const e of ENTRIES.filter(x => ['projects', 'memory'].includes(x[0]))) {
    await more.click();
    await menu.waitFor({ state: 'visible' });
    await page.locator(`#navMoreMenu [data-nav="${e[0]}"]`).click();
    await expectAt(e, 'More menu click');
  }

  // ===== AGE473: Tickets holds Tasks in the top bar: All tickets / Board / List, with Tickets lit on both pages =====
  const tickets = page.locator('#mainTabToggle > [data-nav="tickets"]');
  const switchState = () => page.evaluate(() => ['allTicketsBtn', 'boardViewBtn', 'listViewBtn'].filter(id => document.getElementById(id).classList.contains('active')).join());
  const switchVisible = async () => (await vis('#allTicketsBtn')) && (await vis('#boardViewBtn')) && (await vis('#listViewBtn'));
  await tickets.click();
  await panel('homePanel');
  await settle();
  ok(await switchVisible() && (await switchState()) === 'allTicketsBtn', `All tickets is the one lit: ${await switchState()}`);
  for (const [id, shown, hidden] of [['listViewBtn', '#listView', '#board'], ['boardViewBtn', '#board', '#listView']]) {
    await page.locator(`#${id}`).click();
    await panel('tasksPanel');
    await settle();
    const display = (q) => page.evaluate((sel) => document.querySelector(sel).style.display, q);
    ok((await display(shown)) !== 'none' && (await display(hidden)) === 'none', `${id} shows ${shown}, not ${hidden}`);
    ok(await switchVisible() && (await switchState()) === id, `${id} is the one lit: ${await switchState()}`);
    ok((await activeNav()).join() === 'tickets' && (await tickets.getAttribute('aria-current')) === 'page', `${id}: Tickets stays lit: ${await activeNav()}`);
  }
  await page.locator('#allTicketsBtn').click();
  await panel('homePanel');
  await page.waitForFunction(() => document.querySelector('.hm-view:not(.hm-leave)')?.dataset.view === 'tickets', null, { timeout: 15000 });
  await settle();
  ok((await switchState()) === 'allTicketsBtn' && (await activeNav()).join() === 'tickets', `back on All tickets: ${await switchState()}`);
  await page.locator('#mainTabToggle > [data-nav="checks"]').click();
  await panel('checksPanel');
  ok(!(await switchVisible()), 'the switch shows only on the two ticket pages');
  // The sidebar keeps both entries, and no All tickets button.
  await toggle.click();
  await settle();
  await page.locator('#sideNav [data-nav="tasks"]').click();
  await expectAt(['tasks', 'tasksPanel', null], 'sidebar Tasks');
  ok((await vis('#sideNav [data-nav="tickets"]')) && !(await vis('#allTicketsBtn')) && (await vis('#boardViewBtn')), 'sidebar: Tickets and Tasks entries, Board / List only');
  await toggle.click();
  await settle();

  // ===== Tab reaches the toggle; Shift+L toggles unless typing =====
  await go(`${base}/dashboard/home`);
  await homeReady();
  await page.evaluate(() => document.activeElement?.blur());
  let reached = false;
  for (let i = 0; i < 14 && !reached; i++) {
    await page.keyboard.press('Tab');
    reached = await page.evaluate(() => document.activeElement?.id === 'layoutToggle');
  }
  ok(reached, 'Tab reaches the layout toggle');
  await page.evaluate(() => document.activeElement?.blur());
  await page.keyboard.press('Shift+L');
  await settle();
  ok((await layout()) === 'side' && (await stored()) === 'side', 'Shift+L switches back to the sidebar');
  await page.keyboard.press('Shift+L');
  await settle();
  ok((await layout()) === 'top', 'Shift+L toggles again');
  await page.keyboard.press('Shift+L');
  await settle();
  await page.locator('#hmProject').focus();
  await page.keyboard.press('Shift+L');
  await settle();
  ok((await layout()) === 'side', 'Shift+L does nothing while a field has focus');
  // ===== narrow window: the sidebar gives way to the top bar =====
  await page.setViewportSize({ width: 390, height: 844 });
  await settle();
  ok(!(await vis('#sideNav')) && (await vis('#mainTabToggle')) && !(await vis('#layoutToggle')), 'at 390px the top bar shows, no sidebar, no toggle');
  ok((await page.$$eval('#mainTabToggle > [data-nav]:not([hidden])', ns => ns.length)) === 7, 'the top bar entries are there at 390px');
  await page.setViewportSize({ width: 1280, height: 800 });
  await settle();
  ok((await vis('#sideNav')) && !(await vis('#mainTabToggle')), 'back at 1280px the sidebar returns');

  ok(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  } catch (e) {
    const snap = await page.evaluate(() => `layout=${document.documentElement.dataset.layout} active=${[...document.querySelectorAll('[data-nav].active')].map(n => n.dataset.nav)} panels=${[...document.querySelectorAll('.tab-panel.active')].map(p => p.id)} views=${[...document.querySelectorAll('.hm-view')].map(v => v.dataset.view + (v.classList.contains('hm-leave') ? '(leave)' : ''))} url=${location.pathname}`).catch(() => '?');
    throw new Error(`${e.message} [last passed: ${last}] [page: ${snap}]`);
  }
}
