// AGE329: answering a pick card on the Plan page ticks the "Comment your pick" check, not a build check on the same board.
//   D=$(mktemp -d); node dashboard/e2e/pick-card-fixture.js $D
//   CH_HOME=$D PORT=3147 node serve.js &
//   playwright-cli open http://127.0.0.1:3147/dashboard/home/lanes
//   playwright-cli run-code --filename=dashboard/e2e/pick-card.e2e.js    (throws on failure)
async (page) => {
  const ok = (cond, msg) => { if (!cond) throw new Error(`pick-card e2e: ${msg}`); };
  await page.goto('http://127.0.0.1:3147/dashboard/home/lanes');
  const card = page.locator('.rp-for-you [data-ask="PICK-ASK#W"]');
  await card.getByRole('button', { name: 'Answer', exact: true }).click();
  await card.locator('textarea, input[type=text]').first().fill('A');
  await page.keyboard.press('Enter');
  await card.waitFor({ state: 'detached' });
  // The review card counts the ticked pick check; the build check that only links the board stays open.
  await page.locator('.rp-for-you').getByText('1/2 checked').waitFor();
  ok((await card.count()) === 0, 'the answered card is gone');
  return 'ok';
}
