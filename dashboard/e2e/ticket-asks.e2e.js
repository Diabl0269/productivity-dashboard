// AGE431: a ticket's window shows its open questions as the cards Lanes draws, with the same option buttons.
//   D=$(mktemp -d); node dashboard/e2e/ticket-asks-fixture.js $D
//   CH_HOME=$D PORT=3147 node serve.js &
//   playwright-cli open http://127.0.0.1:3147/dashboard/home
//   playwright-cli run-code --filename=dashboard/e2e/ticket-asks.e2e.js    (throws on failure)
async (page) => {
  const ok = (cond, msg) => { if (!cond) throw new Error(`ticket-asks e2e: ${msg}`); };
  const base = page.url().split('/dashboard')[0];
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`${base}/dashboard/home`);
  await page.evaluate(() => localStorage.clear());
  const settle = () => page.waitForTimeout(700);
  await page.reload();
  await page.waitForTimeout(1800); // the tickets load
  const open = async (id) => {
    await page.evaluate(async (i) => { (await import('/dashboard/js/ticket-id-button.js')).openTicket(i); }, id);
    await settle();
  };
  const cards = () => page.evaluate(() => [...document.querySelectorAll('#tdBody .td-ask-list > li')].map(li => ({
    handle: li.dataset.ask || li.dataset.interpretation, options: [...li.querySelectorAll('.rp-ask-option')].map(b => b.dataset.option),
    text: li.querySelector('.rp-ask-q')?.textContent || '' })));
  const closeWin = async () => { await page.keyboard.press('Escape'); await settle(); };

  // 1. A ticket with a question: the card with both options sits at the top, and its text line is not repeated.
  await open('BAK301');
  let c = await cards();
  ok(c.length === 1 && c[0].handle === 'BAK301#1' && c[0].options.join() === 'A,B', `the ticket shows its question card: ${JSON.stringify(c)}`);
  ok(await page.evaluate(() => !document.querySelector('#tdBody .td-review-line')), 'no duplicate text line for the open ask');
  ok(await page.evaluate(() => document.querySelector('#tdBody .td-review').firstElementChild.classList.contains('td-ask-list')), 'the card is first in the panel');
  // Keyboard: Tab reaches the options (they are buttons), and the text box closes before the window on Esc.
  await page.locator('#tdBody .rp-ask-option[data-option="A"]').focus();
  await page.keyboard.press('Tab');
  ok(await page.evaluate(() => document.activeElement.dataset.option === 'B'), 'Tab moves from option A to option B');
  await page.locator('#tdBody .td-ask-list button', { hasText: 'Other answer' }).click();
  await settle();
  ok(await page.locator('#tdBody .rp-ask-input').count() === 1, 'Other answer opens the text box');
  await page.keyboard.press('Escape');
  await settle();
  ok(await page.locator('#tdBody .rp-ask-input').count() === 0 && await page.locator('#tdBody .td-ask-list').count() === 1, 'Esc closes the text box and keeps the window');
  // 2. Answer: saved on the ticket as on Lanes, and the card leaves.
  await page.locator('#tdBody .rp-ask-option[data-option="B"]').click();
  await settle();
  ok(await page.locator('#tdBody .td-ask-list').count() === 0, 'AGE576: the answered card leaves while it waits');
  ok((await page.locator('#answerToasts .answer-toast').innerText()).includes('Saved: B: Square'), 'and the bottom message says what was saved');
  await page.evaluate(async () => (await import('/dashboard/js/answer-undo.js')).flushAnswers());
  await page.waitForTimeout(1200);
  ok(await page.locator('#tdBody .td-ask-list').count() === 0, 'the card left after the answer');
  const saved = await page.evaluate(async () => {
    const m = await import('/dashboard/js/tasks-main.js');
    const t = Object.values(m.taskState.tasks).flat().find(x => x.taskId === 'BAK301');
    return { state: t.asks[0].state, answer: t.asks[0].answer, decisions: (t.decisions || []).length };
  });
  ok(saved.state === 'answered' && /^B/.test(saved.answer) && saved.decisions > 0, `the answer is saved like on Lanes: ${JSON.stringify(saved)}`);
  await closeWin();

  // 3. An epic shows its children's questions, and BAC305: each is a row of the check list too; the linked one in its check's row.
  await open('BAK302');
  c = await cards();
  ok(c.map(x => x.handle).sort().join() === 'BAK303#1,BAK306#1', `the epic shows its children's questions: ${JSON.stringify(c)}`);
  const list = () => page.evaluate(() => [...document.querySelectorAll('#tdBody .td-check-grid .rp-check-row:not(.rp-check-head):not(.rp-check-general)')].map(r => ({
    question: r.querySelector('.rp-check-q-chip') ? (r.querySelector('[data-ask]')?.dataset.ask || 'answered') : '', box: !!r.querySelector('.rp-check-pass input') })));
  ok(JSON.stringify(await list()) === JSON.stringify([{ question: '', box: true }, { question: 'BAK303#1', box: false }, { question: 'BAK306#1', box: false }]),
    `the check list: a check, the linked question in its check's place, the other question: ${JSON.stringify(await list())}`);
  // Answered in the list: both places clear, the linked row stays counted, Undo brings both back.
  await page.locator('#tdBody .td-check-grid [data-ask="BAK303#1"] .rp-ask-option[data-option="A"]').click();
  await settle();
  ok(await page.locator('#tdBody [data-ask="BAK303#1"]').count() === 0, 'answering in the list clears both cards');
  ok((await list())[1].question === 'answered', 'the linked row says Answered while it waits, with no tick box');
  ok(await page.evaluate(() => document.activeElement !== document.body), 'focus did not fall to the page body');
  await page.locator('#answerToasts .answer-toast-undo').click();
  await settle();
  ok(await page.locator('#tdBody [data-ask="BAK303#1"]').count() === 2, 'Undo brings the question back in both places');
  await closeWin();

  // 4. An interpretation shows as its card.
  await open('BAK304');
  c = await cards();
  ok(c.length === 1 && /BAK304#/.test(c[0].handle), `the interpretation card shows: ${JSON.stringify(c)}`);
  await closeWin();

  // 5. A ticket with nothing open has no card.
  await open('BAK305');
  ok(await page.locator('#tdBody .td-ask-list').count() === 0, 'no card on a ticket with no question');
  await closeWin();

  // BAC305: answered in an epic's check list on Checks (both layouts) and on Lanes, Undo stays on that epic.
  const inList = (root) => page.locator(`${root} .rp-check-q-card [data-ask="BAK303#1"]`);
  const undo = () => page.locator('#answerToasts .answer-toast:not(.answer-toast-leaving) .answer-toast-undo').click();
  const onList = () => page.evaluate(() => !!document.activeElement.closest('.rp-check-q-card [data-ask="BAK303#1"]'));
  for (const layout of ['top', 'side']) {
    await page.goto(`${base}/dashboard/checks`);
    await page.evaluate((l) => { localStorage.clear(); localStorage.setItem('dashboard.layout', l); }, layout);
    await page.reload();
    await page.waitForTimeout(1800);
    const epic = layout === 'top' ? page.locator('#checksMain .ck-row[data-ck-id="BAK302"] .ck-row-toggle') : page.locator('#checksMain .ck-card[data-ck-card="BAK302"]');
    await epic.click();
    await settle();
    await inList('#checksMain').locator('.rp-ask-option[data-option="A"]').click();
    await settle();
    await undo();
    await settle();
    ok(await inList('#checksMain').count() === 1 && await onList(), `${layout}: Undo returns the card to the epic's list, focused`);
    ok(layout === 'top' ? await epic.getAttribute('aria-expanded') === 'true' : await epic.getAttribute('aria-selected') === 'true', `${layout}: the epic is still the open one`);
    ok(await page.locator('#checksMain .ck-row.ck-open[data-ck-id="ask:BAK303#1"]').count() === 0, `${layout}: the question's own row was not opened`);
  }
  await page.goto(`${base}/dashboard/home/lanes`);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForTimeout(2000);
  await page.locator('#homePanel button', { hasText: '1/2 checked' }).click();
  await settle();
  const laneRows = () => page.evaluate(() => {
    const grid = document.querySelector('#homePanel .rp-check-question').parentElement;
    return { boxes: grid.querySelectorAll('.rp-check-pass input').length, rows: grid.querySelectorAll('.rp-check-row:not(.rp-check-head):not(.rp-check-general)').length,
      linked: grid.querySelectorAll('.rp-check-question-question, .rp-check-question-answered').length,
      cards: document.querySelectorAll('#homePanel [data-ask="BAK303#1"]').length };
  });
  const before = await laneRows();
  // 1/2 on the toggle: one ticked box and the linked question; the third row is the question with no check.
  ok(before.boxes === 1 && before.linked === 1 && before.rows === 3 && before.cards === 2, `Lanes draws the counted rows and both cards: ${JSON.stringify(before)}`);
  await inList('#homePanel').locator('.rp-ask-option[data-option="A"]').click();
  await settle();
  const waiting = await laneRows();
  ok(waiting.cards === 0 && waiting.linked === 1, `answering in the list clears the For you card too: ${JSON.stringify(waiting)}`);
  await page.screenshot({ path: '/tmp/age576-lanes-toast.png' });
  await undo();
  await settle();
  ok((await laneRows()).cards === 2 && await onList(), 'Lanes: Undo brings both back, focus in the list');

  // 6. A Home > Overview question row opens the window on the card.
  await page.goto(`${base}/dashboard/home/overview?hproject=bakery`);
  await page.waitForTimeout(1500);
  const row = page.locator('[data-card="needs"] .hm-run-row[data-kind="question"]', { hasText: 'Glass or steel' });
  ok(await row.count() === 1, 'the Overview lists the question');
  await row.locator('.hm-run-title').click();
  await settle();
  const landed = await page.evaluate(() => ({ open: getComputedStyle(document.getElementById('taskDetailOverlay')).display !== 'none',
    onCard: !!document.activeElement.closest('.td-ask-list'), view: document.querySelector('.hm-view:not(.hm-leave)')?.dataset.view }));
  ok(landed.open && landed.onCard && landed.view === 'overview', `the window opens on the question: ${JSON.stringify(landed)}`);
  ok(errors.length === 0, `no page errors: ${errors.join(' | ')}`);
  return 'ticket-asks e2e: OK';
}
