// AGE329: answering a pick card on the Checks page (AGE474) ticks the "Comment your pick" check, not a build check on the same board.
//   D=$(mktemp -d); node dashboard/e2e/pick-card-fixture.js $D
//   CH_HOME=$D PORT=3347 node serve.js &
//   playwright-cli open http://127.0.0.1:3347/dashboard/checks
//   playwright-cli run-code --filename=dashboard/e2e/pick-card.e2e.js    (throws on failure)
async (page) => {
  const ok = (cond, msg) => { if (!cond) throw new Error(`pick-card e2e: ${msg}`); };
  await page.goto('http://127.0.0.1:3347/dashboard/checks');
  await page.evaluate(() => localStorage.setItem('dashboard.layout', 'top'));
  await page.reload();
  const card = page.locator('#checksMain [data-ask="PICK-ASK#W"]');
  await page.locator('#checksMain li[data-ck-id="ask:PICK-ASK#W"] .ck-row-toggle').click();
  await card.getByRole('button', { name: 'Answer', exact: true }).click();
  await card.locator('textarea, input[type=text]').first().fill('A');
  await page.keyboard.press('Enter');
  await card.waitFor({ state: 'detached', timeout: 20000 }); // the Undo hold, then the commit
  // The review row counts the ticked pick check; the build check that only links the board stays open.
  await page.waitForFunction(() => document.querySelector('#checksMain li[data-ck-id="PICK-EPIC"] .ck-row-count')?.textContent === '1/2', null, { timeout: 10000 });
  ok((await card.count()) === 0, 'the answered card is gone');
  return 'ok';
}
