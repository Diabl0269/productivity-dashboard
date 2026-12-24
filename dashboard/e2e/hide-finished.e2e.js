// AGE306 + AGE307: 'Hide finished' on the Checks page (and the count of Lanes' needs line with it, AGE474), and the Home
// notice card's bottom edge on Lanes,
// against the real serve.js on a synthetic CH_HOME (the unit tests alone missed AGE306 in the browser).
//   D=$(mktemp -d); node dashboard/e2e/hide-finished-fixture.js $D
//   CH_HOME=$D PORT=3144 node serve.js &
//   playwright-cli open http://127.0.0.1:3144/dashboard/checks
//   playwright-cli run-code --filename=dashboard/e2e/hide-finished.e2e.js    (throws on failure)
async (page) => {
  const ok = (cond, msg) => { if (!cond) throw new Error(`hide-finished e2e: ${msg}`); };
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setViewportSize({ width: 1280, height: 800 });
  const base = 'http://127.0.0.1:3144';
  const FINISHED = ['H-NOTE', 'H-ASK', 'H-PLAIN'];
  const rows = () => page.$$eval('#checksMain li[data-ck-id]', ns => ns.map(n => n.dataset.ckId).sort().join());
  const sw = page.locator('#checksMain .ck-switch');
  const shownText = () => page.locator('#checksMain').innerText();
  const openAll = () => page.locator('#checksMain [data-ck-bulk="open-all"]').click();
  const count = () => page.locator('#checksMain .ck-switch-count').innerText();
  const needs = async () => {
    await page.goto(`${base}/dashboard/home/lanes?hproject=bakery`);
    await page.locator('.hl-needs').waitFor();
    return (await page.locator('.hl-needs').innerText()).replace(/\s+/g, ' ');
  };

  await page.goto(`${base}/dashboard/checks`);
  await page.evaluate(() => { try { localStorage.removeItem('checks.hideFinished'); localStorage.setItem('dashboard.layout', 'top'); } catch { /* ignore */ } });
  await page.reload();
  await sw.waitFor();
  ok((await sw.getAttribute('aria-checked')) === 'true', 'Hide finished is on by default');
  ok((await rows()) === 'H-LINE,H-OPEN,H-ZERO,ask:H-ASK#1', `the open, the 0-check and the needs-tal rows show, and the open ask: ${await rows()}`);
  ok((await count()) === '3 finished hidden', `the count reads "3 finished hidden": ${await count()}`);
  await openAll();
  let text = await shownText();
  ok(text.includes('1 line only you can judge'), 'a line only you can judge keeps its card (PRO159)');
  ok(text.includes('Which loaf?'), 'the open ask keeps its own card while its ticket\'s card is hidden');
  // Every review card prints its "shipped something" line; only H-OPEN's and H-LINE's cards may show.
  ok((text.match(/shipped something/g) || []).length === 2, `no all-ticked review card shows:\n${text}`);
  await sw.click();
  await page.locator('#checksMain li[data-ck-id="H-PLAIN"]').waitFor();
  ok((await count()) === '3 finished shown', `switched off, the count reads "3 finished shown": ${await count()}`);
  const all = (await rows()).split(',');
  for (const id of FINISHED) ok(all.includes(id), `${id} comes back with the switch off`);
  ok((await needs()) === '7 things need you: open Checks', `Lanes' needs line follows the switch: ${await needs()}`);
  await page.locator('[data-hm-key="hl-open-checks"]').click();
  await sw.waitFor();
  ok((await sw.getAttribute('aria-checked')) === 'false' && (await page.locator('#checksMain h2').innerText()) === 'Checks (7)', 'and matches the Checks heading');
  await sw.click();
  await page.waitForFunction(() => !document.querySelector('#checksMain li[data-ck-id="H-PLAIN"]'), null, { timeout: 5000 });
  ok((await needs()) === '4 things need you: open Checks', `switched on again, H-PLAIN is hidden: ${await needs()}`);

  // AGE307: the notice card is fully visible: its bottom edge is above the Lanes nav, and inside the scroll zone.
  await page.evaluate(() => localStorage.setItem('dashboard.layout', 'side')); // the section nav is the sidebar look's
  await needs();
  const note = page.locator('.hm-problems');
  await note.waitFor();
  await note.locator('summary').click();
  const box = await note.boundingBox();
  const nav = await page.locator('.hl-nav').boundingBox();
  const zone = await page.locator('.hm-centre').boundingBox();
  ok(box.y + box.height <= nav.y + 0.5, `the notice's bottom (${box.y + box.height}) is not under the Lanes nav (${nav.y})`);
  ok(box.y >= zone.y && box.y + box.height <= zone.y + zone.height, 'the notice sits inside the Home centre zone');
  ok((await note.locator('li').count()) >= 3, 'the opened notice lists its problems');
  ok(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  return 'ok';
}
