// PRO187: one Automations page. The old Automations tab is gone; Home > Automations (/dashboard/automations) adds, edits,
// runs, logs and deletes LaunchAgents, and lists the ones no config entry points at ("Other jobs on this Mac").
// Everything after the page opens is done with the KEYBOARD ONLY (Tab, Enter, Esc, typing).
//   D=/tmp/claude-501/pro187fx; node dashboard/e2e/automations-merged-fixture.js $D
//   CH_HOME=$D LAUNCH_AGENTS_DIR=$D/launchagents AUTOMATION_LOG_DIR=$D/logs LAUNCHCTL_BIN=$D/bin/launchctl PLUTIL_BIN=$D/bin/plutil \
//     PORT=3187 PATH=/usr/bin:/bin node serve.js &     (fake launchctl and plutil: nothing real is loaded)
//   playwright-cli open http://127.0.0.1:3187/dashboard/home
//   playwright-cli run-code --filename=dashboard/e2e/automations-merged.e2e.js    (throws on failure)
// Body is a single async function of `page` (playwright-cli run-code contract).
async (page) => {
  let last = '';
  const ok = (cond, msg) => { last = msg; if (!cond) throw new Error(`automations-merged e2e: ${msg}`); };
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  try {
    const base = page.url().split('/dashboard')[0];
    const shots = '/tmp/claude-501/shots';
    const NEW = 'local.example.new-job';
    await page.setViewportSize({ width: 1280, height: 900 });
    const saved = () => page.waitForFunction(() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return !e.defaultPrevented; }, null, { timeout: 15000 });
    const go = async (url) => { await saved(); return page.goto(url, { waitUntil: 'domcontentloaded' }); };
    const settle = () => page.waitForTimeout(400);
    const list = () => page.evaluate(() => fetch('/api/automations').then(r => r.json()).then(j => j.automations));
    // Tab until the focused element matches `sel` (never clicks), then the caller presses Enter.
    const tabTo = async (sel, max = 500) => {
      for (let i = 0; i < max; i++) {
        if (await page.evaluate((s) => !!document.activeElement?.matches?.(s), sel)) return;
        await page.keyboard.press('Tab');
      }
      throw new Error(`Tab never reached ${sel}`);
    };
    const tabToText = async (text, max = 500) => {
      for (let i = 0; i < max; i++) {
        if (await page.evaluate((t) => document.activeElement?.textContent === t, text)) return;
        await page.keyboard.press('Tab');
      }
      throw new Error(`Tab never reached "${text}"`);
    };
    const press = async (sel) => { await tabTo(sel); await page.keyboard.press('Enter'); };

    // ===== /dashboard/automations lands on the merged page =====
    await go(`${base}/dashboard/home`);
    await page.evaluate(() => { try { localStorage.removeItem('dashboard.layout'); } catch { /* ignore */ } });
    await go(`${base}/dashboard/automations`);
    await page.waitForSelector('.hm-view[data-view="how-it-runs"]:not(.hm-leave) .hr-add-job', { timeout: 20000 });
    ok((await page.locator('.hr-title').innerText()) === 'Automations', 'the view heading says Automations');
    ok((await page.locator('#automationsTabBtn, #automationsPanel').count()) === 0, 'the old Automations tab and panel are gone');
    ok((await page.evaluate(() => document.querySelectorAll('.tab-panel.active').length === 1 && document.getElementById('homePanel').classList.contains('active'))), 'Home is the one open panel');

    // ===== one nav entry in each look =====
    const navTexts = (sel) => page.$$eval(sel, (ns) => ns.map((n) => n.textContent.replace(/[^A-Za-z ]/g, '').trim()));
    let side = await navTexts('#sideNav [data-nav]');
    ok(side.filter((t) => t === 'Automations').length === 1 && !side.includes('How it runs'), `sidebar has one Automations entry and no How it runs: ${side}`);
    ok((await page.locator('#sideNav [data-nav="how-it-runs"]').getAttribute('aria-current')) === 'page', 'the entry is the current page');
    await page.keyboard.press('Shift+L');
    await settle();
    ok((await page.evaluate(() => document.documentElement.dataset.layout)) === 'top', 'Shift+L switches to the top bar');
    const bar = await navTexts('#mainTabToggle > [data-nav]');
    ok(bar.filter((t) => t === 'Automations').length === 1, `top bar has one Automations entry: ${bar}`);
    await page.locator('#navMoreBtn').focus();
    await page.keyboard.press('ArrowDown');
    await page.locator('#navMoreMenu').waitFor({ state: 'visible' });
    const more = await navTexts('#navMoreMenu button');
    ok(!more.includes('Automations') && !more.includes('How it runs'), `More menu has no second one: ${more}`);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Shift+L');
    await settle();
    ok((await page.evaluate(() => document.documentElement.dataset.layout)) === 'side', 'Shift+L is back to the sidebar');

    // ===== Other jobs on this Mac =====
    const group = page.locator('.hrj-group');
    await group.waitFor({ state: 'visible', timeout: 15000 });
    ok((await group.locator('.hr-group-title').innerText()).startsWith('Other jobs on this Mac'), 'the group is named Other jobs on this Mac');
    ok((await group.locator('.hr-row[data-id="local.example.stray-job"]').count()) === 1, 'the pre-seeded plist that is in no config is listed');
    ok((await group.locator('.hr-row[data-id="com.cornerbakery.bake-list"]').count()) === 0, 'a job the config points at is not listed there');
    ok((await page.locator('.hr-row[data-id="morning-bake-list"]').count()) === 1, 'the config job keeps its own row');
    // it folds with the same arrow and animation as its siblings
    const arrow = group.locator('.hr-group-title .hr-sec-fold-btn');
    ok((await arrow.getAttribute('aria-expanded')) === 'true', 'the group is open');
    await arrow.focus();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.hrj-group > .hr-sec-fold')?.dataset.open === 'false');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelector('.hrj-group > .hr-sec-fold')?.dataset.open === 'true');
    await page.screenshot({ path: `${shots}/pro187-page.png` });

    // ===== a config job's edit dialog carries script, arguments, environment and log =====
    await press('[data-hm-key="edit-morning-bake-list"]');
    await page.waitForSelector('dialog[open] .hrj-section .au-editor', { timeout: 15000 });
    ok((await page.locator('dialog[open] .hrj-section .au-env').inputValue()).includes('BAKERY=corner'), 'the environment of the plist shows');
    ok((await page.locator('dialog[open] .hrj-section .au-script').inputValue()).includes('echo'), 'the script shows');
    ok((await page.locator('dialog[open] .hrj-section .au-arg').count()) === 2, 'the arguments show');
    await page.keyboard.press('Escape');
    await page.waitForSelector('dialog[open]', { state: 'detached', timeout: 5000 });

    // ===== keyboard only: add, schedule, run, log, delete =====
    await press('.hr-add-job');
    await page.waitForSelector('dialog[open] input[aria-label="Job label"]');
    ok(await page.evaluate(() => document.activeElement?.getAttribute('aria-label') === 'Job label'), 'Add job puts the cursor in the label');
    await page.keyboard.type(NEW);
    await tabTo('dialog[open] textarea.au-arg');
    await page.keyboard.type('/bin/echo');
    await press('dialog[open] button[type="submit"]');
    await page.waitForSelector('dialog[open]', { state: 'detached', timeout: 10000 });
    await page.waitForSelector(`.hrj-group .hr-row[data-id="${NEW}"]`, { timeout: 10000 });
    const made = (await list()).find((a) => a.label === NEW);
    ok(made && made.arguments.join() === '/bin/echo' && made.stdoutPath.endsWith(`${NEW}.log`), 'the job exists with a log path');
    await page.screenshot({ path: `${shots}/pro187-added.png` });

    await press(`[data-hm-key="job-edit-${NEW}"]`);
    await page.waitForSelector('dialog[open] .hrj-panel .au-editor');
    await tabToText('+ Add time');
    await page.keyboard.press('Enter');
    await tabTo('dialog[open] .au-sched-row input[type="time"]');
    await page.keyboard.type('0715A');
    await press('dialog[open] .hae-save');
    await page.waitForFunction(async (l) => (await fetch('/api/automations').then((r) => r.json())).automations.find((a) => a.label === l)?.scheduleText?.includes('07:15'), NEW, { timeout: 10000 });
    ok(true, 'the schedule was changed to 07:15');
    // Esc on the delete confirm cancels the confirm and leaves the dialog open
    // Delete is held while a save is running (PRO223): slow the save down, then open the confirm once it is back.
    await page.route('**/api/automations/**', async (route) => {
      if (route.request().method() === 'PUT') await page.waitForTimeout(2000);
      await route.continue();
    });
    await press('dialog[open] .hrj-actions .hae-save');
    await page.waitForSelector('dialog[open] .hrj-actions .hrj-danger[disabled]');
    ok(true, 'Delete job is held while the save runs');
    await page.waitForSelector('dialog[open] .hrj-actions .hrj-danger:not([disabled])');
    await page.unroute('**/api/automations/**');
    await press('dialog[open] .hrj-actions .hrj-danger');
    await page.waitForSelector('dialog[open] .hrj-confirm');
    await page.waitForTimeout(1000);
    ok((await page.locator('dialog[open] .hrj-confirm').count()) === 1, 'the delete confirm stays');
    ok(await page.evaluate(() => document.activeElement?.textContent === 'Cancel'), 'the confirm puts the cursor on Cancel');
    await page.keyboard.press('Escape');
    await page.waitForSelector('dialog[open] .hrj-confirm', { state: 'detached' });
    ok((await page.locator('dialog[open]').count()) === 1, 'Esc closes only the confirm');
    await page.screenshot({ path: `${shots}/pro187-edit.png` });
    await page.keyboard.press('Escape');
    await page.waitForSelector('dialog[open]', { state: 'detached', timeout: 5000 });
    ok(await page.evaluate((l) => document.activeElement?.dataset.hmKey === `job-edit-${l}`, NEW), 'closing the dialog returns to its Edit button');

    await press(`[data-hm-key="job-run-${NEW}"]`);
    await page.waitForFunction(async (l) => (await fetch(`/api/automations/${l}/log`).then((r) => r.json())).text.includes('fake kickstart'), NEW, { timeout: 10000 });
    ok(true, 'Run reached launchctl kickstart');
    await press(`[data-hm-key="job-log-${NEW}"]`);
    await page.waitForFunction((l) => document.querySelector(`.hr-row[data-id="${l}"] .au-log-text`)?.textContent.includes(`ran ${l}`), NEW, { timeout: 10000 });
    ok(true, 'the log shows what the run wrote');
    await page.screenshot({ path: `${shots}/pro187-log.png` });

    await press(`[data-hm-key="job-delete-${NEW}"]`);
    await page.waitForSelector(`.hr-row[data-id="${NEW}"] .hrj-confirm`);
    await page.keyboard.press('Tab');
    ok(await page.evaluate(() => document.activeElement?.textContent === 'Delete job'), 'Tab goes from Cancel to Delete job');
    await page.keyboard.press('Enter');
    await page.waitForSelector(`.hr-row[data-id="${NEW}"]`, { state: 'detached', timeout: 10000 });
    ok(!(await list()).some((a) => a.label === NEW), 'the plist is gone');
    ok((await group.locator('.hr-row[data-id="local.example.stray-job"]').count()) === 1, 'the other job is still listed');
    ok(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  } catch (e) {
    const snap = await page.evaluate(() => `url=${location.pathname} dialogs=${document.querySelectorAll('dialog[open]').length} active=${document.activeElement?.outerHTML?.slice(0, 120)}`).catch(() => '?');
    throw new Error(`${e.message} [last passed: ${last}] [page: ${snap}] [errors: ${errors.join(' | ')}]`);
  }
}
