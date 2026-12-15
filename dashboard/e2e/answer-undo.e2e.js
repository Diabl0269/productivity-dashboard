// AGE430: an answer waits ~7 s with an Undo before it is written; Undo and Cmd+Z write nothing; a reload keeps it.
//   D=$(mktemp -d); node dashboard/e2e/ticket-asks-fixture.js $D
//   CH_HOME=$D PORT=3171 node serve.js &
//   playwright-cli open http://127.0.0.1:3171/dashboard/home
//   playwright-cli run-code --filename=dashboard/e2e/answer-undo.e2e.js    (throws on failure; screenshots to $TMPDIR)
async (page) => {
  const ok = (cond, msg) => { if (!cond) throw new Error(`answer-undo e2e: ${msg}`); };
  const base = page.url().split('/dashboard')[0];
  const tmp = '/tmp'; // the folder the two screenshots go in (run-code has no process.env)
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`${base}/dashboard/home`);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForTimeout(1800);
  const settle = () => page.waitForTimeout(500);
  const open = async (id) => {
    await page.evaluate(async (i) => { (await import('/dashboard/js/ticket-id-button.js')).openTicket(i); }, id);
    await settle();
  };
  const disk = async (id) => page.evaluate(async (i) => {
    const doc = await (await fetch('/tasks.json', { cache: 'no-store' })).json();
    const t = doc.sections.flatMap(s => s.tasks).find(x => x.id === i);
    return t ? { asks: (t.asks || []).map(a => ({ state: a.state, answer: a.answer })), description: t.description, notes: (t.reviewNotes || []).length, resolved: (t.resolvedAsks || []).length } : null;
  }, id);
  const pend = () => page.locator('#tdBody .rp-ask-pending');
  const optionB = () => page.locator('#tdBody .rp-ask-option[data-option="B"]');

  // 1. Press an option: the card turns grey, says "Saved: B: Square", has Undo, and nothing is written yet.
  await open('BAK301');
  await optionB().click();
  await settle();
  ok(await pend().count() === 1, 'the card is grey after the click');
  ok((await pend().innerText()).includes('Saved: B: Square'), 'it says what was saved');
  ok(await pend().locator('button', { hasText: 'Undo' }).count() === 1 && await pend().locator('.rp-ask-option').count() === 0, 'Undo replaces the buttons');
  ok((await disk('BAK301')).asks[0].state === 'open', 'nothing written while it waits');
  await page.screenshot({ path: `${tmp}/age430-pending.png` });

  // 7. Tab reaches the Undo button.
  let reached = false;
  await page.locator('#tdBody .rp-ask-pending .rp-id').first().focus();
  for (let i = 0; i < 6 && !reached; i++) {
    reached = await page.evaluate(() => document.activeElement?.classList.contains('rp-ask-undo'));
    if (!reached) await page.keyboard.press('Tab');
  }
  ok(reached, 'Tab reaches the Undo button');
  ok(await pend().count() === 1, 'still waiting after Tab');

  // 2. Undo: the card is back with its options; the ticket on disk is unchanged.
  await pend().locator('button', { hasText: 'Undo' }).click();
  await settle();
  ok(await pend().count() === 0 && await optionB().count() === 1, 'Undo brings the card back with its options');
  ok((await disk('BAK301')).asks[0].state === 'open', 'Undo wrote nothing');
  await page.screenshot({ path: `${tmp}/age430-undone.png` });

  // 3. Press again, Cmd+Z: back, nothing written.
  await optionB().click();
  await settle();
  ok(await pend().count() === 1, 'grey again');
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('Meta+z');
  await settle();
  ok(await pend().count() === 0 && await optionB().count() === 1, 'Cmd+Z undoes it');
  await page.waitForTimeout(8000);
  ok((await disk('BAK301')).asks[0].state === 'open', 'Cmd+Z wrote nothing, even after the window');

  // 4. Press again and wait: the card goes and the answer is on disk.
  await optionB().click();
  await settle();
  await page.waitForTimeout(8000);
  ok(await page.locator('#tdBody .td-ask-list').count() === 0, 'the card is gone after the window');
  const saved = await disk('BAK301');
  ok(saved.asks[0].state === 'answered' && /^B/.test(saved.asks[0].answer), `the answer is on disk: ${JSON.stringify(saved)}`);
  await page.keyboard.press('Escape');
  await settle();

  // 5. Interpretation OK: grey, waits, then saved.
  await open('BAK304');
  await page.locator('#tdBody [data-interpret="ok"]').click();
  await settle();
  ok(await pend().count() === 1 && (await pend().innerText()).includes('Saved: OK'), 'the interpretation card is grey with Saved: OK');
  ok((await disk('BAK304')).resolved === 0, 'interpretation not written while it waits');
  await page.waitForTimeout(8000);
  ok((await disk('BAK304')).resolved === 1, 'interpretation saved after the window');
  await page.keyboard.press('Escape');
  await settle();

  // 6. Answer then reload at once: the answer is not lost.
  await page.goto(`${base}/dashboard/home`);
  await page.waitForTimeout(1800);
  await open('BAK303');
  await page.locator('#tdBody .rp-ask-option[data-option="A"]').click();
  await settle();
  ok(await pend().count() === 1, 'BAK303 is grey');
  // Leaving the page commits the held answer and starts the save at once. A real reload with unsaved changes opens the
  // browser's leave prompt, which run-code cannot answer, so fire the same pagehide the browser does, give the save a
  // moment, then reload.
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await page.waitForTimeout(1200);
  await page.reload();
  await page.waitForTimeout(2000);
  const after = await disk('BAK303');
  ok(after.asks[0].state === 'answered' && /^A/.test(after.asks[0].answer), `the answer survived the reload: ${JSON.stringify(after)}`);
  ok(errors.length === 0, `no page errors: ${errors.join(' | ')}`);
  return 'answer-undo e2e: OK';
}
