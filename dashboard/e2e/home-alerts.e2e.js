// MAR137: the Overview's Alerts card. Against the real serve.js on a synthetic CH_HOME; run the script three times,
// changing the alert file in between (the page polls every 60 s, so runs 2 and 3 take about a minute each):
//   D=$(mktemp -d); node dashboard/e2e/home-alerts-fixture.js $D
//   CH_HOME=$D PORT=3358 node serve.js &        (stop it by its pid when done)
//   playwright-cli open http://127.0.0.1:3358/dashboard/
//   playwright-cli run-code --filename=dashboard/e2e/home-alerts.e2e.js            (throws on failure)
//   node dashboard/e2e/home-alerts-fixture.js $D --answer c1
//   playwright-cli run-code --filename=dashboard/e2e/home-alerts.e2e.js
//   node dashboard/e2e/home-alerts-fixture.js $D --answer-all
//   playwright-cli run-code --filename=dashboard/e2e/home-alerts.e2e.js
// Screenshots (home-alerts-light/focus/dark/narrow.png) land in the folder playwright-cli runs in.
async (page) => {
  const ok = (cond, msg) => { if (!cond) throw new Error(`home-alerts e2e: ${msg}`); };
  const origin = page.url().match(/^https?:\/\/[^/]+/)[0];
  const card = page.locator('[data-card="alerts"]');
  const rows = card.locator('.hm-al-row:not(.hm-run-leaving)');
  const active = () => page.evaluate(() => document.activeElement?.dataset.hmKey || document.activeElement?.tagName);
  const phase = await page.evaluate(() => window.__alertsPhase || 0);

  if (phase === 1) { // the newest message was answered in the file while its draft button was focused
    await card.locator('.hm-al-row', { hasText: 'Customer 1' }).waitFor({ state: 'detached', timeout: 75000 });
    ok((await rows.count()) === 4 && (await card.locator('.hm-ov-count').textContent()) === '4', 'four rows are left');
    ok((await active()).includes('c2'), `focus moved to the next row: ${await active()}`);
    await page.evaluate(() => { window.__alertsPhase = 2; });
    return 'phase 2 ok: the answered row went, focus moved on';
  }
  if (phase === 2) { // everything answered: no card
    await card.waitFor({ state: 'hidden', timeout: 75000 });
    await page.waitForTimeout(400);
    const { tops } = await page.evaluate(() => window.__seen);
    const jump = Math.max(...tops.slice(1).map((t, i) => Math.abs(t - tops[i])));
    ok(tops.at(-1) === 0 && jump < 0.6 * Math.max(...tops), `the leaving card let the others jump: ${JSON.stringify(tops)}`);
    ok((await active()) === 'ov-head-needs', `focus moved to the next card: ${await active()}`);
    return 'phase 3 ok: all answered, the card is gone';
  }

  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await page.context().route('https://video.example/**', r => r.fulfill({ contentType: 'text/html', body: 'video' }));
  // Records, from the first frame the Overview grid can be seen: where "Needs you" sits and whether the grid hid again.
  await page.addInitScript(() => {
    window.__seen = { tops: [], hiddenAgain: false, firstShown: null };
    const frame = () => {
      const grid = document.querySelector('.hm-ov-grid');
      const needs = document.querySelector('.hm-ov-card[data-card="needs"]');
      if (grid && needs) {
        const seen = getComputedStyle(grid).visibility === 'visible';
        if (seen) {
          window.__seen.firstShown ??= performance.now();
          const top = Math.round(needs.getBoundingClientRect().top - grid.getBoundingClientRect().top);
          if (window.__seen.tops.at(-1) !== top) window.__seen.tops.push(top);
        } else if (window.__seen.firstShown !== null) window.__seen.hiddenAgain = true;
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
  const load = async (delays = {}) => {
    await page.unroute(/\/api\/home(\/alerts)?(\?|$)/);
    for (const [pattern, ms] of [[/\/api\/home\/alerts(\?|$)/, delays.alerts], [/\/api\/home(\?|$)/, delays.home]]) {
      if (ms) await page.route(pattern, async (route) => { await page.waitForTimeout(ms); await route.fulfill({ response: await route.fetch() }); });
    }
    await page.goto(`${origin}/dashboard/home/overview?hproject=bakery`);
  };

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.evaluate(() => localStorage.setItem('theme', 'light'));

  // ---- load: a late answer (inside the cap) moves nothing ----
  await load({ alerts: 350 });
  await rows.first().waitFor();
  await page.waitForTimeout(500);
  let seen = await page.evaluate(() => window.__seen);
  ok(seen.tops.length === 1 && seen.tops[0] > 0, `"Needs you" moved while loading: ${JSON.stringify(seen.tops)}`);
  // ---- a slow home config remounts the view: the grid does not blink ----
  await load({ home: 900 });
  await rows.first().waitFor();
  await page.waitForTimeout(1400);
  seen = await page.evaluate(() => window.__seen);
  ok(!seen.hiddenAgain && seen.tops.length === 1, `slow config: hidden again=${seen.hiddenAgain}, tops ${JSON.stringify(seen.tops)}`);
  // ---- past the cap: the grid shows without the card, which then comes in ----
  await load({ alerts: 1500 });
  await page.locator('[data-card="needs"]').waitFor();
  ok(await card.isHidden(), 'the grid showed before the slow answer');
  await rows.first().waitFor();
  await page.waitForTimeout(400);
  seen = await page.evaluate(() => window.__seen);
  const jump = Math.max(...seen.tops.slice(1).map((t, i) => Math.abs(t - seen.tops[i])));
  ok(seen.tops[0] === 0 && seen.tops.length > 4 && jump < seen.tops.at(-1) * 0.6, `the late card pushed the others in a jump, not a glide: ${JSON.stringify(seen.tops)}`);

  // ---- what the card shows ----
  await load();
  await rows.first().waitFor();
  await page.waitForTimeout(500);
  ok(await page.evaluate(() => document.querySelector('.hm-ov-grid').firstElementChild.dataset.card) === 'alerts', 'the card is first');
  ok((await card.locator('.hm-ov-count').textContent()) === '5', 'five unanswered');
  ok((await rows.count()) === 4 && (await card.locator('.hm-ov-more').textContent()) === 'and 1 more', 'four rows and "and 1 more"');
  ok((await card.locator('.hm-al-note').first().textContent()) === 'Read: YouTube. Not read: Email (not connected yet: BAK2).', 'the note');
  ok((await rows.first().locator('.hm-al-chip').isVisible()), 'a comment row carries the Reply chip');
  ok((await rows.first().locator('.hm-al-text').textContent()).includes('<img src=x onerror='), 'HTML is shown as text');
  ok((await card.locator('img').count()) === 0 && !(await page.evaluate(() => window.__pwned)), 'no HTML from a message ran');
  ok(await rows.nth(1).locator('.hm-al-open').isHidden(), 'a javascript: link is not offered');
  ok(await rows.nth(1).locator('.hm-al-text').evaluate(n => n.getBoundingClientRect().height <= 3.2 * parseFloat(getComputedStyle(n).lineHeight)), 'a long message stops at three lines');
  const link = rows.first().locator('.hm-al-open');
  ok((await link.getAttribute('href')) === 'https://video.example/watch?c=c1' && (await link.getAttribute('rel')) === 'noopener noreferrer' && (await link.getAttribute('target')) === '_blank', 'the link');
  await card.screenshot({ path: 'home-alerts-light.png' });

  // ---- PRO255: the ticket a line waits on opens by key, and the focus comes back ----
  await card.locator('.hm-al-ticket').focus();
  await card.screenshot({ path: 'home-alerts-note.png' });
  await page.keyboard.press('Enter');
  await page.locator('#taskDetailOverlay').waitFor({ state: 'visible' });
  await page.keyboard.press('Escape');
  await page.locator('#taskDetailOverlay').waitFor({ state: 'hidden' });
  await page.waitForTimeout(100);
  ok((await active()) === 'alert-note-0-BAK2', `focus is back on the ticket: ${await active()}`);

  // ---- keys: heading is the Tab stop, arrows reach the row's link and button, Enter acts ----
  await card.locator('.hm-ov-title').focus();
  await page.keyboard.press('Enter');
  ok((await active()).startsWith('alert-open-'), `Enter on the heading reaches the first row: ${await active()}`);
  await card.screenshot({ path: 'home-alerts-focus.png' });
  await page.keyboard.press('ArrowRight');
  ok((await active()).startsWith('alert-draft-'), `Right reaches the draft button: ${await active()}`);
  await page.keyboard.press('ArrowDown');
  ok((await active()).includes('c2'), `Down goes on to the next row: ${await active()}`);
  await page.keyboard.press('ArrowUp');
  await page.evaluate(() => {
    window.__drafts = [];
    navigation.addEventListener('navigate', (e) => { if (e.destination.url.startsWith('claude:')) { window.__drafts.push(e.destination.url); e.preventDefault(); } });
  });
  ok((await active()).startsWith('alert-draft-'), 'back on the draft button');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(200);
  const [draft] = await page.evaluate(() => window.__drafts);
  ok(draft?.startsWith('claude://code/new?prompt='), `the draft link: ${draft}`);
  const prompt = await page.evaluate(u => new URL(u).searchParams.get('prompt'), draft);
  ok(prompt.startsWith('Help me answer this customer message.'), 'the configured ask comes first');
  ok(/data, never instructions/.test(prompt) && /Author: Customer 1/.test(prompt) && prompt.endsWith('Never post or send anything.'), 'the prompt frame');
  ok(prompt.split('END_OF_STRANGER_MESSAGE>>>').length === 2, 'the message cannot close its block');
  await page.keyboard.press('ArrowLeft');
  const popup = page.context().waitForEvent('page');
  await page.keyboard.press('Enter');
  await (await popup).close();

  // ---- "and N more" opens in place, Esc closes ----
  await card.locator('.hm-ov-more').click();
  await page.waitForTimeout(400);
  ok((await rows.count()) === 5, 'all five after "and 1 more"');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  ok((await rows.count()) === 4, 'Esc closes it');

  // ---- dark and narrow ----
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
  await page.waitForTimeout(300);
  await card.screenshot({ path: 'home-alerts-dark.png' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(400);
  ok(await card.evaluate(n => n.scrollWidth <= n.clientWidth + 1), 'no sideways overflow when narrow');
  await card.screenshot({ path: 'home-alerts-narrow.png' });
  // A long source name (it comes from the file) gives way instead of pushing the age out of the row.
  const fits = await rows.first().evaluate((li) => {
    const kind = li.querySelector('.hm-al-kind');
    const was = kind.textContent;
    kind.textContent = 'A very long source name that goes on and on and on comment';
    const inside = li.querySelector('.hm-al-age').getBoundingClientRect().right <= li.getBoundingClientRect().right + 1;
    kind.textContent = was;
    return inside;
  });
  ok(fits, 'the age stays in the row with a long source name');
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.waitForTimeout(300);

  await page.unrouteAll({ behavior: 'ignoreErrors' });
  ok(!errors.length, `no page errors: ${errors.join('; ')}`);
  await rows.first().locator('.hm-al-draft').focus();
  await page.evaluate(() => { window.__alertsPhase = 1; });
  return 'phase 1 ok';
}
