// PRO208 (kind clip-unplayable-on-card): a clip on an ask card and on a check plays in the real page: press play, time advances.
//   D=$(mktemp -d); node dashboard/e2e/clip-play-fixture.js $D [<a real .wav>]
//   CH_HOME=$D PORT=3208 node serve.js &
//   playwright-cli open http://localhost:3208/dashboard/home/lanes
//   playwright-cli run-code --filename=dashboard/e2e/clip-plays.e2e.js    (throws on failure)
async (page) => {
  const ok = (cond, msg) => { if (!cond) throw new Error(`clip-plays e2e: ${msg}`); };
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setViewportSize({ width: 1100, height: 900 });
  await page.goto(page.url().split('/dashboard')[0] + '/dashboard/home/lanes');
  await page.locator('audio.ce-audio').first().waitFor({ state: 'attached' });
  const fold = page.locator('.rp-chip-toggle', { hasText: '/1 checked' }).first(); // the check's player sits behind its fold
  if ((await fold.getAttribute('aria-expanded')) !== 'true') await fold.click();
  await page.locator('audio.ce-audio').nth(1).waitFor({ state: 'attached' });
  const n = await page.locator('audio.ce-audio').count();
  ok(n >= 2, `an ask card and a check each show a player (found ${n})`);
  for (let i = 0; i < n; i++) {
    const a = page.locator('audio.ce-audio').nth(i);
    await a.scrollIntoViewIfNeeded();
    const where = await a.getAttribute('aria-label');
    const info = await a.evaluate(el => new Promise((resolve) => {
      const done = (extra) => resolve({ err: el.error && el.error.code, src: el.currentSrc, ...extra });
      el.addEventListener('error', () => done({}));
      const go = () => el.play().then(() => setTimeout(() => done({ t: el.currentTime, dur: el.duration, paused: el.paused }), 1200), (e) => done({ playErr: String(e) }));
      if (el.readyState >= 1) go(); else { el.addEventListener('loadedmetadata', go, { once: true }); el.load(); }
    }));
    ok(!info.err && !info.playErr, `${where}: error ${info.err || info.playErr} on ${info.src}`);
    ok(info.dur > 1, `${where}: duration ${info.dur}`);
    ok(info.t > 0.5 && !info.paused, `${where}: time did not advance (t=${info.t})`);
    await a.evaluate(el => el.pause());
  }
  // A clip the browser cannot play says so and offers the file.
  await page.evaluate(() => { const a = document.querySelector('audio.ce-audio'); a.src = '/evidence/missing.wav'; a.load(); });
  await page.locator('.ce-audio-fail a').first().waitFor();
  ok((await page.locator('.ce-audio-fail a').first().getAttribute('href')) !== null, 'the fallback links the file');
  ok(errors.length === 0, `page errors: ${errors}`);
}
