// PRO146, AGE483 (now in inspector.css, on #appMain for every page): under 900 px the right panel is a closable bottom sheet, not a pane stacked under the view.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';

const css = fs.readFileSync(new URL('../../dashboard/styles/inspector.css', import.meta.url), 'utf8');

/** The body of the `@media (max-width: 900px)` block that holds the inspector rules. */
function narrowBlock() {
  const start = css.indexOf('@media (max-width: 900px)', css.indexOf('Narrow screens'));
  assert.ok(start > 0, 'a narrow media block exists');
  let depth = 0;
  for (let i = css.indexOf('{', start); i < css.length; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}' && --depth === 0) return css.slice(start, i + 1);
  }
  throw new Error('narrow block not closed');
}

test('narrow: the closed state is not forced into the stacked layout, and the closed sheet is hidden', () => {
  const block = narrowBlock();
  const stacked = block.split('}').filter(r => /grid-template-rows|max-height:\s*40vh/.test(r));
  assert.deepStrictEqual(stacked, [], 'no rule stacks the inspector below the view any more');
  assert.match(block, /\.hm-inspector\s*\{[^}]*position:\s*fixed/, 'the inspector is a fixed sheet');
  assert.match(block, /max-height:\s*70vh/, 'the sheet is at most 70vh');
  assert.match(block, /\.app-main\[data-inspector="closed"\]\s+\.hm-inspector\s*\{[^}]*visibility:\s*hidden/, 'a closed sheet is hidden');
  assert.match(block, /\.hm-insp-backdrop/, 'there is a backdrop');
  assert.match(css, /\.hm-insp-toggle[^{]*\{[^}]*width:\s*44px/, 'the close button is 44 px at narrow width');
});

test('inspectorShouldOpen: the narrow sheet starts shut and ignores the saved desktop choice', async () => {
  const { inspectorShouldOpen } = await import('../../shared/home-inspector-state.js');
  assert.strictEqual(inspectorShouldOpen({ narrow: true, saved: 'open', sheetOpen: false }), false);
  assert.strictEqual(inspectorShouldOpen({ narrow: true, saved: 'closed', sheetOpen: true }), true);
  assert.strictEqual(inspectorShouldOpen({ narrow: false, saved: 'closed', sheetOpen: true }), false);
  assert.strictEqual(inspectorShouldOpen({ narrow: false, saved: null, sheetOpen: false }), true);
  assert.strictEqual(inspectorShouldOpen({ narrow: false, saved: 'closed', sheetOpen: false, tab: 'tasks' }), false);
});
