// The Checks tab (PRO143), against the real serve.js on a synthetic CH_HOME. AGE454: it runs in both page layouts
// (localStorage dashboard.layout): 'side' = master-detail, 'top' = closed accordion rows with Open all / Close all.
//   D=$(mktemp -d); node dashboard/e2e/checks-page-fixture.js $D
//   CH_HOME=$D PORT=3142 node serve.js &
//   playwright-cli open http://localhost:3142/dashboard/checks
//   playwright-cli run-code --filename=dashboard/e2e/checks-page.e2e.js    (throws on failure)
// AGE472: every row says what kind of check it is (Look / Listen / Try in app / In person / Waiting) and a rough time, and the
// page has Group / Sort / type / Tag controls. The default is now Group: Effort, Sort: Shortest first, so card and row order
// below is kind group by kind group (the fixture header lists it); the heading counts every ticket before the type filter.
// AGE489: the page also lists what is answered in place: CREAD1 (Reading), CASK1 and CASK2 (Question), CPICK1 (Pick), in a first
// Decisions group. Their rows are keyed ask:<id>#1, interp:<id>#I1, pick:<id>, so the id lists below hold those keys. Answering
// is checked in both layouts: the bottom message's Undo, Cmd+Z, then a second answer that commits (CASK2 in the sidebar layout, CASK1
// in the top bar one, so each layout starts from its own list).
// PRO227: under Decisions the checks sit in two areas, Fully done (COPEN1, CDONE1) above In progress, each with its own
// kind groups, and a filter (All epics / Fully done / In progress) keeps one area.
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
    await page.evaluate((l) => { try { localStorage.setItem('dashboard.layout', l); localStorage.removeItem('checks.hideFinished'); for (const k of ['group', 'sort', 'kind', 'tag', 'area', 'effort', 'waited']) localStorage.removeItem(`checks.${k}`); } catch { /* ignore */ } }, layout);
    await saved(); await page.reload();
    await page.locator('#checksMain .ck-switch').waitFor();
  };
  const li = (id) => page.locator(`#checksMain li[data-ck-id="${id}"]`);
  const card = (id) => page.locator(`#checksMain .ck-card[data-ck-card="${id}"]`);
  const ids = () => page.$$eval('#checksMain li[data-ck-id]', ns => ns.map(n => n.dataset.ckId));
  const toggle = (id) => li(id).locator(':scope > .ck-row-head > .ck-row-toggle');
  const allClosed = () => page.waitForFunction(() => !document.querySelector('#checksMain .ck-row.ck-open, #checksMain .ck-row-card'), null, { timeout: 3000 });
  const cardIds = () => page.$$eval('#checksMain .ck-card', ns => ns.map(n => n.dataset.ckCard));
  const sw = page.locator('#checksMain .ck-switch');
  const active = (sel) => page.evaluate((q) => !!document.activeElement?.closest(q), sel);
  const firstStop = () => page.evaluate(() => {
    const first = document.querySelector('#checksPanel button, #checksPanel input, #checksPanel a[href], #checksPanel [tabindex="0"]');
    return first?.classList.contains('ck-switch');
  });
  const focusName = () => page.evaluate(() => { const d = document.activeElement?.dataset || {}; return d.ckControl || (d.ckArea && `area:${d.ckArea}`) || (d.ckKind && `kind:${d.ckKind}`) || d.ckBulk || (document.activeElement?.closest('.ck-card') ? 'card' : document.activeElement?.closest('li') ? 'row' : '?'); });
  const tabs = async (n) => { const seen = []; for (let i = 0; i < n; i++) { await page.keyboard.press('Tab'); seen.push(await focusName()); } return seen.join(); };
  // Answer an ask card in place: option B -> pending Undo bar, Cmd+Z brings the card back, B again -> the hold commits and it leaves.
  const answerInPlace = async (layout, key, text) => {
    const handle = key.replace(/^ask:/, '');
    const askCard = () => page.locator(`#checksMain [data-ask="${handle}"]`);
    if (layout === 'side') await card(key).click(); else await toggle(key).click(); // AGE584: a question row starts closed too
    await askCard().waitFor();
    await askCard().locator('.rp-ask-option[data-option="B"]').click();
    const message = page.locator('#answerToasts .answer-toast:not(.answer-toast-leaving)');
    await message.waitFor({ timeout: 3000 });
    ok((await message.innerText()).includes(text), `${layout}: the bottom message says what was saved: ${await message.innerText()}`);
    ok((await message.locator('button', { hasText: 'Undo' }).count()) === 1, `${layout}: the message has Undo`);
    await page.waitForFunction((h) => !document.querySelector(`#checksMain [data-ask="${h}"]`), handle, { timeout: 3000 });
    ok((await page.evaluate(() => document.activeElement !== document.body)), `${layout}: focus did not fall to the page body`);
    await page.locator('#checksMain').click({ position: { x: 2, y: 2 } }); // focus off any field
    await page.keyboard.press('ControlOrMeta+z');
    await askCard().locator('.rp-ask-option[data-option="B"]').waitFor({ timeout: 3000 });
    ok((await message.count()) === 0, `${layout}: Cmd+Z brings the card back`);
    await askCard().locator('.rp-ask-option[data-option="B"]').click();
    await page.waitForFunction((h) => !document.querySelector(`#checksMain [data-ask="${h}"]`), handle, { timeout: 15000 }); // the card leaves at once
    // The commit is saved a moment after the card leaves; leaving earlier would raise the unsaved-changes prompt.
    await page.waitForFunction(async (id) => {
      const t = (await (await fetch('/tasks.json', { cache: 'no-store' })).json()).sections.flatMap(x => x.tasks).find(x => x.id === id);
      return !!t && !(t.asks || []).some(a => a.state === 'open');
    }, handle.split('#')[0], { timeout: 20000 }); // the 10 s hold, then the commit
    decisions = decisions.filter(k => k !== key);
  };
  const TYPE_TABS = 'kind:all,kind:question,kind:reading,kind:pick,kind:look,kind:listen,kind:try,kind:person,kind:waiting';
  const TYPE_N = 9;
  const AREA_TABS = 'area:all,area:done,area:partial';
  const READ = 'interp:CREAD1#I1', ASK1 = 'ask:CASK1#1', ASK2 = 'ask:CASK2#1', PICK = 'pick:CPICK1';
  const CHECK_HEADS = ['Fully done (1)', 'Up to 2 min (1)', 'In progress (6)', 'Up to 2 min (1)', '3 to 5 min (3)', '6 to 15 min (1)', 'Waiting, nothing to do yet (1)'];
  const CHECK_ORDER = 'COPEN1,CKID1,CAUDIO1,EPART1,CTICKB1,CHARD1,CHELD1';
  // What the page lists right now: the answers given in a layout shrink these for the next one.
  let decisions = [READ, ASK1, ASK2, PICK];
  const HEAD_DEC = () => `Decisions: answer in place (${decisions.length})`;
  const orderNow = () => [...decisions, CHECK_ORDER].join();
  const headsNow = () => [HEAD_DEC(), ...CHECK_HEADS];
  const total = () => decisions.length + 7;
  const KINDS = { [READ]: ['Reading', '~1 min'], [ASK1]: ['Question', '~1 min'], [ASK2]: ['Question', '~1 min'], [PICK]: ['Pick', '~3 min'], 'COPEN1': ['Look', '~1 min'], 'CKID1': ['Look', '~1 min'], 'CAUDIO1': ['Listen', '~3 min'], 'EPART1': ['Try in app', '~5 min'], 'CTICKB1': ['Try in app', '~5 min'], 'CHARD1': ['In person', '~10 min'], 'CHELD1': ['Waiting', '–'] };
  const kindChecks = async (layout) => {
    const top = layout === 'top';
    const order = top ? ids : cardIds;
    const rowSel = top ? '#checksMain li[data-ck-id]' : '#checksMain .ck-card';
    ok((await order()).join() === orderNow(), `${layout}: default order is Decisions first, then effort groups, shortest first: ${await order()}`);
    const heads = await page.$$eval(top ? '#checksMain .ck-area-head, #checksMain .ck-group-head' : '#checksMain li.ck-card-area, #checksMain li.ck-card-group', ns => ns.map(n => n.innerText.trim()));
    ok(heads.join('|') === headsNow().join('|'), `${layout}: Decisions first, then each area with its effort groups: ${heads}`);
    if (!top) ok((await page.$$eval('#checksMain li.ck-card-area, #checksMain li.ck-card-group', ns => ns.every(n => n.getAttribute('role') === 'presentation' && n.tabIndex < 0))), 'side: group heads are presentation, not focusable');
    for (const [id, [kind, mins]] of Object.entries(KINDS)) {
      if (id.includes(':') && !decisions.includes(id)) continue;
      const row = top ? li(id) : card(id);
      ok((await row.locator('.ck-kind').innerText()) === kind, `${layout}: ${id} kind chip ${kind}`);
      ok((await row.locator('.ck-effort').innerText()) === mins, `${layout}: ${id} effort chip ${mins}`);
      ok((await row.locator('.ck-epic-open').count()) === (id === 'CKID1' ? 1 : 0), `${layout}: ${id} epic chip only on the epic's child`);
    }
    ok((await (top ? li('CKID1') : card('CKID1')).locator('.ck-epic-open').innerText()) === 'epic still open', 'the epic chip text');
    ok((await (top ? li(READ) : card(READ)).locator('.ck-kind').getAttribute('title')) === 'A decision: answer it here', 'a decision chip says so');
    // AGE489: the decisions carry areas now (the two questions are Design; the Co-task pick is an Account step), so the Tag select shows.
    const tagOptions = await page.$$eval('#checksMain .ck-controls [data-ck-control="tag"] option', ns => ns.map(n => n.textContent));
    ok(tagOptions[0] === 'All' && tagOptions.some(t => /^Design \(\d+\)$/.test(t)), `${layout}: the Tag select lists the decisions' areas: ${tagOptions}`);
    // Type filter: Listen leaves only the listen ticket, survives a reload; All brings everything back.
    await page.locator('[data-ck-kind="listen"]').click();
    await page.waitForFunction(([sel, n]) => document.querySelectorAll(sel).length === n, [rowSel, 1]);
    ok((await order()).join() === 'CAUDIO1', `${layout}: only the listen ticket stays: ${await order()}`);
    ok((await page.locator('[data-ck-kind="listen"]').getAttribute('aria-pressed')) === 'true', 'the Listen chip is pressed');
    ok((await page.locator('#checksMain h2').innerText()) === `Checks (${total()})`, 'the heading still counts every item');
    ok(await page.evaluate(() => document.activeElement?.dataset.ckKind === 'listen'), 'focus stays on the chip after filtering');
    await saved(); await page.reload();
    await page.locator('#checksMain .ck-controls').waitFor();
    await page.waitForFunction(([sel, n]) => document.querySelectorAll(sel).length === n, [rowSel, 1]);
    ok((await order()).join() === 'CAUDIO1', `${layout}: the type choice survives a reload`);
    await page.locator('[data-ck-kind="all"]').click();
    await page.waitForFunction((sel) => document.querySelectorAll(sel).length > 1, rowSel);
    ok((await order()).join() === orderNow(), `${layout}: All brings everything back`);
    // A stored type no ticket carries counts as All.
    await page.evaluate(() => localStorage.setItem('checks.kind', 'bogus'));
    await page.evaluate(() => document.querySelector('#checksMain .ck-switch').click());
    await page.waitForFunction(() => document.querySelector('#checksMain .ck-switch')?.getAttribute('aria-checked') === 'false');
    ok((await order()).length >= total(), `${layout}: a stale type shows everything`);
    await page.locator('#checksMain .ck-switch').click();
    await page.waitForFunction(() => document.querySelector('#checksMain .ck-switch')?.getAttribute('aria-checked') === 'true');
    // PRO227: the area filter keeps one area (decisions go too), survives a reload, and its counts match what is listed.
    const areaChip = slug => page.locator(`[data-ck-area="${slug}"]`);
    const chipTexts = await page.$$eval('#checksMain [data-ck-area]', ns => ns.map(n => n.textContent));
    ok(chipTexts.join('|') === `All epics ${total()}|Fully done 1|In progress 6`, `${layout}: area chip counts: ${chipTexts}`);
    const PARTIAL = CHECK_ORDER.split(',').slice(1).join();
    for (const [slug, expect, head] of [['done', 'COPEN1', 'Fully done (1)'], ['partial', PARTIAL, 'In progress (6)']]) {
      await areaChip(slug).focus();
      await page.keyboard.press('Enter');
      await page.waitForFunction(([sel, n]) => document.querySelectorAll(sel).length === n, [rowSel, expect.split(',').length]);
      ok((await order()).join() === expect, `${layout}: ${slug} only: ${await order()}`);
      const areaHeads = await page.$$eval(top ? '#checksMain .ck-area-head' : '#checksMain li.ck-card-area', ns => ns.map(n => n.innerText.trim()));
      ok(areaHeads.join('|') === head, `${layout}: ${slug} heading: ${areaHeads}`);
      ok((await areaChip(slug).getAttribute('aria-pressed')) === 'true', `${slug} chip is pressed`);
      ok(await page.evaluate(s => document.activeElement?.dataset.ckArea === s, slug), 'focus stays on the area chip');
      await saved(); await page.reload();
      await page.locator('#checksMain .ck-controls').waitFor();
      ok((await order()).join() === expect, `${layout}: the area choice survives a reload`);
    }
    await areaChip('all').click();
    ok((await order()).join() === orderNow(), `${layout}: All epics brings everything back`);
    // Group none + Sort oldest first: entered order inside Decisions, Fully done and In progress.
    await page.locator('[data-ck-control="group"]').selectOption('none');
    await page.locator('[data-ck-control="sort"]').selectOption('oldest');
    await page.waitForFunction(() => !document.querySelector('#checksMain .ck-group-head, #checksMain li.ck-card-group'));
    // A pick has no date, so it sorts as the oldest here (and last in the page's own order).
    const dated = ['COPEN1', 'CAUDIO1', 'EPART1', 'CTICKB1', READ, 'CKID1', 'CHARD1', 'CHELD1', ASK1, ASK2].filter(k => !k.startsWith('ask:') || decisions.includes(k));
    const isDec = k => k.includes(':');
    const inAreas = list => [...list.filter(isDec), 'COPEN1', ...list.filter(k => !isDec(k) && k !== 'COPEN1')].join();
    ok((await order()).join() === inAreas([PICK, ...dated]), `${layout}: Oldest first: ${await order()}`);
    await page.locator('[data-ck-control="sort"]').selectOption('newest');
    ok((await order()).join() === inAreas([...dated].reverse().concat(PICK)), `${layout}: Newest first: ${await order()}`);
    // AGE584: Group by Type gives every kind its heading, decisions too.
    await page.locator('[data-ck-control="group"]').selectOption('type');
    await page.locator('[data-ck-control="sort"]').selectOption('shortest');
    const typeHeads = await page.$$eval(top ? '#checksMain .ck-group-head' : '#checksMain li.ck-card-group', ns => ns.map(n => n.innerText.trim()));
    ok(typeHeads.join('|') === `Questions (${decisions.filter(k => k.startsWith('ask:')).length})|Readings to confirm (1)|Picks (1)|Quick look (1)|Quick look (1)|Listen (1)|Try in the app (2)|In person: hardware, sign-in, a pick (1)|Waiting on a merge (1)`, `${layout}: Group Type: ${typeHeads}`);
    await page.locator('[data-ck-control="group"]').selectOption('effort');
    // AGE584: the Effort filter keeps the short items (a waiting one has no estimate), survives a reload, and its counts are right.
    const effort = page.locator('[data-ck-control="effort"]');
    ok((await effort.locator('option').allInnerTexts()).join('|') === `Any|2 min or less (${decisions.length + 1})|5 min or less (${decisions.length + 5})|Over 5 min (1)`, `${layout}: Effort choices: ${await effort.locator('option').allInnerTexts()}`);
    await effort.selectOption('over5');
    await page.waitForFunction(([sel, n]) => document.querySelectorAll(sel).length === n, [rowSel, 1]);
    ok((await order()).join() === 'CHARD1', `${layout}: Over 5 min: ${await order()}`);
    ok(await page.evaluate(() => document.activeElement?.dataset.ckControl === 'effort'), 'focus stays on the Effort select');
    await saved(); await page.reload();
    await page.waitForFunction(([sel, n]) => document.querySelectorAll(sel).length === n, [rowSel, 1]);
    await effort.selectOption('');
    ok((await order()).join() === orderNow(), `${layout}: Any brings everything back`);
    // Waited: everything dated is older than a week (the fixture is from November); the undated pick is in none.
    await page.locator('[data-ck-control="waited"]').selectOption('d7');
    await page.waitForFunction(([sel, k]) => ![...document.querySelectorAll(sel)].some(n => (n.dataset.ckId || n.dataset.ckCard) === k), [rowSel, PICK]);
    ok((await order()).join() === [...decisions.filter(k => k !== PICK), CHECK_ORDER].join(), `${layout}: Waited a week or more: ${await order()}`);
    await page.locator('[data-ck-control="waited"]').selectOption('');
    ok((await order()).join() === orderNow(), `${layout}: back to the default`);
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
    ok((await page.locator('#checksMain h2').innerText()) === `Checks (${total()})`, `${layout}: heading counts the visible items: ${await page.locator('#checksMain h2').innerText()} vs ${total()}`);
    ok(/decisions? to answer, \d+ checks? still to tick$/.test(await page.locator('#checksMain h2').getAttribute('title')), 'the heading title splits decisions from checks');
    ok(await firstStop(), `${layout}: the switch is the first Tab stop in the panel`);
  };

  // ===== Sidebar layout (the default): master-detail =====
  await boot('side');
  await card('COPEN1').waitFor();
  await headerChecks('side');
  const sideCards = await cardIds();
  ok(sideCards.join() === orderNow(), `cards: ${sideCards}`);
  ok((await page.locator('#checksMain .ck-cards').getAttribute('aria-label')) === 'Things waiting for you', 'the list is labelled for everything waiting');
  await kindChecks('side');
  // PRO252: with Hide finished off, the sidebar's list card says what a finished ticket waits for.
  await sw.click();
  await card('CDONE1').waitFor();
  ok((await card('CDONE1').locator('.ck-finished-chip').innerText()) === 'Waiting for the notes run', 'the CDONE1 card carries the waits chip');
  await sw.click();
  await page.waitForFunction(() => !document.querySelector('#checksMain .ck-card[data-ck-card="CDONE1"]'));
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
  await page.keyboard.press('Tab');
  ok(await page.evaluate(() => document.activeElement?.dataset.ckPlay === 'all'), 'Tab from the switch lands on Play looks');
  ok((await tabs(8 + TYPE_N + 1)) === `group,sort,effort,waited,tag,${AREA_TABS},${TYPE_TABS},card`, 'Tab from Play looks reaches the five selects, the area chips, the type chips, then the selected card');
  await page.keyboard.press('ArrowDown');
  ok((await card('CKID1').getAttribute('aria-selected')) === 'true' && (await ids()).join() === 'CKID1', 'ArrowDown selects the next ticket and the pane follows');
  ok(await page.evaluate(() => document.activeElement?.dataset.ckCard === 'CKID1'), 'focus stays on the list');
  await page.keyboard.press('ArrowDown');
  ok((await card('CAUDIO1').getAttribute('aria-selected')) === 'true', 'ArrowDown steps over a group heading to the next card');
  await page.keyboard.press('End');
  ok((await card('CHELD1').getAttribute('aria-selected')) === 'true', 'End selects the last ticket');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Home');
  ok((await ids()).join() === READ, 'Home selects the first item, a decision');
  await page.keyboard.press('Enter');
  ok(await active('#checksMain .ck-detail'), 'Enter moves focus into the detail pane');
  await page.keyboard.press('Escape');
  ok(await page.evaluate((k) => document.activeElement?.dataset.ckCard === k, READ), 'Esc returns to the list');
  await card('EPART1').click();
  ok((await ids()).join() === 'EPART1', 'clicking a card selects it');
  await card('COPEN1').click();
  const sideBox = await page.locator('#checksMain .ck-cards').boundingBox();
  ok(sideBox.width > 250 && sideBox.width < 320, `the list column is about 290px: ${sideBox.width}`);

  // AGE489: answer a question in place (sidebar layout).
  await answerInPlace('side', ASK2, 'Steel');
  ok((await page.locator('#checksMain .ck-card').count()) === total(), 'side: the answered card left the list');

  // ===== Top bar layout: closed accordion rows =====
  await boot('top');
  await li('COPEN1').waitFor();
  await headerChecks('top');
  const shown = await ids();
  ok(shown.includes('COPEN1') && shown.includes('EPART1'), `COPEN1 and EPART1 show: ${shown}`);
  await kindChecks('top');
  ok(!shown.includes('CDONE1'), `CDONE1 is hidden: ${shown}`);
  ok((await page.locator('#checksMain .ck-row.ck-open, #checksMain .ck-row-card').count()) === 0, 'every row starts closed, decisions too');
  ok((await page.locator('#checksMain .rp-ask-option').count()) === 0, 'no answer button shows until a question is opened');
  ok((await page.locator('#checksMain .ck-card').count()) === 0, 'no master list in the top bar layout');
  // The switch stays first; Open all / Close all come after it.
  await sw.focus();
  await page.keyboard.press('Tab');
  ok(await page.evaluate(() => document.activeElement?.dataset.ckPlay === 'all'), 'Tab from the switch lands on Play looks');
  await page.keyboard.press('Tab');
  ok(await page.evaluate(() => document.activeElement?.dataset.ckBulk === 'open-all'), 'then Open all');
  await page.keyboard.press('Tab');
  ok(await page.evaluate(() => document.activeElement?.dataset.ckBulk === 'close-all'), 'then Close all');
  ok((await tabs(8 + TYPE_N + 1)) === `group,sort,effort,waited,tag,${AREA_TABS},${TYPE_TABS},row`, 'then the five selects, the area chips, the type chips and the list');
  await page.locator('[data-ck-bulk="open-all"]').click();
  const checkRows = async () => (await ids()).filter(k => !k.includes(':')).length;
  ok((await page.locator('#checksMain .rp-checks').count()) === (await checkRows()), 'Open all opens every ticket');
  ok((await page.locator('#checksMain .ck-row.ck-open').count()) === (await ids()).length && (await page.locator('#checksMain .rp-ask-option').count()) > 0, 'and every decision');
  await page.locator('[data-ck-bulk="close-all"]').click();
  await allClosed(); // Close all closes every row, decisions too
  // Shift+Right / Shift+Left in the list.
  await toggle('EPART1').focus();
  await page.keyboard.press('Shift+ArrowRight');
  ok((await page.locator('#checksMain .rp-checks').count()) === (await checkRows()), 'Shift+ArrowRight opens all');
  ok(await page.evaluate(() => document.activeElement?.closest('li')?.dataset.ckId === 'EPART1'), 'focus stays on the same row');
  await page.keyboard.press('Shift+ArrowLeft');
  await allClosed(); // Shift+ArrowLeft closes all
  // AGE584: the row's own keys: Right opens, Left closes, Enter goes in, Esc comes back; focus never leaves the row.
  const onRow = (id) => page.evaluate((k) => document.activeElement?.classList.contains('ck-row-toggle') && document.activeElement.closest('li').dataset.ckId === k, id);
  const rowNode = await li('EPART1').elementHandle();
  await page.keyboard.press('ArrowRight');
  ok((await toggle('EPART1').getAttribute('aria-expanded')) === 'true' && (await onRow('EPART1')), 'Right opens the row and focus stays on it');
  await page.keyboard.press('ArrowLeft');
  await allClosed();
  ok(await onRow('EPART1'), 'Left closes it, focus stays');
  await page.keyboard.press('Enter');
  ok((await li('EPART1').locator('.rp-checks').count()) === 1 && (await active('#checksMain .ck-row-card')), 'Enter opens the row and goes into its card');
  await page.keyboard.press('Escape');
  ok(await onRow('EPART1'), 'Esc comes back to the row');
  ok(await rowNode.evaluate(n => n.isConnected), 'opening and closing never redraws the page');
  await page.keyboard.press('ArrowLeft');
  await allClosed();
  // The person's own open sticks across a redraw (the switch redraws the page).
  await li('COPEN1').locator('.ck-row-title').click();
  ok((await li('COPEN1').locator('.rp-checks').count()) === 1, 'a press anywhere on the line opens it');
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
  const toggles = page.locator('#checksMain li[data-ck-id] .ck-row-toggle');
  await toggles.nth(0).focus();
  await page.keyboard.press('ArrowDown');
  ok(await page.evaluate(() => document.activeElement === document.querySelectorAll('#checksMain li[data-ck-id] .ck-row-toggle')[1]), 'ArrowDown focuses the second ticket');
  await page.keyboard.press('ArrowUp');
  ok(await page.evaluate(() => document.activeElement === document.querySelectorAll('#checksMain li[data-ck-id] .ck-row-toggle')[0]), 'ArrowUp focuses the first ticket');
  await toggle('CKID1').focus();
  await page.keyboard.press('ArrowDown');
  ok(await page.evaluate(() => document.activeElement?.closest('li')?.dataset.ckId === 'CAUDIO1'), 'ArrowDown crosses into the next group');
  await page.keyboard.press('ArrowUp');
  ok(await page.evaluate(() => document.activeElement?.closest('li')?.dataset.ckId === 'CKID1'), 'ArrowUp crosses back');
  await page.keyboard.press('End');
  ok(await page.evaluate(() => document.activeElement === [...document.querySelectorAll('#checksMain li[data-ck-id] .ck-row-toggle')].pop()), 'End focuses the last ticket');
  await page.keyboard.press('Home');
  ok(await page.evaluate((k) => document.activeElement?.closest('li')?.dataset.ckId === k && document.activeElement.classList.contains('ck-row-toggle'), READ), 'Home focuses the first row, a decision');
  // AGE489: arrow keys walk through decision rows too.
  await page.keyboard.press('ArrowDown');
  ok(await page.evaluate((k) => document.activeElement?.closest('li')?.dataset.ckId === k, ASK1), 'ArrowDown from the reading reaches the question row');
  await toggle(PICK).focus();
  await page.keyboard.press('ArrowDown');
  ok(await page.evaluate(() => document.activeElement?.closest('li')?.dataset.ckId === 'COPEN1'), 'ArrowDown leaves the Decisions group for the fully done area');
  await page.keyboard.press('ArrowUp');
  ok(await page.evaluate((k) => document.activeElement?.closest('li')?.dataset.ckId === k, PICK), 'ArrowUp comes back to the pick row');
  await page.keyboard.press('ArrowRight');
  ok((await li(PICK).locator('a.rp-canvas-link').getAttribute('href')) === 'https://claude.ai/artifact/example', 'the pick row links its board');
  ok((await li(PICK).locator('.rp-ask-details').innerText()).includes('Pick an option'), 'the pick row says what to do');
  // AGE489: answer a question in place (top bar layout).
  await answerInPlace('top', ASK1, 'Square');
  ok((await page.locator('#checksMain li[data-ck-id]').count()) === total(), 'top: the answered row left the list');

  // Ticking COPEN1's last check animates the row out, then removes it (its row is open: a reload closes the rows).
  await toggle('COPEN1').click();
  await page.evaluate(() => {
    window.__ckLeft = false;
    new MutationObserver(() => {
      if (document.querySelector('#checksMain li.ck-leaving')) window.__ckLeft = true;
    }).observe(document.getElementById('checksMain'), { subtree: true, attributes: true, attributeFilter: ['class'] });
  });
  await li('COPEN1').locator('input[type=checkbox]:not(:checked)').first().click(); // click, not check(): the row leaves
  await page.waitForFunction(() => !document.querySelector('#checksMain li[data-ck-id="COPEN1"]'), null, { timeout: 3000 });
  ok(await page.evaluate(() => window.__ckLeft), 'the row got ck-leaving before it went');
  ok(!(await ids()).includes('COPEN1') && (await ids()).includes('EPART1'), 'COPEN1 is gone, EPART1 stays');
  // PRO170, AGE488: Home is the first page (Ctrl/Cmd+1) and Checks the second, in the sidebar and in the top bar.
  await page.locator('#checksMain .ck-title').click();
  await page.keyboard.press('Control+1');
  ok(await page.evaluate(() => document.getElementById('homePanel')?.classList.contains('active')), 'Ctrl+1 opens Home');
  await page.keyboard.press('Control+2');
  ok(await page.evaluate(() => document.getElementById('checksPanel')?.classList.contains('active')), 'Ctrl+2 opens Checks');

  // ===== Sidebar layout again: a ticket that leaves hands the selection to the next; switching redraws in place =====
  // The tick is saved a moment after it: leaving first would raise the unsaved-changes prompt (tasks-main.js beforeunload) and hang goto/reload.
  await page.waitForFunction(async () => {
    const d = await fetch('/tasks.json', { cache: 'no-store' }).then(r => r.json());
    const t = d.sections.flatMap(s => s.tasks).find(x => x.id === 'COPEN1');
    return !!t && t.checks.every(c => c.checked);
  }, null, { timeout: 10000 });
  await boot('side');
  await card('EPART1').waitFor();
  ok((await cardIds()).join() === `${READ},${PICK},CKID1,CAUDIO1,EPART1,CTICKB1,CHARD1,CHELD1`, `cards after COPEN1 went: ${await cardIds()}`);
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
  ok((await li('CTICKB1').locator('.rp-checks').count()) === 1 && (await page.locator('#checksMain .ck-card').count()) === 7, 'and back to master-detail');
  // PRO251: in a check list, Enter saves a note and ticks nothing; Cmd+Enter saves, then ticks.
  const noteBox = page.locator('#checksMain li[data-ck-id="CTICKB1"] .rp-check-notes .td-review-note-input').first();
  ok((await noteBox.getAttribute('placeholder')).includes('Cmd+Enter saves and ticks'), 'the box says what the keys do');
  const ctick = () => page.evaluate(async () => {
    const d = await fetch('/tasks.json', { cache: 'no-store' }).then(r => r.json());
    const t = d.sections.flatMap(s => s.tasks).find(x => x.id === 'CTICKB1');
    return { notes: (t.reviewNotes || []).map(n => n.text), ticked: t.checks.filter(c => c.checked).length };
  });
  await noteBox.fill('first');
  await noteBox.press('Enter');
  // Polled from here: waitForFunction takes an async predicate's promise as true at once, so it never waits.
  const until = async (test, what) => {
    for (let i = 0; i < 100; i++) { if (test(await ctick())) return; await page.waitForTimeout(100); }
    throw new Error(`checks-page e2e: timed out waiting for ${what}: ${JSON.stringify(await ctick())}`);
  };
  await until(t => t.notes.includes('first'), 'the first note');
  ok((await ctick()).ticked === 0, 'Enter ticked nothing');
  await noteBox.fill('second');
  await noteBox.press('Meta+Enter');
  await page.waitForFunction(() => !document.querySelector('#checksMain .ck-card[data-ck-card="CTICKB1"]'), null, { timeout: 5000 });
  await until(t => t.ticked === 1 && t.notes.length === 2, 'the second note and the tick');
  const done = await ctick();
  ok(done.notes.join() === 'first,second' && done.ticked === 1, `both notes and the tick: ${JSON.stringify(done)}`);
  ok(errors.length === 0, `page errors: ${errors.join('; ')}`);
}
