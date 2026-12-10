// home-autorun-card.js — the Overview's "Autorun" card: every setting of autorun in one place, in plain words.
// The switch and the four limits you reach for are up front; "More" folds away the two you rarely touch. When
// autorun.json has an `apiMode` section the same card holds the API-credits settings too (the switch, the weekly
// cap, each account's budget, the reserve per run), so general and API-credit settings are configured together.
// Nothing has a Save button: the switch saves when you flip it, a number when you leave the field or press Enter
// (Esc puts the saved number back). A bad number is flagged in place with the server's rule in plain words.
// General settings: GET/POST /api/autorun (shared/autorun-settings.js); API credits: home-api-credits-data.js.

import { el, makeCard, reveal } from './home-overview-cards.js';
import { LABELS, DEFAULTS, plainError, toPercent, toFraction } from '../../shared/autorun-settings.js';
import { validateCreditsEdit, cents } from '../../shared/api-credits.js';
import { onCredits, saveCredits, loadCredits, loadCreditsIfStale } from './home-api-credits-data.js';

const REFRESH_MS = 30e3;
const usd = n => `$${Number(n).toFixed(2).replace(/\.00$/, '')}`;
const BILLING = 'Billed to the Anthropic Console account named here, not the Claude plan; check the Console\'s Usage page for that account.';

/** Settings shown as number fields: key, where it sits, its unit text and what an empty field means. */
const FIELDS = [
  { key: 'maxRuns', unit: 'at once' },
  { key: 'maxTotal', unit: 'sessions', empty: 'No limit' },
  { key: 'paceStop', unit: '% of the weekly budget', percent: true },
  { key: 'reviewCap', unit: 'items' },
  { key: 'maxStarts', unit: 'per check', more: true },
  { key: 'finishedIdleMin', unit: 'minutes', more: true },
];

function setText(node, text) { if (node.textContent !== text) node.textContent = text; }

async function answer(res) {
  let body = null;
  try { body = await res.json(); } catch { /* not JSON */ }
  if (res.ok) return body;
  throw new Error(body?.error || `The server answered ${res.status}.`);
}

/** A labelled number field: label text on the left, the input and its unit on the right. */
function field({ id, label, unit, step = '1', min = '0', mode = 'numeric', placeholder = '' }) {
  const row = el('label', 'hm-ar-field');
  const input = el('input', 'hm-ar-input');
  input.type = 'number';
  input.id = id;
  input.min = min;
  input.step = step;
  input.inputMode = mode;
  if (placeholder) input.placeholder = placeholder;
  const ctl = el('span', 'hm-ar-ctl');
  ctl.append(input);
  if (unit) ctl.append(el('span', 'hm-ar-unit', unit));
  row.append(el('span', 'hm-ar-label', label), ctl);
  return { row, input };
}

function switchRow(id, hintId) {
  const row = el('label', 'hm-ar-switch');
  const input = el('input');
  input.type = 'checkbox';
  input.id = id;
  input.setAttribute('role', 'switch');
  if (hintId) input.setAttribute('aria-describedby', hintId);
  const text = el('span', 'hm-ar-switch-text');
  row.append(input, text);
  return { row, input, text };
}

