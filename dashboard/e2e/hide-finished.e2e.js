// AGE306 + AGE307: 'Hide finished' on the Plan page and Home > Lanes, and the Home notice card's bottom edge,
// against the real serve.js on a synthetic CH_HOME (the unit tests alone missed AGE306 in the browser).
//   D=$(mktemp -d); node dashboard/e2e/hide-finished-fixture.js $D
//   CH_HOME=$D PORT=3144 node serve.js &
//   playwright-cli open http://127.0.0.1:3144/dashboard/home/lanes
//   playwright-cli run-code --filename=dashboard/e2e/hide-finished.e2e.js    (throws on failure)
async (page) => {
  const ok = (cond, msg) => { if (!cond) throw new Error(`hide-finished e2e: ${msg}`); };
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setViewportSize({ width: 1280, height: 800 });
  const FINISHED = ['H-NOTE', 'H-ASK', 'H-PLAIN'];
  const open = async (url) => {
    await page.goto(url);
    await page.evaluate(() => { try { localStorage.removeItem('checks.hideFinished'); } catch { /* ignore */ } });
    await page.reload();
    await page.locator('.rp-for-you .ck-switch').waitFor();
  };
  // What the For you list shows: review cards (data-ticket) and ask cards (data-ask), by ticket id.
  const shownText = () => page.locator('.rp-for-you').first().innerText();
  const check = async (where) => {
    const sw = page.locator('.rp-for-you .ck-switch');
    ok((await sw.getAttribute('aria-checked')) === 'true', `${where}: Hide finished is on by default`);
    let text = await shownText();
    ok(text.includes('H-OPEN') && text.includes('H-ZERO'), `${where}: the open and the 0-check rows show`);
    ok(text.includes('H-LINE') && text.includes('1 line only you can judge'), `${where}: a line only you can judge keeps its card (PRO159)`);
    ok(text.includes('Which loaf?'), `${where}: the open ask keeps its own card while its ticket's card is hidden`);
    // Every review card prints its "shipped something" line; only H-OPEN's and H-LINE's cards may show.
    ok((text.match(/shipped something/g) || []).length === 2, `${where}: no all-ticked review card shows:\n${text}`);
    ok(/^3 finished hidden$/.test(await page.locator('.rp-for-you .ck-switch-count').innerText()), `${where}: the count reads "3 finished hidden"`);
    await sw.click();
    text = await shownText();
    ok(/^3 finished shown$/.test(await page.locator('.rp-for-you .ck-switch-count').innerText()), `${where}: switched off, the count reads "3 finished shown"`);
    for (const id of FINISHED) ok(text.includes(id), `${where}: ${id} comes back with the switch off`);
    await sw.click();
    ok(!(await shownText()).includes('Ticket H-PLAIN'), `${where}: switched on again, H-PLAIN is hidden`);
  };

  await open('http://127.0.0.1:3144/dashboard/home/lanes');
  await check('Plan');
  // One setting: what Plan saved is what Home > Lanes reads.
  await open('http://127.0.0.1:3144/dashboard/home/lanes?hproject=bakery');
  await check('Home > Lanes');

  // AGE307: the notice card is fully visible: its bottom edge is above the Lanes nav, and inside the scroll zone.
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
