// The tag chips and the Tag menu (AGE220), on the Checks page (AGE474: they were Lanes' For you), against the real
// serve.js on a synthetic CH_HOME.
//   D=$(mktemp -d); node dashboard/e2e/ask-tags-fixture.js $D
//   CH_HOME=$D PORT=3143 node serve.js &
//   playwright-cli open http://localhost:3143/dashboard/checks
//   playwright-cli run-code --filename=dashboard/e2e/ask-tags.e2e.js    (throws on failure)
async (page) => {
  const ok = (cond, msg) => { if (!cond) throw new Error(`ask-tags e2e: ${msg}`); };
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setViewportSize({ width: 1100, height: 900 });
  await page.goto('http://localhost:3143/dashboard/checks');
  await page.evaluate(() => { try { localStorage.removeItem('checks.tag'); localStorage.setItem('dashboard.layout', 'top'); } catch { /* ignore */ } });
  await page.reload();
  const card = (h) => page.locator(`#checksMain li[data-ask="${h}"]`);
  const rows = () => page.$$eval('#checksMain li[data-ck-id]', ns => ns.map(n => n.dataset.ckId).sort());
  const openAll = async () => { await page.locator('#checksMain [data-ck-bulk="open-all"]').click(); await card('MK1#1').waitFor(); };
  const menu = page.locator('#checksMain [data-ck-control="tag"]');
  await page.locator('#checksMain li[data-ck-id="RV1"]').waitFor();
  await openAll();

  ok((await card('MK1#1').locator('.rp-tag').innerText()) === 'Marketing · Pick', 'marketing ask reads "Marketing · Pick"');
  ok((await card('CODE1#1').locator('.rp-tag').innerText()) === 'Merge', 'merge ask reads "Merge"');
  await page.locator('#checksMain li[data-ck-id="RV1"] .rp-tag').waitFor();
  ok((await page.locator('#checksMain li[data-ck-id="RV1"] .rp-tag').innerText()) === 'Taste', 'taste check card reads "Taste"');
  ok((await card('CODE1#1').innerText()).includes('No media: a CI-only change'), 'a merge ask with nothing to show says why');
  ok(!(await card('CODE1#1').innerText()).includes('do not merge from this text'), 'a waived card carries no warning');
  const shown = await menu.locator('option').allInnerTexts();
  ok(shown.join('|') === 'All|Merge (1)|Marketing (1)|Taste (1)', `menu with counts: ${shown}`);
  ok((await page.locator('#checksMain h2').innerText()) === 'Checks (3)', 'all three are counted');

  await menu.selectOption('marketing');
  await page.waitForFunction(() => document.querySelectorAll('#checksMain li[data-ck-id]').length === 1, null, { timeout: 5000 });
  ok((await menu.inputValue()) === 'marketing', 'Marketing is chosen');
  ok((await rows()).join() === 'ask:MK1#1', `only the marketing card is left: ${await rows()}`);
  await page.reload();
  await page.locator('#checksMain li[data-ck-id="ask:MK1#1"]').waitFor();
  ok((await rows()).length === 1 && (await menu.inputValue()) === 'marketing', 'the filter survives a reload');

  // Keyboard: on the focused menu, type "a" for All.
  await menu.focus();
  await page.keyboard.press('a');
  await page.waitForFunction(() => document.querySelectorAll('#checksMain li[data-ck-id]').length === 3, null, { timeout: 5000 });
  ok((await menu.inputValue()) === '', 'All shows every card again, by keyboard');
  ok(await menu.evaluate(n => document.activeElement === n), 'and the menu keeps the focus');
  ok(errors.length === 0, `page errors: ${errors}`);
}
