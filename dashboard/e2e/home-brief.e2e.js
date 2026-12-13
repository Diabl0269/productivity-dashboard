// AGE426: Home > Map > How it works leads with the box's own `what` and `brief`; the full page (own or the
// parent's) is one press away behind a closed, animated fold, and no parent text shows in the open view.
//   D=$(mktemp -d); node dashboard/e2e/home-brief-fixture.js $D
//   CH_HOME=$D PORT=3147 node serve.js &
//   playwright-cli open http://127.0.0.1:3147/dashboard/home
//   playwright-cli run-code --filename=dashboard/e2e/home-brief.e2e.js    (throws on failure)
async (page) => {
  const ok = (cond, msg) => { if (!cond) throw new Error(`home-brief e2e: ${msg}`); };
  const base = page.url().split('/dashboard')[0];
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`${base}/dashboard/home`);
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('home.inspectorTab', 'how'); });
  const panel = page.locator('.hm-insp-body[aria-label="How it works"]');
  const open = async (id) => {
    await page.goto(`${base}/dashboard/home/map?hproject=bakery&where=${id}`);
    await page.locator('.hm-insp-tab[data-id="how"]').click();
    await panel.locator('.hm-insp-title').first().waitFor();
    await page.waitForTimeout(500);
  };
  const text = () => panel.evaluate(n => n.innerText);

  // A part with no page: its own brief, no parent-page text, the full page one press away.
  await open('till');
  let t = await text();
  ok(t.includes('Rings up one sale.'), `till shows its what: ${t}`);
  ok(t.includes('Adds up the total') && t.includes('Sends the total to the card reader'), 'till shows its brief');
  ok(!t.includes('PARENTPAGE') && !t.includes('How the counter works'), 'no parent-page text in the open view');
  const fold = panel.locator('details.hp-full');
  ok(await fold.count() === 1 && await fold.evaluate(d => !d.open), 'the full page is a closed fold');
  ok((await fold.locator('summary').innerText()).includes('Counter & till'), 'the fold names the parent page');
  ok(await panel.locator('[data-hm-key="page-wide"]').isVisible(), 'Open wide is there');

  // The fold animates like its sibling: the chevron has the same transition and turns when opened.
  const chevron = (sel) => page.evaluate((s) => {
    const cs = getComputedStyle(document.querySelector(s), '::after');
    return { t: cs.transitionProperty, d: cs.transitionDuration, f: cs.transitionTimingFunction };
  }, sel);
  const c = await chevron('.hp-full-sum');
  ok(c.t.includes('transform') && parseFloat(c.d) > 0, `the fold chevron is animated: ${JSON.stringify(c)}`);
  const turn = () => page.evaluate(() => getComputedStyle(document.querySelector('.hp-full-sum'), '::after').transform);
  const before = await turn();

  // Keyboard reaches the fold: Tab to the summary, Enter opens it.
  await fold.locator('summary').focus();
  ok(await page.evaluate(() => document.activeElement.classList.contains('hp-full-sum')), 'the summary takes focus');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(400);
  ok(await fold.evaluate(d => d.open), 'Enter opens the fold');
  ok(await turn() !== before, 'the chevron turned when the fold opened');
  ok((await text()).includes('PARENTPAGE sentence 1 '), 'the parent page shows once the fold is open');
  await page.keyboard.press('Enter');
  ok(await fold.evaluate(d => !d.open), 'Enter closes it again');

  // Open wide is keyboard-reachable too and opens the full page.
  await panel.locator('[data-hm-key="page-wide"]').focus();
  await page.keyboard.press('Enter');
  await page.locator('.hp-reader').waitFor();
  ok((await page.locator('.hp-reader').innerText()).includes('PARENTPAGE sentence 1 '), 'Open wide shows the full page');
  await page.keyboard.press('Escape');
  await page.locator('.hp-reader').waitFor({ state: 'hidden' });

  // A part with only a `what`: that alone, no brief list, still no parent text.
  await open('drawer');
  t = await text();
  ok(t.includes('Holds the cash for the day.') && !t.includes('PARENTPAGE'), `drawer shows its what only: ${t}`);
  ok(await panel.locator('.hp-brief').count() === 0, 'no brief list without a brief');

  // A box with its own page: brief first, the page behind the fold.
  await open('counter');
  t = await text();
  ok(t.includes('Prints the receipt') && !t.includes('PARENTPAGE'), 'counter shows its brief, not its page');
  ok(await panel.locator('.hp-lead').evaluate(n => n.compareDocumentPosition(document.querySelector('details.hp-full')) & Node.DOCUMENT_POSITION_FOLLOWING) > 0, 'the brief comes before the fold');
  await panel.locator('details.hp-full summary').click();
  await page.waitForTimeout(300);
  ok((await text()).includes('PARENTPAGE sentence 1 '), 'its own page opens from the fold');

  // A box with no page anywhere: brief, no fold.
  await open('display');
  ok((await text()).includes('Shows the price tags') && await panel.locator('details.hp-full').count() === 0, 'display shows its brief and has no fold');

  // Every box of the map: the open text stays short.
  const ids = await page.evaluate(async (b) => {
    const r = await (await fetch(`${b}/api/home?project=bakery`)).json();
    const out = [];
    for (const g of r.config.groups) { out.push(g.id); for (const a of g.areas) { out.push(a.id); for (const p of a.parts) out.push(p.id); } }
    return out;
  }, base);
  ok(ids.length >= 5, `found the boxes: ${ids}`);
  for (const id of ids) {
    await open(id);
    const len = (await text()).length;
    ok(len < 600, `How it works for ${id} stays short (${len} characters)`);
    ok(!(await text()).includes('PARENTPAGE'), `${id}: no page text in the open view`);
  }
  ok(errors.length === 0, `no page errors: ${errors.join('; ')}`);
}