function build() {
  const c = makeCard({ id: 'autorun', title: 'Autorun', follow: () => p.sw.focus(), label: 'Autorun: go to the switch' });
  const p = { ...c, settings: null, off: false, busy: 0, loadedAt: 0, loading: false, dead: false, inputs: new Map(), credits: null, offs: [] };
  p.card.classList.add('hm-ar-card', 'hm-ov-wide');
  p.count.hidden = true;
  const body = el('div', 'hm-ar-body');
  c.list.replaceWith(body);

  const sw = switchRow('hmArOn', 'hmArHint');
  p.sw = sw.input;
  p.swText = sw.text;
  sw.input.dataset.hmKey = 'ar-on';
  sw.input.addEventListener('change', () => postGeneral(p, { off: !sw.input.checked }, () => { sw.input.checked = !p.off; }));
  const hint = el('p', 'hm-ar-hint', 'Autorun starts Claude sessions on its own from the Ready epics that have Auto on.');
  hint.id = 'hmArHint';

  const fields = el('div', 'hm-ar-fields');
  const more = el('div', 'hm-ar-more');
  more.hidden = true;
  p.more = more;
  for (const f of FIELDS) {
    const built = field({
      id: `hmAr-${f.key}`, label: LABELS[f.key], unit: f.unit, min: f.key === 'reviewCap' || f.percent ? '0' : '1',
      mode: 'numeric', placeholder: f.empty || String(f.percent ? toPercent(DEFAULTS[f.key]) : DEFAULTS[f.key]),
    });
    built.input.dataset.key = f.key;
    built.input.dataset.hmKey = `ar-${f.key}`;
    if (f.key === 'maxTotal') built.input.setAttribute('aria-describedby', 'hmArTotalHint');
    p.inputs.set(f.key, { ...built, spec: f });
    (f.more ? more : fields).appendChild(built.row);
  }
  const totalHint = el('p', 'hm-ar-hint', 'Leave the total empty for no limit.');
  totalHint.id = 'hmArTotalHint';
  fields.insertBefore(totalHint, p.inputs.get('paceStop').row);

  p.fold = el('button', 'hm-ar-fold');
  p.fold.type = 'button';
  p.fold.dataset.hmKey = 'ar-more';
  p.fold.setAttribute('aria-expanded', 'false');
  p.fold.setAttribute('aria-controls', 'hmArMore');
  more.id = 'hmArMore';
  setText(p.fold, 'More settings');
  p.fold.addEventListener('click', () => {
    const open = p.fold.getAttribute('aria-expanded') !== 'true';
    p.fold.setAttribute('aria-expanded', String(open));
    setText(p.fold, open ? 'Fewer settings' : 'More settings');
    reveal(more, open);
  });

  p.apiBox = el('div', 'hm-ar-col hm-ar-api');
  p.apiBox.hidden = true;
  p.status = el('p', 'hm-ar-status');
  p.status.setAttribute('role', 'status');
  p.status.setAttribute('aria-live', 'polite');

  const general = el('div', 'hm-ar-col');
  general.append(sw.row, hint, fields, p.fold, more);
  body.append(general, p.apiBox, p.status);

  body.addEventListener('keydown', (e) => {
    const input = e.target.closest?.('input.hm-ar-input');
    if (!input) return;
    if (e.key === 'Enter') { e.preventDefault(); if (input.dataset.key) commitGeneral(p, input); else commitCredit(p, input); } // saves now; the focus stays in the field
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); revert(p, input); }
  });
  body.addEventListener('focusout', (e) => {
    const input = e.target.closest?.('input.hm-ar-input');
    if (input?.dataset.key) commitGeneral(p, input);
    else if (input?.dataset.credit) commitCredit(p, input);
  });
  body.addEventListener('input', (e) => { e.target.removeAttribute?.('aria-invalid'); });
  return p;
}

// ===== status line (one reserved line, so a message never moves the card) =====

let clearTimer = 0;
function status(p, msg, isError = false) {
  setText(p.status, msg);
  p.status.classList.toggle('is-error', isError);
  clearTimeout(clearTimer);
  if (msg && !isError) clearTimer = setTimeout(() => { if (!p.dead) setText(p.status, ''); }, 2500);
}

function flag(p, input, msg) {
  input.setAttribute('aria-invalid', 'true');
  status(p, msg, true);
}

const editing = p => p.card.contains(document.activeElement) && document.activeElement?.matches?.('input.hm-ar-input');

// ===== general settings =====

function showValue(spec, input, settings) {
  const v = settings[spec.key];
  input.value = v === null || v === undefined ? '' : String(spec.percent ? toPercent(v) : v);
}

function fillGeneral(p, force = false) {
  if (!p.settings) return;
  p.sw.checked = !p.off;
  setText(p.swText, p.off ? 'Autorun is paused' : 'Autorun is on');
  setText(p.sub, p.off ? 'Paused' : 'On');
  for (const { spec, input } of p.inputs.values()) {
    if (force || (document.activeElement !== input && input.getAttribute('aria-invalid') !== 'true')) { showValue(spec, input, p.settings); input.removeAttribute('aria-invalid'); }
  }
}

function revert(p, input) {
  if (input.dataset.key && p.settings) showValue(p.inputs.get(input.dataset.key).spec, input, p.settings);
  if (input.dataset.credit) fillCredits(p, p.credits, true);
  input.removeAttribute('aria-invalid');
  status(p, '');
}

