// PRO148: Home > Lanes is easy to manage. Sections fold (and stay folded across a reload), one Collapse all / Expand all
// button, a filter row (text, State chips, Lane, Model) narrows every section and is kept in the address, `/` focuses the
// box, a data refresh / a fold / a closed ticket window keep the scroll offset, and a phone width wraps the row with no
// sideways scroll. Stills (1280x720 light and dark, 390x844) go to STILLS below; copy them to the evidence folder.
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
      foryou: [...ids('foryou', 'li[data-review]', 'review'), ...ids('foryou', 'li[data-ask]', 'ask')].sort(),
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
  const allBtn = page.locator('[data-hm-key="hl-fold-all"]');
  const wait = (ms = 300) => page.waitForTimeout(ms);

  // ===== the page as it is: four sections with fold arrows, the filter row, a line in words =====
  await open();
  for (const id of ['foryou', 'ready', 'auto', 'lanes']) {
    ok(await sec(id).locator(':scope > .hr-fold-row > .hr-fold-btn').count() === 1, `${id}: one fold arrow on its heading`);
    ok(await foldOpen(id) === 'true', `${id}: starts open`);
  }
  ok(await allBtn.textContent() === 'Collapse all', 'the button starts as Collapse all');
  ok(/^Showing all \d+ tickets\.$/.test(await line()), `no filter: ${await line()}`);
  ok(await clear.count() === 0, 'no Clear filters while nothing is chosen');
  const full = await items();
  ok(full.foryou.includes('BAK90') && full.foryou.includes('BAK11#1'), `For you holds the reviews and questions: ${full.foryou}`);
  ok(full.ready.length > 20 && full.auto.join() === 'BAK71,BAK72,BAK73,BAK74,BAK75,BAK76', `Ready and Auto queue: ${full.ready.length} / ${full.auto}`);
  ok(full.lanes.join() === 'Backend,Counter,Frontend', `lanes: ${full.lanes}`);
  const countsAll = await navCounts();

  // ===== folds: arrow, state kept across a redraw and a reload, nav counts stay, Collapse all / Expand all =====
  await scrollCentre(100); // For you's arrow is still on screen; click it without letting Playwright scroll
  const before = await centreTop();
  await sec('foryou').locator('.hr-fold-btn').first().evaluate(n => n.click());
  await wait(300);
  ok(await foldOpen('foryou') === 'false', 'the For you arrow folds it');
  ok(await sec('foryou').locator('.hr-fold').first().evaluate(n => n.inert), 'a folded section is inert (no tab stops inside)');
  ok(Math.abs(await centreTop() - before) <= 1, `a fold toggle keeps the scroll offset (${before} -> ${await centreTop()})`);
  ok(JSON.stringify(await navCounts()) === JSON.stringify(countsAll), 'the nav counts stay while a section is folded');
  ok(await sec('foryou').locator('.hl-sec-count').textContent() === countsAll.foryou, 'the heading keeps its count');
  await refresh();
  ok(await foldOpen('foryou') === 'false', 'folded stays folded after a data refresh');
  ok(Math.abs(await centreTop() - before) <= 1, 'and the scroll offset');
  await page.reload();
  await page.locator('.hl-search').waitFor();
  await wait(900);
  ok(await foldOpen('foryou') === 'false' && await foldOpen('ready') === 'true', 'folded stays folded after a reload');
  await allBtn.click();
  await wait(300);
  for (const id of ['foryou', 'ready', 'auto', 'lanes']) ok(await foldOpen(id) === 'false', `Collapse all folds ${id}`);
  ok(await allBtn.textContent() === 'Expand all', 'the button now says Expand all');
  ok(JSON.stringify(await navCounts()) === JSON.stringify(countsAll), 'nav counts stay with everything folded');
  await page.screenshot({ path: `${STILLS}/lanes-folded.png` });
  await page.reload();
  await page.locator('.hl-search').waitFor();
  await wait(900);
  ok(await foldOpen('lanes') === 'false' && await allBtn.textContent() === 'Expand all', 'all folded survives a reload');
  await allBtn.click();
  await wait(300);
  for (const id of ['foryou', 'ready', 'auto', 'lanes']) ok(await foldOpen(id) === 'true', `Expand all opens ${id}`);
  ok(await allBtn.textContent() === 'Collapse all', 'back to Collapse all');
  // the keyboard reaches the arrow and Enter folds
  await sec('auto').locator('.hr-fold-btn').first().focus();
  await page.keyboard.press('Enter');
  await wait(300);
  ok(await foldOpen('auto') === 'false', 'Enter on the arrow folds the section');
  await page.keyboard.press('Enter');
  await wait(300);
  ok(await foldOpen('auto') === 'true', 'and Enter again opens it');

  // ===== filters: each narrows every section (ids), the line says it, the address keeps it =====
  await lane.selectOption('frontend');
  await waitLine(/^Showing \d+ of \d+ tickets: lane Frontend\.$/, 'lane');
  let got = await items();
  ok(got.ready.join() === 'BAK201,BAK202,BAK203,BAK71,BAK72,BAK73', `lane Frontend narrows Ready: ${got.ready}`);
  ok(got.auto.join() === 'BAK71,BAK72,BAK73' && got.lanes.join() === 'Frontend' && got.foryou.length === 0, `lane Frontend narrows Auto queue, Lanes and For you: ${JSON.stringify(got)}`);
  const navF = await navCounts();
  ok(navF.foryou === '0' && navF.ready === '3' && navF.auto === '3' && navF.lanes === '1', `nav counts are the filtered numbers: ${JSON.stringify(navF)}`);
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
  ok(got.foryou.join() === 'BAK80,BAK90' && got.auto.join() === 'BAK76' && got.lanes.join() === 'Backend,Frontend', `model opus: ${JSON.stringify(got)}`);
  await model.selectOption('');
  await waitLine(/^Showing all/, 'model off');

  await chip('ready').click();
  await waitLine(/^Showing \d+ of \d+ tickets: state Ready\.$/, 'state ready');
  ok(await chip('ready').getAttribute('aria-pressed') === 'true', 'the pressed chip says so');
  ok(urlHas('lstate=ready'), 'the address has lstate');
  got = await items();
  ok(got.ready.join() === 'BAK71,BAK72,BAK73,BAK74,BAK75,BAK76' && got.foryou.length === 0, `state Ready: ${JSON.stringify(got)}`);
  await chip('running').click();
  await waitLine(/state Ready or Running\.$/, 'two chips toggle together');
  await chip('running').click();
  await chip('ready').click();
  await waitLine(/^Showing all/, 'chips off');
  await chip('needs you').click();
  await waitLine(/state For you\.$/, 'state For you');
  got = await items();
  ok(got.foryou.length === full.foryou.length && got.auto.length === 0, `state For you keeps every For you card: ${JSON.stringify(got)}`);
  await page.reload();
  await box.waitFor();
  await wait(900);
  ok(await chip('needs you').getAttribute('aria-pressed') === 'true', 'the chip is restored after a reload');
  await clear.click();

  await box.fill('BAK90');
  await waitLine(/^Showing 1 of \d+ tickets: matching "BAK90"\.$/, 'text');
  got = await items();
  ok(got.foryou.join() === 'BAK90' && !got.ready.includes('BAK71'), `text BAK90: ${JSON.stringify(got)}`);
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
  await sec('foryou').locator('.hr-fold-btn').first().click();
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
  await sec('foryou').locator('.hr-fold-btn').first().click();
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
      stickyH: document.querySelector('.hl-nav-row').getBoundingClientRect().height, rowPos: getComputedStyle(document.querySelector('.hl-nav-row')).position,
      chips: [...document.querySelectorAll('.hl-states .ht-fchip')].map(c => Math.round(c.getBoundingClientRect().top)),
    };
  });
  ok(phone.pageW <= phone.innerW, `no sideways page scroll at 390px: ${phone.pageW} > ${phone.innerW}`);
  ok(phone.centreW <= phone.centreClient + 1, `no sideways scroll in the centre zone: ${phone.centreW} > ${phone.centreClient}`);
  ok(phone.filtersH > phone.searchH * 1.8, `the filter row wraps onto more lines (${phone.filtersH} vs one line ${phone.searchH})`);
  ok(phone.filtersRight <= phone.innerW, `the filter row stays inside the screen (${phone.filtersRight})`);
  ok(phone.rowPos === 'sticky' && phone.stickyH < 120, `only the short section row is sticky on a phone (${phone.rowPos}, ${phone.stickyH}px)`);
  ok(new Set(phone.chips).size > 1, 'the State chips wrap to a second line');
  await page.screenshot({ path: `${STILLS}/lanes-phone.png` });
  await page.setViewportSize({ width: 1280, height: 720 });

  ok(errors.length === 0, `no page errors: ${errors.join(' | ')}`);
  return 'lanes-manage e2e ok';
}
