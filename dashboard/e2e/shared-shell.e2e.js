// PRO171: Search and commands, Add note, usage and the running strip on every main page, built once.
//   D=$(mktemp -d); node dashboard/e2e/home-memory-fixture.js $D
//   CH_HOME=$D PORT=3181 node serve.js &
//   playwright-cli open http://127.0.0.1:3181/dashboard/
//   playwright-cli run-code --filename=dashboard/e2e/shared-shell.e2e.js    (throws on failure)
async (page) => {
  const ok = (cond, msg) => { if (!cond) throw new Error(`shared-shell e2e: ${msg}`); };
  const base = page.url().split('/dashboard')[0];
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setViewportSize({ width: 1440, height: 900 });
  // Leaving Tasks while a save is pending asks "leave the page?"; wait for the autosave instead of answering the dialog.
  const go = async (url) => {
    await page.evaluate(async () => {
      const { taskState } = await import('/dashboard/js/tasks-main.js');
      for (let i = 0; i < 80 && taskState.hasChanges; i++) await new Promise(r => setTimeout(r, 100));
    }).catch(() => {});
    await page.goto(url);
  };
  await go(`${base}/dashboard/home`);
  await page.evaluate(() => localStorage.clear());

  const pages = [['home/overview?hproject=bakery', 'Home'], ['tasks', 'Tasks'], ['checks', 'Checks'], ['metrics', 'Metrics'], ['projects', 'Projects'], ['settings', 'Settings']];
  for (const [path, name] of pages) {
    await go(`${base}/dashboard/${path}`);
    await page.locator('#appTools .hm-pal-trigger').waitFor();
    // One of each, in the header and above #status, never repeated by Home.
    for (const [sel, what] of [['.hm-pal-trigger', 'search button'], ['.hn-btn', 'Add note button'], ['.hu-chip', 'usage chip'], ['.hm-run-trigger', 'running item']]) {
      await page.locator(sel).first().waitFor();
      ok(await page.locator(sel).count() === 1, `${name}: exactly one ${what} (${await page.locator(sel).count()})`);
    }
    ok(await page.locator('#appTools .hn-btn').innerText().then(t => /Add note/.test(t)), `${name}: Add note label`);
    ok(await page.locator('#appStrip .hm-run-trigger').count() === 1, `${name}: running strip in the shell`);
    // The strip sits at the bottom, under the page and above the status toast.
    const box = await page.locator('#appStrip').boundingBox();
    ok(box && Math.abs(box.y + box.height - 900) < 2, `${name}: strip at the bottom (${JSON.stringify(box)})`);
    // Cmd+K / Ctrl+K opens the palette; Esc closes it.
    await page.locator('body').click({ position: { x: 5, y: 5 } });
    const palOpen = () => page.evaluate(() => document.querySelector('.hm-pal-trigger')?.getAttribute('aria-expanded') === 'true' && !!document.querySelector('.hm-pal-layer') && getComputedStyle(document.querySelector('.hm-pal-layer')).visibility !== 'hidden');
    ok(!(await palOpen()), `${name}: palette closed to begin with`);
    await page.keyboard.press('Control+k');
    await page.waitForFunction(() => document.querySelector('.hm-pal-trigger')?.getAttribute('aria-expanded') === 'true', null, { timeout: 3000 }).catch(() => {});
    ok(await palOpen(), `${name}: Ctrl+K opens the palette`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(400);
    ok(!(await palOpen()), `${name}: Esc closes the palette`);
  }

  // The tools do not change the header's height from page to page (Tasks has its own extra row of toggles).
  const headerH = async (path) => { await go(`${base}/dashboard/${path}`); await page.locator('#appTools .hm-pal-trigger').waitFor(); return page.evaluate(() => Math.round(document.querySelector('header').getBoundingClientRect().height)); };
  const hChecks = await headerH('checks'); const hMetrics = await headerH('metrics'); const hHome = await headerH('home/overview?hproject=bakery');
  ok(hChecks === hMetrics && hMetrics === hHome, `header height Checks ${hChecks}, Metrics ${hMetrics}, Home ${hHome}`);

  // n on Tasks is a new ticket, not a note.
  await go(`${base}/dashboard/tasks`);
  await page.locator('#appTools .hn-btn').waitFor();
  await page.waitForFunction(() => document.querySelectorAll('.task-card, .list-row, tr').length > 0, null, { timeout: 8000 }).catch(() => {});
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('n');
  await page.waitForTimeout(400);
  ok(await page.evaluate(() => document.getElementById('taskCreateOverlay')?.classList.contains('visible') === true), 'n on Tasks opens the new ticket window');
  ok(await page.evaluate(() => document.querySelector('.hn-box')?.hidden !== false), 'n on Tasks does not open the note box');
  await page.keyboard.press('Escape');

  // Add note on Tasks saves a note that says it came from Tasks (button and the n key on Checks).
  await go(`${base}/dashboard/checks`);
  await page.locator('#appTools .hn-btn').waitFor();
  await page.waitForFunction(() => !!document.querySelector('.hn-btn'));
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('n');
  await page.locator('.hn-box.hn-open textarea').waitFor();
  ok(await page.evaluate(() => document.activeElement?.tagName === 'TEXTAREA'), 'n on Checks focuses the note box');
  await page.keyboard.press('Escape');
  await go(`${base}/dashboard/tasks`);
  await page.locator('#appTools .hn-btn').click();
  await page.locator('.hn-box.hn-open textarea').waitFor();
  await page.locator('.hn-box textarea').fill('Shared bar note from Tasks');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => /Noted as/.test(document.getElementById('status')?.textContent || ''), null, { timeout: 8000 });
  await go(`${base}/dashboard/home/overview?hproject=bakery`);
  await page.locator('[data-hm-key="insp-notes"]').click();
  await page.waitForFunction(() => [...document.querySelectorAll('.hn-item')].some(li => li.textContent.includes('Shared bar note from Tasks') && li.querySelector('.hn-from')?.textContent === 'from Tasks'), null, { timeout: 8000 });

  // The palette moves to Home when it runs a Home thing from another page.
  await go(`${base}/dashboard/metrics`);
  await page.locator('#appTools .hm-pal-trigger').click();
  await page.locator('.hm-pal-input').fill('Lanes');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.getElementById('homePanel').classList.contains('active'));
  ok(errors.length === 0, `page errors: ${errors.join('; ')}`);
}
