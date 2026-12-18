/**
 * cli/test/dashboard-css-hidden.test.js (FRO2829, kind hidden-control-shows): an element with the `hidden`
 * attribute is never displayed.
 *
 * The browser's own `[hidden] { display: none }` loses to any author `display` rule, so the button system's
 * `button { display: inline-flex }` kept every `btn.hidden = true` button on screen: "Run site and open" showed on
 * every held check, and a click answered 404. One global `[hidden] { display: none !important }` in base.css
 * covers every element; this test fails without it, and fails when a stylesheet adds a per-selector patch again
 * (the sign the global rule is missing or lost) or shows a `[hidden]` element on purpose.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dashboard = path.resolve(here, '../../dashboard');
const stylesDir = path.join(dashboard, 'styles');
const sheets = fs.readdirSync(stylesDir).filter(f => f.endsWith('.css')).sort();
const read = (f) => fs.readFileSync(path.join(stylesDir, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** Every `selector { body }` rule of a sheet, at any nesting (media queries included). */
function rules(css) {
  const out = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(css))) out.push({ selector: m[1].trim(), body: m[2].trim() });
  return out;
}

test('base.css hides every [hidden] element, whatever display an author rule gives it', () => {
  const global = rules(read('base.css')).filter(r => r.selector === '[hidden]');
  assert.equal(global.length, 1, 'base.css has exactly one bare [hidden] rule');
  assert.match(global[0].body, /^display:\s*none\s*!important;?$/, 'the rule is display: none !important (beats button { display: inline-flex })');
});

test('index.html loads base.css, so the global rule reaches every page', () => {
  const html = fs.readFileSync(path.join(dashboard, 'index.html'), 'utf8');
  assert.match(html, /<link[^>]+href="[^"]*styles\/base\.css"/);
});

test('no stylesheet patches [hidden] per selector or shows a [hidden] element', () => {
  const bad = [];
  for (const f of sheets) {
    for (const r of rules(read(f))) {
      if (!/\[hidden\]/.test(r.selector) || (f === 'base.css' && r.selector === '[hidden]')) continue;
      const display = /(?:^|;)\s*display\s*:\s*([^;!]+)/.exec(r.body)?.[1]?.trim();
      if (display) bad.push(`${f}: ${r.selector} { display: ${display} }`);
    }
  }
  assert.deepEqual(bad, [], 'the global [hidden] rule in base.css covers these: drop them (a display other than none would be overridden anyway)');
});

test('the button system still gives buttons a display, the case the global rule exists for', () => {
  // If this ever changes, the guard above still holds; this pins the reason the rule needs !important.
  const button = rules(read('base.css')).find(r => r.selector === 'button');
  assert.match(button.body, /display:\s*inline-flex/);
});

test('Run site and open: hidden until the rule answers, then decided at once on a re-render (no pop)', async () => {
  const { installDom } = await import('./fixtures/mini-dom.js');
  installDom();
  globalThis.window = globalThis.window || {};
  const { branchSiteButton } = await import(path.join(dashboard, 'js', 'branch-site-ui.js'));
  const fetchFn = async (url) => ({ ok: true, json: async () => (/project=website/.test(url) ? { configured: true, url: 'http://localhost:4321/', command: 'run {branch}' } : { configured: false }) });
  const check = { heldPr: { pr: 'https://github.com/example/r/pull/7', branch: 'feat/x' } };
  const site = branchSiteButton(check, 'website', { fetchFn });
  const app = branchSiteButton(check, 'frontend', { fetchFn });
  assert.equal(site.hidden, true, 'hidden while the rule is unknown');
  assert.equal(await site.configured, true);
  assert.equal(site.hidden, false, 'a website rule shows it');
  assert.equal(await app.configured, false);
  assert.equal(app.hidden, true, 'a desktop-app ticket never shows it');
  const again = branchSiteButton(check, 'website', { fetchFn });
  assert.equal(again.hidden, false, 'a re-render shows it at once');
  assert.equal(branchSiteButton(check, 'frontend', { fetchFn }).hidden, true);
});
