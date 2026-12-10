// PRO172: the Autorun card on Home > Overview (settings of autorun and of autorun on API credits, saved on change),
// and the old Overview address landing on Home > Overview.
//   D=$(mktemp -d); node dashboard/e2e/home-memory-fixture.js $D; node dashboard/e2e/autorun-fixture.js $D
//   AUTORUN_STATE_DIR=$(mktemp -d) CH_HOME=$D PORT=3182 node serve.js &   (an empty state dir: no real autorun runs show)
//   playwright-cli open http://127.0.0.1:3182/dashboard/
//   playwright-cli run-code --filename=dashboard/e2e/autorun.e2e.js     (throws on failure)
async (page) => {
  const ok = (cond, msg) => { if (!cond) throw new Error(`autorun e2e: ${msg}`); };
  const base = page.url().split('/dashboard')[0];
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setViewportSize({ width: 1440, height: 900 });
  const val = (id) => page.inputValue(`#${id}`);
  const status = () => page.innerText('.hm-ar-status');
  const saved = () => page.waitForFunction(() => document.querySelector('.hm-ar-status')?.textContent === 'Saved');
  const open = async () => {
    await page.goto(`${base}/dashboard/home/overview?hproject=bakery`);
    await page.locator('.hm-ar-card').waitFor();
    await page.waitForFunction(() => document.getElementById('hmAr-maxRuns').value !== '' && document.getElementById('hmArCap')?.value !== '');
  };

  // The old Overview address lands on Home > Overview.
  await page.goto(`${base}/dashboard/overview?hproject=bakery`);
  await page.locator('.hm-ar-card').waitFor();
  ok(page.url().split('?')[0].endsWith('/dashboard/home/overview'), `overview address -> ${page.url()}`);
  ok(await page.locator('#overviewTabBtn, #overviewPanel').count() === 0, 'the old Overview tab and panel are gone');

  await open();
  ok(await page.locator('#hmArOn').isChecked(), 'the switch is on by default');
  ok(await page.locator('.hm-ar-card .hm-ar-save, .hm-ar-card button:text-is("Save")').count() === 0, 'no Save button');
  ok(await val('hmAr-maxRuns') === '6', 'maxRuns default shown');
  ok(await val('hmAr-paceStop') === '85', 'pace shown as a percent');
  ok((await page.innerText('.hm-ar-card')).includes('Sessions autorun runs at once'), 'plain label');
  ok(await page.locator('#hmAr-maxStarts').isHidden(), 'More fold starts closed');
  ok(await val('hmArCap') === '150' && await val('hmArAcct-account-one') === '100', 'API credit settings are in the same card');

  // A number saves when you leave the field; percent is stored as a fraction.
  await page.fill('#hmAr-paceStop', '70');
  await page.fill('#hmAr-maxTotal', '');
  await page.keyboard.press('Tab');
  await saved();
  await page.reload();
  await page.locator('.hm-ar-card').waitFor();
  await page.waitForFunction(() => document.getElementById('hmAr-paceStop').value !== '');
  ok(await val('hmAr-paceStop') === '70', 'paceStop survives a reload');
  ok(await val('hmAr-maxTotal') === '', 'blank maxTotal (no limit) survives a reload');
  const api = await page.evaluate(() => fetch('/api/autorun').then(r => r.json()));
  ok(api.settings.paceStop === 0.7 && api.settings.maxTotal === null, `server has ${JSON.stringify(api.settings)}`);

  // Enter saves too; a bad number is flagged in place with the plain label and nothing is sent.
  await page.fill('#hmAr-maxRuns', '4');
  await page.press('#hmAr-maxRuns', 'Enter');
  await saved();
  await page.fill('#hmAr-maxRuns', '0');
  await page.press('#hmAr-maxRuns', 'Enter');
  ok(await page.getAttribute('#hmAr-maxRuns', 'aria-invalid') === 'true', 'bad number flagged');
  ok((await status()) === 'Sessions autorun runs at once must be 1 or more.', `error: ${await status()}`);
  await page.fill('#hmAr-maxRuns', '0');
  await page.focus('#hmAr-maxRuns');
  await page.keyboard.press('Escape');
  ok(await val('hmAr-maxRuns') === '4', 'Esc puts the saved number back');

  // The More fold, by keyboard.
  await page.focus('[data-hm-key="ar-more"]');
  await page.keyboard.press('Enter');
  await page.locator('#hmAr-maxStarts').waitFor({ state: 'visible' });
  await page.fill('#hmAr-finishedIdleMin', '45');
  await page.keyboard.press('Tab');
  await saved();

  // API credits: the switch, the weekly cap and a budget save on change, through the same card.
  await page.fill('#hmArCap', '120.5');
  await page.press('#hmArCap', 'Enter');
  await saved();
  await page.fill('#hmArAcct-account-two', '-3');
  await page.press('#hmArAcct-account-two', 'Enter');
  ok(await page.getAttribute('#hmArAcct-account-two', 'aria-invalid') === 'true', 'bad budget flagged');
  await page.press('#hmArAcct-account-two', 'Escape');
  await page.locator('#hmArApiOn').uncheck();
  await saved();
  const credits = await page.evaluate(() => fetch('/api/home/api-credits').then(r => r.json()));
  ok(credits.capUsd === 120.5 && credits.enabled === false && credits.accounts[1].budgetUsd === 50, `credits ${JSON.stringify([credits.capUsd, credits.enabled, credits.accounts.map(a => a.budgetUsd)])}`);
  await page.locator('#hmArApiOn').check();
  await saved();

  // The switch: off and on, surviving a reload; the file keeps its other keys.
  await page.uncheck('#hmArOn');
  await saved();
  await page.reload();
  await page.locator('.hm-ar-card').waitFor();
  await page.waitForFunction(() => document.getElementById('hmAr-maxRuns').value !== '');
  ok(!(await page.locator('#hmArOn').isChecked()), 'the switch stays off after a reload');
  ok((await page.innerText('.hm-ar-card .hm-ov-sub')).includes('Paused'), 'the card says Paused');
  await page.check('#hmArOn');
  await saved();
  const after = await page.evaluate(() => fetch('/api/autorun').then(r => r.json()));
  ok(after.settings.finishedIdleMin === 45 && after.settings.maxRuns === 4 && after.off === false, `server has ${JSON.stringify(after)}`);
  ok(errors.length === 0, `page errors: ${errors.join('; ')}`);
}
