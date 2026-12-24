// AGE430, AGE576: an answered card leaves and a bottom message offers Undo for 10 s before anything is written; Undo and
// Cmd+Z write nothing, close writes at once, leaving the page keeps the answer. One line per waiting answer.
//   D=$(mktemp -d); node dashboard/e2e/ticket-asks-fixture.js $D
//   CH_HOME=$D PORT=3171 node serve.js &
//   playwright-cli open http://127.0.0.1:3171/dashboard/home
//   playwright-cli run-code --filename=dashboard/e2e/answer-undo.e2e.js    (throws on failure; screenshots to /tmp)
async (page) => {
  const ok = (cond, msg) => { if (!cond) throw new Error(`answer-undo e2e: ${msg}`); };
  const base = page.url().split('/dashboard')[0];
  const tmp = '/tmp'; // the folder the screenshots go in (run-code has no process.env)
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`${base}/dashboard/home`);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForTimeout(1800);
  const settle = () => page.waitForTimeout(700);
  const open = async (id) => {
    await page.evaluate(async (i) => { (await import('/dashboard/js/ticket-id-button.js')).openTicket(i); }, id);
    await settle();
  };
  const disk = async (id) => page.evaluate(async (i) => {
    const doc = await (await fetch('/tasks.json', { cache: 'no-store' })).json();
    const t = doc.sections.flatMap(s => s.tasks).find(x => x.id === i);
    return t ? { asks: (t.asks || []).map(a => ({ state: a.state, answer: a.answer })), checked: (t.checks || []).filter(c => c.checked).length, resolved: (t.resolvedAsks || []).length } : null;
  }, id);
  const lines = () => page.locator('#answerToasts .answer-toast:not(.answer-toast-leaving)');
  const card = () => page.locator('#tdBody .td-ask-list [data-ask="BAK301#1"]');
  const optionB = () => card().locator('.rp-ask-option[data-option="B"]');
  const active = () => page.evaluate(() => ({ body: document.activeElement === document.body, cls: document.activeElement?.className || '', option: document.activeElement?.dataset.option || '' }));

  // 1. Press an option: the card leaves, the message says "Saved: B: Square" with Undo and close, and nothing is written.
  await open('BAK301');
  await optionB().click();
  await settle();
  ok(await card().count() === 0, 'the card left');
  ok(await lines().count() === 1 && (await lines().innerText()).includes('Saved: B: Square'), 'the message says what was saved');
  ok((await disk('BAK301')).asks[0].state === 'open', 'nothing written while it waits');
  ok(!(await active()).body, 'focus did not fall to the page body');
  const onTop = await page.evaluate(() => {
    const r = document.querySelector('.answer-toast-undo').getBoundingClientRect();
    return !!document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('.answer-toast-undo');
  });
  ok(onTop, 'the message draws above the ticket window');
  await page.screenshot({ path: `${tmp}/age576-toast.png` });

  // 2. Tab reaches Undo, then close; Undo brings the card back and focuses it.
  let reached = false;
  for (let i = 0; i < 120 && !reached; i++) {
    await page.keyboard.press('Tab');
    reached = (await active()).cls.includes('answer-toast-undo');
  }
  ok(reached, 'Tab reaches Undo');
  await page.keyboard.press('Tab');
  ok((await active()).cls.includes('answer-toast-close'), 'and then the close button');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Enter');
  await settle();
  ok(await lines().count() === 0 && await optionB().count() === 1, 'Undo brings the card back with its options');
  ok((await active()).option !== '', `focus is on the returned card: ${JSON.stringify(await active())}`);
  ok((await disk('BAK301')).asks[0].state === 'open', 'Undo wrote nothing');

  // 3. Press again, Cmd+Z: back, nothing written even after the window.
  await optionB().click();
  await settle();
  await page.keyboard.press('Meta+z');
  await settle();
  ok(await lines().count() === 0 && await optionB().count() === 1, 'Cmd+Z undoes it');
  await page.waitForTimeout(11000);
  ok((await disk('BAK301')).asks[0].state === 'open', 'Cmd+Z wrote nothing');

  // 4. Two answers wait at once, a line each; close writes one now and keeps the other waiting.
  await optionB().click();
  await settle();
  await page.keyboard.press('Escape');
  await settle();
  await open('BAK304');
  await page.locator('#tdBody [data-interpret="ok"]').click();
  await settle();
  ok(await lines().count() === 2 && (await lines().nth(1).innerText()).includes('Saved: OK'), 'two answers, two lines');
  await lines().first().locator('.answer-toast-close').click();
  await page.waitForTimeout(1500);
  const saved = await disk('BAK301');
  ok(saved.asks[0].state === 'answered' && /^B/.test(saved.asks[0].answer), `close keeps the answer and writes it: ${JSON.stringify(saved)}`);
  ok(await lines().count() === 1 && (await disk('BAK304')).resolved === 0, 'the other one still waits');
  ok(!(await page.locator('body').innerText()).includes('Answered: decision saved'), 'no second message stacks on the first');
  // 5. Left alone, the message goes after 10 s and the answer is written.
  await page.waitForTimeout(11000);
  ok(await lines().count() === 0 && (await disk('BAK304')).resolved === 1, 'written after the window');
  await page.keyboard.press('Escape');
  await settle();

  // 6. Tick all: the button waits in place; Undo writes nothing.
  await open('BAK307');
  const tickAll = page.locator('#tdBody .td-review-tick-all');
  await tickAll.click();
  await settle();
  ok((await tickAll.getAttribute('aria-disabled')) === 'true' && (await lines().innerText()).includes('Saved: Marked reviewed'), 'Tick all waits with the same message');
  await lines().locator('.answer-toast-undo').click();
  await settle();
  ok((await tickAll.getAttribute('aria-disabled')) === 'false' && (await disk('BAK307')).checked === 0, 'Undo ticks nothing');
  await page.keyboard.press('Escape');
  await settle();

  // 7. Lanes: the card leaves For you and Undo brings it back. Answer with the window closed, then Undo: it stays closed.
  const lane = () => page.locator('#homePanel [data-ask="BAK306#1"]');
  await page.goto(`${base}/dashboard/home/lanes`);
  await page.waitForTimeout(1800);
  await lane().first().locator('.rp-ask-option[data-option="A"]').click();
  await settle();
  ok(await lane().count() === 0, 'the card left Lanes');
  ok(!(await active()).body, 'focus did not fall to the page body');
  await lines().locator('.answer-toast-undo').click();
  await settle();
  ok(await lane().count() === 1, 'Undo brings it back in Lanes');
  await open('BAK303');
  await page.locator('#tdBody .td-ask-list .rp-ask-option[data-option="A"]').click();
  await settle();
  await page.keyboard.press('Escape');
  await settle();
  await lines().locator('.answer-toast-undo').click();
  await settle();
  ok(await page.evaluate(() => getComputedStyle(document.getElementById('taskDetailOverlay')).display === 'none'), 'Undo does not reopen a closed window');

  // 8. Answer then leave at once: the answer is not lost.
  await open('BAK303');
  await page.locator('#tdBody .td-ask-list .rp-ask-option[data-option="A"]').click();
  await settle();
  ok(await lines().count() === 1, 'BAK303 waits');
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
