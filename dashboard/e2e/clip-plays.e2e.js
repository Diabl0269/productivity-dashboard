// PRO208 (kind clip-unplayable-on-card): a clip on an ask card and on a check plays in the real page (the Checks page,
// AGE474): press play, time advances.
//   D=$(mktemp -d); node dashboard/e2e/clip-play-fixture.js $D [<a real .wav>]
//   CH_HOME=$D PORT=3208 node serve.js &
//   playwright-cli open http://localhost:3208/dashboard/checks
//   playwright-cli run-code --filename=dashboard/e2e/clip-plays.e2e.js    (throws on failure)
async (page) => {
  const ok = (cond, msg) => { if (!cond) throw new Error(`clip-plays e2e: ${msg}`); };
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setViewportSize({ width: 1100, height: 900 });
  const base = page.url().split('/dashboard')[0];
  await page.goto(`${base}/dashboard/checks`);
  await page.evaluate(() => localStorage.setItem('dashboard.layout', 'top')); // rows: both cards can be open at once
  await page.reload();
  await page.locator('#checksMain [data-ck-bulk="open-all"]').click();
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
      const watch = (left) => { // poll: a loaded machine starts playback late
        if (el.currentTime > 0.5 || left <= 0) done({ t: el.currentTime, dur: el.duration, paused: el.paused });
        else setTimeout(() => watch(left - 100), 100);
      };
      const go = () => el.play().then(() => watch(8000), (e) => done({ playErr: String(e) }));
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