async function postGeneral(p, body, onFail) {
  p.busy += 1;
  status(p, 'Saving...');
  try {
    const out = await answer(await fetch('/api/autorun', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
    if (p.dead) return;
    p.settings = out.settings;
    p.off = out.off;
    fillGeneral(p);
    status(p, 'Saved');
  } catch (e) {
    onFail?.();
    status(p, `Could not save: ${e.message}`, true);
  } finally {
    p.busy -= 1;
  }
}

function commitGeneral(p, input) {
  const { spec } = p.inputs.get(input.dataset.key);
  const raw = input.value.trim();
  let v = input.validity.badInput ? NaN : raw === '' ? (spec.key === 'maxTotal' ? null : NaN) : Number(raw);
  if (spec.percent && Number.isFinite(v)) v = toFraction(v);
  const err = plainError(spec.key, v);
  if (err) { flag(p, input, err); return; }
  if (!p.settings || v === p.settings[spec.key]) { input.removeAttribute('aria-invalid'); return; }
  postGeneral(p, { [spec.key]: v }, () => showValue(spec, input, p.settings));
}

async function loadGeneral(p) {
  if (p.loading || p.busy) return;
  p.loading = true;
  try {
    const out = await answer(await fetch('/api/autorun', { cache: 'no-store' }));
    if (p.dead || p.busy) return;
    p.settings = out.settings;
    p.off = out.off;
    fillGeneral(p);
  } catch (e) {
    if (!p.dead && p.settings) status(p, `Could not refresh (${e.message})`, true);
  } finally {
    p.loadedAt = Date.now();
    p.loading = false;
  }
}

// ===== API credits (only when autorun.json has an apiMode section) =====

function buildCredits(p) {
  const box = p.apiBox;
  box.append(el('h4', 'hm-ar-sub', 'When autorun uses API credits'));
  const sw = switchRow('hmArApiOn', 'hmArApiHint');
  p.apiSw = sw.input;
  p.apiSwText = sw.text;
  sw.input.dataset.hmKey = 'ar-api-on';
  sw.input.addEventListener('change', () => creditSave(p, { enabled: sw.input.checked }, () => { sw.input.checked = !sw.input.checked; }));
  const hint = el('p', 'hm-ar-hint', BILLING);
  hint.id = 'hmArApiHint';
  p.cap = field({ id: 'hmArCap', label: 'Most to spend on API credits in a week, all accounts together', unit: 'dollars', step: '0.01', mode: 'decimal' });
  p.cap.input.dataset.credit = 'cap';
  p.cap.input.dataset.hmKey = 'ar-cap';
  p.concurrent = field({ id: 'hmArConcurrent', label: 'API runs at once', unit: 'at once', min: '1' });
  p.concurrent.input.dataset.credit = 'concurrent';
  p.concurrent.input.dataset.hmKey = 'ar-concurrent';
  p.approval = el('p', 'hm-ar-hint');
  p.accounts = el('div', 'hm-ar-accounts');
  p.capNote = el('p', 'hm-ar-hint');
  p.reserve = field({ id: 'hmArReserve', label: 'Counted for each API run until its real cost is known', unit: 'dollars', step: '0.01', mode: 'decimal' });
  p.reserve.input.dataset.credit = 'reserve';
  p.reserve.input.dataset.hmKey = 'ar-reserve';
  p.match = el('button', 'hm-ar-btn', 'Match the budgets');
  p.match.type = 'button';
  p.match.dataset.hmKey = 'ar-match';
  p.match.title = 'Set the weekly cap to the sum of the account budgets (the most the accounts can cover)';
  p.match.addEventListener('click', () => { if (p.credits) creditSave(p, { capUsd: p.credits.sumUsd }); });
  p.read = el('p', 'hm-ar-hint');
  box.append(sw.row, hint, p.cap.row, p.concurrent.row, p.accounts, p.capNote, p.match, p.reserve.row, p.approval, p.read);
  p.creditInputs = new Map();
}

function creditSave(p, body, onFail) {
  const m = p.credits;
  const checked = validateCreditsEdit(body, { present: true, accounts: m?.accounts || [] });
  if (!checked.ok) { status(p, checked.error, true); onFail?.(); return Promise.resolve(); }
  p.busy += 1;
  status(p, 'Saving...');
  return saveCredits(body).then(() => { if (!p.dead) status(p, 'Saved'); }, (e) => { onFail?.(); status(p, `Could not save: ${e.message}`, true); }).finally(() => { p.busy -= 1; });
}

function commitCredit(p, input) {
  const m = p.credits;
  if (!m) return;
  const raw = input.value.trim();
  const v = raw === '' ? NaN : Number(raw);
  const kind = input.dataset.credit;
  const was = kind === 'cap' ? m.capUsd : kind === 'reserve' ? m.reserveUsd : kind === 'concurrent' ? m.maxConcurrent : m.accounts.find(a => a.name === input.dataset.account)?.budgetUsd;
  const body = kind === 'cap' ? { capUsd: v } : kind === 'reserve' ? { reserveUsd: v } : kind === 'concurrent' ? { maxConcurrent: v } : { budgets: { [input.dataset.account]: v } };
  const checked = Number.isFinite(v) && !input.validity.badInput ? validateCreditsEdit(body, { present: true, accounts: m.accounts }) : { ok: false, error: 'That needs a number.' };
  if (!checked.ok) { flag(p, input, checked.error); return; }
  input.removeAttribute('aria-invalid');
  if (kind === 'concurrent' ? v === was : cents(v) === was) return;
  creditSave(p, body, () => fillCredits(p, m, true));
}

function fillCredits(p, m, force = false) {
  if (!m?.present) return;
  const keep = input => !force && (document.activeElement === input || input.getAttribute('aria-invalid') === 'true');
  p.apiSw.checked = m.enabled;
  setText(p.apiSwText, m.enabled ? 'API credits are on' : 'API credits are off');
  if (!keep(p.cap.input)) { p.cap.input.value = String(m.capUsd); p.cap.input.removeAttribute('aria-invalid'); }
  if (!keep(p.concurrent.input)) { p.concurrent.input.value = String(m.maxConcurrent); p.concurrent.input.removeAttribute('aria-invalid'); }
  setText(p.approval, m.requireApproval ? 'API runs still need your OK each week; that is set in autorun.json, not here.' : 'API runs do not need a weekly OK (set in autorun.json).');
  if (!keep(p.reserve.input)) { p.reserve.input.value = String(m.reserveUsd); p.reserve.input.removeAttribute('aria-invalid'); }
  const names = m.accounts.map(a => a.name);
  for (const [name, row] of [...p.creditInputs]) if (!names.includes(name)) { row.wrap.remove(); p.creditInputs.delete(name); }
  for (const a of m.accounts) {
    let row = p.creditInputs.get(a.name);
    if (!row) {
      const f = field({ id: `hmArAcct-${a.name}`, label: `Budget of the ${a.name} account`, unit: 'dollars', step: '0.01', mode: 'decimal' });
      f.input.dataset.credit = 'budget';
      f.input.dataset.account = a.name;
      f.input.dataset.hmKey = `ar-budget-${a.name}`;
      const note = el('span', 'hm-ar-note');
      const wrap = el('div', 'hm-ar-account');
      wrap.append(f.row, note);
      p.accounts.appendChild(wrap);
      row = { wrap, input: f.input, note };
      p.creditInputs.set(a.name, row);
    }
    if (!keep(row.input)) { row.input.value = String(a.budgetUsd); row.input.removeAttribute('aria-invalid'); }
    setText(row.note, a.dry ? 'Out of credit: top up this account in the Console, then change its budget here' : `${usd(a.spentUsd)} spent, ${usd(a.leftUsd)} left`);
    row.note.classList.toggle('is-dry', a.dry);
  }
  let sum = 0;
  for (const a of m.accounts) { const v = Number(p.creditInputs.get(a.name)?.input.value); sum += Number.isFinite(v) ? v : a.budgetUsd; }
  sum = cents(sum);
  setText(p.capNote, `Budgets add up to ${usd(sum)}${cents(m.capUsd) === sum ? ' (matches the weekly cap)' : ''}.`);
  p.match.disabled = m.capUsd === m.sumUsd;
  const r = m.autorunRead;
  if (!r) setText(p.read, m.enabled ? 'Autorun has not read these yet.' : '');
  else {
    const at = r.at ? new Date(r.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '?';
    setText(p.read, r.current ? `Autorun is using ${usd(r.capUsd)} a week (read at ${at}).` : `Saved ${usd(m.capUsd)}; autorun still uses ${usd(r.capUsd)} (read at ${at}) and picks the new cap up on its next check.`);
  }
}

function paintCredits(p, m) {
  p.credits = m;
  if (!m?.present) { if (!p.apiBox.hidden) p.apiBox.hidden = true; return; }
  if (!p.creditInputs) buildCredits(p);
  p.apiBox.hidden = false;
  fillCredits(p, m);
}

/** Mount the card into the Overview grid before `before`. `sync(ctx)` refreshes it (every 30 s at most). */
export function mountAutorunCard(grid, before) {
  const p = build();
  grid.insertBefore(p.card, before);
  p.offs.push(onCredits(m => paintCredits(p, m)));
  loadGeneral(p);
  loadCredits().catch(() => { /* no API section to show */ });
  return {
    sync() {
      if (editing(p) || p.busy) return;
      if (Date.now() - p.loadedAt > REFRESH_MS) loadGeneral(p);
      loadCreditsIfStale();
    },
    dispose() { p.dead = true; p.offs.forEach(off => off()); p.card.remove(); },
  };
}
