// PRO218: a pasted image on an ask's answer box shows as a thumbnail, is saved with the answer, lands in the ticket's notes and
// shows on the resolved question.
//   D=$(mktemp -d); node dashboard/e2e/ticket-asks-fixture.js $D
//   CH_HOME=$D PORT=3172 node serve.js &
//   playwright-cli open http://127.0.0.1:3172/dashboard/home
//   playwright-cli run-code --filename=dashboard/e2e/ask-answer-images.e2e.js    (throws on failure; screenshot to /tmp)
async (page) => {
  const ok = (cond, msg) => { if (!cond) throw new Error(`ask-answer-images e2e: ${msg}`); };
  const base = page.url().split('/dashboard')[0];
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`${base}/dashboard/home`);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForTimeout(1800);
  await page.evaluate(async () => { (await import('/dashboard/js/ticket-id-button.js')).openTicket('BAK301'); });
  await page.waitForTimeout(500);
  await page.locator('#tdBody .rp-btn', { hasText: 'Other answer' }).first().click();
  const box = page.locator('#tdBody .rp-ask-input');
  await box.fill('the outline is cut off');
  // Paste a real png (drawn on a canvas) through a clipboard event.
  await box.evaluate(async (el) => {
    const c = document.createElement('canvas');
    c.width = 160; c.height = 100;
    const g = c.getContext('2d');
    g.fillStyle = '#3a7'; g.fillRect(0, 0, 160, 100); g.fillStyle = '#fff'; g.fillRect(20, 20, 120, 60);
    const blob = await new Promise(r => c.toBlob(r, 'image/png'));
    const dt = new DataTransfer();
    dt.items.add(new File([blob], 'shot.png', { type: 'image/png' }));
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  await page.waitForTimeout(300);
  ok(await page.locator('#tdBody .rp-ask-answer .td-note-thumb img').count() === 1, 'the pasted image shows as a thumbnail');
  await page.screenshot({ path: '/tmp/pro218-staged.png' });
  await box.press('Enter');
  await page.waitForTimeout(11500); // the 10 s Undo window
  const disk = await page.evaluate(async () => {
    const doc = await (await fetch('/tasks.json', { cache: 'no-store' })).json();
    const t = doc.sections.flatMap(s => s.tasks).find(x => x.id === 'BAK301');
    return { ask: t.asks[0], notes: t.notes || [] };
  });
  ok(disk.ask.state === 'answered' && /cut off/.test(disk.ask.answer), 'the answer is saved');
  ok(disk.ask.answerImages?.length === 1 && /^BAK301\/[0-9a-f]{16}\.png$/.test(disk.ask.answerImages[0]), 'the ask keeps the image path');
  ok(disk.notes.some(n => n.images?.[0] === disk.ask.answerImages[0]), 'the ticket notes carry the image');
  const status = await page.evaluate(async (rel) => (await fetch('/attachments/' + rel)).status, disk.ask.answerImages[0]);
  ok(status === 200, 'the image file is served');
  ok(errors.length === 0, `no page errors: ${errors.join('; ')}`);
}
