// PRO148 + AGE474: Home > Lanes is the run order. In the sidebar look its sections (Ready, Auto queue, Lanes) are closed
// at first, open one by one or with Open all / Close all, and what was opened is remembered; a filter row (text, State
// chips, Lane, Model) narrows every section and is kept in the address, `/` focuses the box, a data refresh / a fold / a
// closed ticket window keep the scroll offset, and a phone width wraps the row with no sideways scroll. In the top bar look
// it is one Up next list (drag or Alt+Up / Alt+Down, the Auto switch) and a closed Lanes section. The "N things need you"
// line is the Checks page's own number. Stills (1280x720 light and dark, 390x844) go to STILLS below; copy them to the
// evidence folder.
//   D=/tmp/claude-501/pro148/home; node dashboard/e2e/lanes-manage-fixture.js $D
//   CH_HOME=$D PORT=3448 node serve.js &        (stop it by its exact pid when done)
//   playwright-cli open http://127.0.0.1:3448/dashboard/home/lanes
//   playwright-cli run-code --filename=dashboard/e2e/lanes-manage.e2e.js    (throws on failure)
async (page) => {
  const STILLS = '/tmp/claude-501/pro148/stills';
  const ok = (cond, msg) => { if (!cond) throw new Error(`lanes-manage e2e: ${msg}`); };
  const base = page.url().split('/dashboard')[0];
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`${base}/dashboard/home`);
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('theme', 'light'); });
  const open = async (query = '') => {
    await page.goto(`${base}/dashboard/home/lanes?hproject=bakery${query}`);
    await page.locator('.hl-search').waitFor();
    await page.locator('[data-hl-sec="lanes"] .hl-sec-title').waitFor();
    await page.waitForTimeout(900);
  };
  const sec = (id) => page.locator(`[data-hl-sec="${id}"]`);
  const foldOpen = (id) => sec(id).locator(':scope > .hr-fold').getAttribute('data-open');
  const line = () => page.locator('.hl-filter-line').evaluate(n => n.firstChild.textContent);
  const centreTop = () => page.evaluate(() => document.querySelector('.hm-centre').scrollTop);
  const scrollCentre = (y) => page.evaluate((top) => { document.querySelector('.hm-centre').scrollTop = top; }, y);
  const refresh = async () => {
    await page.evaluate(async () => { (await import('/dashboard/js/home-view.js')).refreshHomeView(); });
    await page.waitForTimeout(400);
  };
  // What each section shows, by ticket id.
  const items = () => page.evaluate(() => {
    const ids = (s, q, attr) => [...document.querySelectorAll(`[data-hl-sec="${s}"] ${q}`)].map(n => n.dataset[attr]).sort();
    return {
      ready: ids('ready', 'li[data-epic]', 'epic'),
      auto: ids('auto', 'li[data-epic]', 'epic'),
      lanes: [...document.querySelectorAll('[data-hl-sec="lanes"] .rp-name')].map(n => n.textContent).sort(),
    };
  });
  const navCounts = () => page.locator('.hl-nav-btn').evaluateAll(bs => Object.fromEntries(bs.map(b => [b.dataset.sec, b.querySelector('.hl-nav-count').textContent])));
  const waitLine = async (re, what) => {
    try { await page.waitForFunction((src) => new RegExp(src).test(document.querySelector('.hl-filter-line')?.firstChild?.textContent || ''), re.source, { timeout: 5000 }); } catch { /* reported below */ }
    ok(re.test(await line()), `${what}: the line says "${await line()}"`);
  };
  const urlHas = (q) => page.url().includes(q);
  const lane = page.locator('[data-hm-key="sel-hl-lane-sel"]');
  const model = page.locator('[data-hm-key="sel-hl-model-sel"]');
  const box = page.locator('.hl-search');
  const chip = (s) => page.locator(`[data-hm-key="hl-state-${s}"]`);
  const clear = page.locator('[data-hm-key="hl-filters-clear"]');
  const openAll = page.locator('.hl [data-ck-bulk="open-all"]');
  const closeAll = page.locator('.hl [data-ck-bulk="close-all"]');
  const SECS = ['ready', 'auto', 'lanes'];
  const folds = async () => (await Promise.all(SECS.map(foldOpen))).join();
  const arrow = (id) => sec(id).locator(':scope > .hr-fold-row > .hr-fold-btn');
  const saved = () => page.waitForFunction(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return !e.defaultPrevented; }, null, { timeout: 15000 });
  const reload = async () => { await saved(); await page.reload(); await page.locator('.hl-search').waitFor(); await page.waitForTimeout(900); };
  // AGE474: the needs line's number is the Checks page's heading.
  const needsMatchesChecks = async (look) => {
    const n = Number(/^(\d+) things? needs? you/.exec(await page.locator('.hl-needs').innerText())?.[1]);
    ok(n > 0, `${look}: the needs line has a number: ${await page.locator('.hl-needs').innerText()}`);
    await page.locator('[data-hm-key="hl-open-checks"]').click();
    await page.locator('#checksMain h2').waitFor();
    ok((await page.locator('#checksMain h2').innerText()) === `Checks (${n})`, `${look}: the line says ${n}, the heading ${await page.locator('#checksMain h2').innerText()}`);
    await page.evaluate(() => document.activeElement?.blur());
    await page.keyboard.press('Escape'); // back to Lanes, on the link
    await page.waitForFunction(() => document.activeElement?.dataset.hmKey === 'hl-open-checks', null, { timeout: 5000 });
  };
  const wait = (ms = 300) => page.waitForTimeout(ms);

  // ===== the page as it is: many tickets, every section closed, the filter row, a line in words =====
  await open();
  ok(Number(/^Showing all (\d+) tickets\.$/.exec(await line())?.[1]) > 50, `no filter, and many tickets: ${await line()}`);
  ok(await folds() === 'false,false,false', `with many tickets every section, Lanes too, opens closed: ${await folds()}`);
  for (const id of SECS) ok(await arrow(id).count() === 1, `${id}: one fold arrow on its heading`);
  ok(await sec('ready').locator('.hr-fold').first().evaluate(n => n.inert), 'a closed section is inert (no tab stops inside)');
  ok(await page.locator('.hl .rp-for-you, .hl .rp-tag-filter, .hl .ck-switch, [data-hl-sec="foryou"]').count() === 0, 'no For you section in Lanes');
  ok(await clear.count() === 0, 'no Clear filters while nothing is chosen');
  const countsAll = await navCounts();
  ok(Object.keys(countsAll).join() === 'ready,auto,lanes', `the nav names the three sections: ${JSON.stringify(countsAll)}`);
  await needsMatchesChecks('side');
  await open();

  // ===== folds: open and close one, state kept across a redraw and a reload, Open all / Close all, the keyboard =====
  await arrow('ready').click();
  await wait(400);
  ok(await folds() === 'true,false,false', `the Ready arrow opens only Ready: ${await folds()}`);
  await scrollCentre(100);
  const before = await centreTop();
  await arrow('ready').evaluate(n => n.click());
  await wait(400);
  ok(await folds() === 'false,false,false', 'and closes it');
  await arrow('ready').evaluate(n => n.click());
  await wait(400);
  await scrollCentre(100); // Ready's long list is open, so the page can hold this offset
  await arrow('auto').evaluate(n => n.click()); // clicked without letting Playwright scroll
  await wait(400);
  await arrow('auto').evaluate(n => n.click());
  await wait(400);
  ok(Math.abs(await centreTop() - before) <= 1, `a fold toggle keeps the scroll offset (${before} -> ${await centreTop()})`);
  ok(JSON.stringify(await navCounts()) === JSON.stringify(countsAll), 'the nav counts do not depend on what is open');
  ok(await sec('auto').locator('.hl-sec-count').textContent() === countsAll.auto, 'a closed heading keeps its count');
  await refresh();
  ok(await folds() === 'true,false,false', 'open stays open after a data refresh');
  ok(Math.abs(await centreTop() - before) <= 1, 'and the scroll offset');
  await reload();
  ok(await folds() === 'true,false,false', `what was opened is remembered over a reload: ${await folds()}`);
  await scrollCentre(0);
  await openAll.click();
  await wait(400);
  ok(await folds() === 'true,true,true', `Open all opens every section: ${await folds()}`);
  await reload();
  ok(await folds() === 'true,true,true', 'all open survives a reload');
  const full = await items();
  ok(full.ready.length > 20 && full.auto.join() === 'BAK71,BAK72,BAK73,BAK74,BAK75,BAK76', `Ready and Auto queue: ${full.ready.length} / ${full.auto}`);
  ok(full.lanes.join() === 'Backend,Counter,Design round,Frontend', `lanes: ${full.lanes}`);
  const queueOrder = () => sec('auto').locator('li[data-epic]').evaluateAll(ns => ns.map(n => n.dataset.epic).join());
  const sideQueue = await queueOrder();
  await scrollCentre(0);
  await closeAll.click();
  await wait(400);
  ok(await folds() === 'false,false,false', `Close all closes every section: ${await folds()}`);
  await page.screenshot({ path: `${STILLS}/lanes-folded.png` });
  await reload();
  ok(await folds() === 'false,false,false', 'all closed survives a reload');
  await arrow('auto').focus();
  await page.keyboard.press('Enter');
  await wait(400);
  ok(await folds() === 'false,true,false', 'Enter on the arrow opens the section');
  await page.keyboard.press('Enter');
  await wait(400);
  ok(await folds() === 'false,false,false', 'and Enter again closes it');
  await page.locator('[data-hm-key="hl-nav-lanes"]').click();
  await wait(700);
  ok(await folds() === 'false,false,true' && await page.evaluate(() => document.activeElement.dataset.hlSec === 'lanes'), 'a nav button opens its section and goes to it');
  await scrollCentre(0);
  await openAll.focus();
  await page.keyboard.press('Enter');
  await wait(400);
  ok(await folds() === 'true,true,true', 'Open all by keyboard');

  // ===== filters: each narrows every section (ids), the line says it, the address keeps it =====
  await lane.selectOption('frontend');
  await waitLine(/^Showing \d+ of \d+ tickets: lane Frontend\.$/, 'lane');
  let got = await items();
  ok(got.ready.join() === 'BAK201,BAK202,BAK203,BAK71,BAK72,BAK73', `lane Frontend narrows Ready: ${got.ready}`);
  ok(got.auto.join() === 'BAK71,BAK72,BAK73' && got.lanes.join() === 'Frontend', `lane Frontend narrows Auto queue and Lanes: ${JSON.stringify(got)}`);
  const navF = await navCounts();
  ok(navF.ready === '3' && navF.auto === '3' && navF.lanes === '1', `nav counts are the filtered numbers: ${JSON.stringify(navF)}`);
  ok(urlHas('llane=frontend'), `the address has llane: ${page.url()}`);
  ok(await clear.count() === 1, 'Clear filters appears');
  await page.reload();
  await box.waitFor();
  await wait(900);
  ok(await lane.inputValue() === 'frontend', 'the Lane menu is restored after a reload');
  ok(JSON.stringify((await items()).auto) === JSON.stringify(got.auto), 'and so is what it narrows');
  await model.selectOption('sonnet');
  await waitLine(/^Showing \d+ of \d+ tickets: lane Frontend, model sonnet\.$/, 'lane and model');
  got = await items();
  ok(got.ready.join() === 'BAK71,BAK72,BAK73' && got.lanes.join() === 'Frontend', `Frontend + sonnet: ${JSON.stringify(got)}`);
  ok(urlHas('lmodel=sonnet'), 'the address has lmodel');
  await model.selectOption('opus');
  await waitLine(/model opus\.$/, 'model opus');
  got = await items();
  ok(got.ready.join() === 'BAK201,BAK202,BAK203' && got.auto.length === 0, `Frontend + opus: ${JSON.stringify(got)}`);
  await clear.click();
  await waitLine(/^Showing all \d+ tickets\.$/, 'clear');
  ok(JSON.stringify(await items()) === JSON.stringify(full), 'Clear filters brings everything back');
  ok(!urlHas('llane') && !urlHas('lmodel') && await lane.inputValue() === '' && await model.inputValue() === '', 'and takes the parameters out of the address');

  await model.selectOption('opus');
  await waitLine(/model opus\.$/, 'model alone');
  got = await items();
  ok(got.auto.join() === 'BAK76' && got.lanes.join() === 'Backend,Frontend', `model opus: ${JSON.stringify(got)}`);
  await model.selectOption('');
  await waitLine(/^Showing all/, 'model off');

  await chip('ready').click();
  await waitLine(/^Showing \d+ of \d+ tickets: state Ready\.$/, 'state ready');
  ok(await chip('ready').getAttribute('aria-pressed') === 'true', 'the pressed chip says so');
  ok(urlHas('lstate=ready'), 'the address has lstate');
  got = await items();
  ok(got.ready.join() === 'BAK71,BAK72,BAK73,BAK74,BAK75,BAK76', `state Ready: ${JSON.stringify(got)}`);
  await chip('running').click();
  await waitLine(/state Ready or Running\.$/, 'two chips toggle together');
  await chip('running').click();
  await chip('ready').click();
  await waitLine(/^Showing all/, 'chips off');
  await chip('needs you').click();
  await waitLine(/state For you\.$/, 'state For you');
  got = await items();
  ok(got.auto.length === 0, `state For you leaves nothing in the Auto queue: ${JSON.stringify(got)}`);
  await page.reload();
  await box.waitFor();
  await wait(900);
  ok(await chip('needs you').getAttribute('aria-pressed') === 'true', 'the chip is restored after a reload');
  await clear.click();

  await box.fill('BAK90');
  await waitLine(/^Showing 1 of \d+ tickets: matching "BAK90"\.$/, 'text');
  got = await items();
  ok(!got.ready.includes('BAK71') && got.auto.length === 0, `text BAK90: ${JSON.stringify(got)}`);
  ok(urlHas('lq=BAK90'), 'the address has lq');
  await page.reload();
  await box.waitFor();
  ok(await box.inputValue() === 'BAK90', 'the text is restored after a reload');
  await box.fill('shelf 71');
  await waitLine(/matching "shelf 71"\.$/, 'text by title');
  ok((await items()).auto.join() === 'BAK71', `a title word finds the epic: ${JSON.stringify(await items())}`);
  await box.fill('');
  await waitLine(/^Showing all/, 'text off');

  // `/` focuses the box (from anywhere on the view); Esc clears the text first, then leaves
  await page.locator('.hl-nav-btn').first().focus();
  await page.keyboard.press('/');
  ok(await page.evaluate(() => document.activeElement.classList.contains('hl-search')), '/ focuses the filter box');
  ok(await page.locator('#cmdPalette, .hm-palette').count() === 0 || !(await page.locator('.hm-palette').isVisible().catch(() => false)), '/ does not open the command palette');
  await page.keyboard.type('zzz');
  await waitLine(/matching "zzz"/, 'typing');
  ok(await page.evaluate(() => document.activeElement.classList.contains('hl-search')), 'typing keeps the focus in the box after the redraw');
  ok(/No lane has work that matches/.test(await sec('lanes').textContent()), 'an empty Lanes says why');
  await page.keyboard.press('Escape');
  await waitLine(/^Showing all/, 'Esc clears');
  ok(await box.inputValue() === '' && await page.evaluate(() => document.activeElement.classList.contains('hl-search')), 'first Esc clears the text and stays');
  await page.keyboard.press('Escape');
  ok(await page.evaluate(() => !document.activeElement.classList.contains('hl-search')), 'second Esc leaves the box');

  // ===== keeps its place: refresh, fold, filter, closed ticket window =====
  await scrollCentre(500);
  const y0 = await centreTop();
  ok(y0 >= 300, `the page is long enough to scroll (${y0})`);
  await chip('waiting').focus();
  await refresh();
  ok(Math.abs(await centreTop() - y0) <= 1, `a data refresh keeps the scroll offset (${y0} -> ${await centreTop()})`);
  ok(await page.evaluate(() => document.activeElement.dataset.hmKey) === 'hl-state-waiting', 'and the focused chip');
  await page.reload();
  await wait(900);
  await scrollCentre(500);
  await page.evaluate(() => { // an id button on screen, clicked without letting Playwright scroll
    const top = document.querySelector('.hm-centre').getBoundingClientRect();
    const btn = [...document.querySelectorAll('[data-hl-sec="ready"] li[data-epic] [data-ticket]')].find(n => n.getBoundingClientRect().top > top.top + 150);
    btn.click();
  });
  await page.locator('#taskDetailOverlay.visible').waitFor();
  await page.keyboard.press('Escape');
  await wait(600);
  ok(Math.abs(await centreTop() - 500) <= 2, `closing a ticket window keeps the scroll offset (500 -> ${await centreTop()})`);
  await model.focus();
  await model.selectOption('sonnet');
  await waitLine(/model sonnet/, 'filter while scrolled');
  ok(await model.evaluate(n => document.activeElement === n), 'a filter change keeps the focus on its control');
  await model.selectOption('');
  await waitLine(/^Showing all/, 'reset');
  await scrollCentre(0);

  // ===== stills: 1280x720 light with one filter and a folded section, then dark =====
  await lane.selectOption('frontend');
  await waitLine(/lane Frontend/, 'still');
  await arrow('auto').click();
  await wait(400);
  await scrollCentre(0);
  await page.screenshot({ path: `${STILLS}/lanes-filters.png` });
  await page.evaluate(() => { localStorage.setItem('theme', 'dark'); });
  await page.reload();
  await box.waitFor();
  await wait(1200);
  await page.screenshot({ path: `${STILLS}/lanes-filters-dark.png` });
  await page.evaluate(() => { localStorage.setItem('theme', 'light'); });
  await clear.click();
  await arrow('auto').click();
  await wait(300);

  // ===== a phone: the row wraps, nothing scrolls sideways =====
  await page.setViewportSize({ width: 390, height: 844 });
  await open('&llane=frontend');
  const phone = await page.evaluate(() => {
    const r = (s) => document.querySelector(s).getBoundingClientRect();
    const centre = document.querySelector('.hm-centre');
    return {
      pageW: document.documentElement.scrollWidth, innerW: innerWidth, centreW: centre.scrollWidth, centreClient: centre.clientWidth,
      filtersH: r('.hl-filters').height, searchH: r('.hl-search').height, filtersRight: r('.hl-filters').right, navRight: r('.hl-nav').right,
      layout: document.querySelector('.hl').dataset.layout,
      chips: [...document.querySelectorAll('.hl-states .ht-fchip')].map(c => Math.round(c.getBoundingClientRect().top)),
    };
  });
  ok(phone.pageW <= phone.innerW, `no sideways page scroll at 390px: ${phone.pageW} > ${phone.innerW}`);
  ok(phone.centreW <= phone.centreClient + 1, `no sideways scroll in the centre zone: ${phone.centreW} > ${phone.centreClient}`);
  ok(phone.filtersH > phone.searchH * 1.8, `the filter row wraps onto more lines (${phone.filtersH} vs one line ${phone.searchH})`);
  ok(phone.filtersRight <= phone.innerW, `the filter row stays inside the screen (${phone.filtersRight})`);
  ok(phone.layout === 'top', `a phone always has the top bar look: ${phone.layout}`);
  ok(new Set(phone.chips).size > 1, 'the State chips wrap to a second line');
  await page.screenshot({ path: `${STILLS}/lanes-phone.png` });
  await page.setViewportSize({ width: 1280, height: 720 });

  // ===== the top bar look: Up next is the queue; Lanes starts closed =====
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('theme', 'light'); localStorage.setItem('dashboard.layout', 'top'); });
  await open();
  const queue = () => page.locator('.un-queue > li').evaluateAll(ns => ns.map(n => n.dataset.epic).join());
  ok(await foldOpen('lanes') === 'false', 'with many tickets Lanes opens closed in the top bar look too');
  ok(await sec('upnext').count() === 1 && await sec('upnext').locator('.hr-fold-btn, .hr-fold-row').count() === 0 && await sec('ready').count() === 0 && await sec('auto').count() === 0,
    'one Up next list that never folds, and no Ready or Auto queue section');
  ok(await page.locator('.hl-nav-row, .hl-nav-btn').count() === 0, 'no section nav row');
  const order = (await queue()).split(',');
  ok(order.join() === sideQueue, `Up next is the Auto queue's order: ${order} vs ${sideQueue}`);
  ok((await page.locator('.un-queue > li .un-place').allTextContents()).join() === order.map((_, i) => i + 1).join(), 'the rows are numbered');
  ok((await page.locator('.un-queue > li').evaluateAll(ns => ns.every(n => n.draggable && n.tabIndex === 0))), 'and can be dragged and focused');
  const notReady = page.locator('.un [data-hm-key$="not-ready"]');
  ok(/^\d+ not ready, Auto off/.test(await notReady.innerText()) && await notReady.getAttribute('aria-expanded') === 'false', `the rest sits behind a button: ${await notReady.innerText()}`);
  await notReady.click();
  ok(await notReady.getAttribute('aria-expanded') === 'true', 'which shows them');
  await notReady.click();
  await needsMatchesChecks('top');
  await open();

  const row = (id) => page.locator(`.un li[data-epic="${id}"]`);
  const focusedEpic = () => page.evaluate(() => document.activeElement?.dataset.epic || '');
  const waitQueue = (want) => page.waitForFunction((w) => [...document.querySelectorAll('.un-queue > li')].map(n => n.dataset.epic).join() === w, want, { timeout: 5000 });
  const [first, second] = order;
  const moved = [second, first, ...order.slice(2)].join();
  await row(first).focus();
  await page.keyboard.press('Alt+ArrowUp');
  ok(await queue() === order.join() && /is already first/.test(await page.locator('.un .rp-aq-live').innerText()), 'Alt+Up on the first row says it is first');
  await page.keyboard.press('Alt+ArrowDown');
  await waitQueue(moved);
  await wait(500);
  ok(await focusedEpic() === first, `the focus stays on the moved row: ${await focusedEpic()}`);
  await reload();
  ok(await queue() === moved, `the move is saved: ${await queue()}`);
  await row(first).focus();
  await page.keyboard.press('Alt+ArrowUp');
  await waitQueue(order.join());
  ok(await focusedEpic() === first, 'and moves back, focus with it');
  await page.keyboard.press('Enter');
  await page.locator('#taskDetailOverlay.visible').waitFor();
  await page.keyboard.press('Escape');
  await wait(600);
  await row(second).locator('[data-auto-toggle]').click();
  await waitQueue([first, ...order.slice(2)].join());
  ok(await page.locator(`.un ul[aria-label="Ready epics with Auto off"] li[data-epic="${second}"]`).count() === 1, `Auto off moves ${second} to the Ready, Auto off list`);
  await reload();
  ok(!(await queue()).includes(second), 'Auto off is saved');
  await row(second).locator('[data-auto-toggle]').click();
  await page.waitForFunction((id) => !!document.querySelector(`.un-queue > li[data-epic="${id}"]`), second, { timeout: 5000 });
  await arrow('lanes').click();
  await wait(400);
  await reload();
  ok(await foldOpen('lanes') === 'true', 'an opened Lanes is remembered in the top bar look');
  await page.screenshot({ path: `${STILLS}/lanes-top.png` });
  await saved();
  await page.evaluate(() => localStorage.removeItem('dashboard.layout'));

  ok(errors.length === 0, `no page errors: ${errors.join(' | ')}`);
  return 'lanes-manage e2e ok';
}
