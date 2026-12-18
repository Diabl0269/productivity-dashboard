// PRO200: what each screen loads (bytes over the wire and decoded), how long the ticket JSON takes to parse,
// and the page's JS heap after a forced GC. Not a pass/fail test: it prints one line per screen, so a run
// before and after a loading change can be compared on the same copy of a tracker.
//   CH_HOME=<copy of a tracker> PORT=3149 node serve.js &        (stop it by its pid when done)
//   playwright-cli open http://127.0.0.1:3149/dashboard/
//   LOAD_TICKET=<a long ticket id> playwright-cli run-code --filename=dashboard/e2e/load-numbers.e2e.js
// run-code has no process.env: the ticket id is read from the page's ?load_ticket= when given, else the
// first ticket the board shows.
async (page) => {
  const origin = page.url().match(/^https?:\/\/[^/]+/)[0];
  const wanted = (page.url().match(/[?&]load_ticket=([^&#]+)/) || [])[1] || null;
  const cdp = await page.context().newCDPSession(page);
  const TICKET_URL = /\/(tasks\.json|api\/tickets|api\/tasks\/changes)(\?|$)/;
  const out = [];
  async function measure(name, path, after) {
    const seen = [];
    const onResp = async (r) => {
      if (!TICKET_URL.test(r.url())) return;
      try {
        const body = await r.body();
        const enc = Number((await r.allHeaders())['content-length'] || 0);
        seen.push({ url: r.url().replace(origin, ''), decoded: body.length, wire: enc || null, text: body.toString('utf8') });
      } catch { /* aborted */ }
    };
    page.on('response', onResp);
    const t0 = Date.now();
    await page.goto(`${origin}${path}`);
    await page.waitForLoadState('networkidle');
    if (after) await after();
    await page.waitForTimeout(1500);
    const ready = Date.now() - t0;
    page.off('response', onResp);
    let parseMs = 0;
    for (const s of seen) parseMs += await page.evaluate((t) => { const a = performance.now(); JSON.parse(t); return performance.now() - a; }, s.text);
    await cdp.send('HeapProfiler.collectGarbage');
    const heap = await cdp.send('Runtime.getHeapUsage');
    const decoded = seen.reduce((n, s) => n + s.decoded, 0);
    const line = `${name}: requests=${seen.length} decodedKB=${(decoded / 1024).toFixed(0)} parseMs=${parseMs.toFixed(1)} heapMB=${(heap.usedSize / 1048576).toFixed(1)} settledMs=${ready} [${seen.map(s => s.url.split('?')[0] + (s.url.includes('?') ? '?' + s.url.split('?')[1].slice(0, 30) : '') + ' ' + (s.decoded / 1024).toFixed(0) + 'KB').join(', ')}]`;
    out.push(line);
  }
  await measure('home-overview', '/dashboard/home/overview');
  await measure('home-lanes', '/dashboard/home/lanes');
  await measure('board', '/dashboard/tasks/board');
  await measure('list', '/dashboard/tasks/list');
  let id = wanted;
  if (!id) id = await page.evaluate(() => document.querySelector('[data-task-id]')?.getAttribute('data-task-id'));
  await measure(`ticket-window ${id}`, `/dashboard/tasks/${encodeURIComponent(id)}`, async () => {
    await page.locator('.td-tabs').first().waitFor({ timeout: 10000 }).catch(() => {});
  });
  return out.join('\n');
}
