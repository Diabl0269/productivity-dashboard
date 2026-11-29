// home-api-credits.js — the Overview's "API credits" card (AGE290). When autorun.json has an `apiMode` section, it shows
// the weekly cap on API spend and each account's budget as number fields (Save, or "Match the budgets" to set the cap
// to what the accounts can cover), and every run autorun started on API credits: its tickets, account, start, working,
// finished or ended, cost so far and how to open it (`claude attach <id>`, or its name in the Claude desktop sidebar).
// The server owns the file (server/home/api-credits-route.js); rules and money rounding are shared/api-credits.js.
// No apiMode: no card at all. The card is the Overview's card (makeCard), so it looks like its siblings.

import { el, makeCard, reveal, tick } from './home-overview-cards.js';
import { howLong } from './home-running-rows.js';
import { cents } from '../../shared/api-credits.js';

const URL_BASE = '/api/home/api-credits';
const REFRESH_MS = 30e3;
const BILLING = 'Billed to the Anthropic Console account named here, not the Claude plan; check the Console\'s Usage page for that account.';

const usd = n => `$${Number(n).toFixed(2).replace(/\.00$/, '')}`;
function setText(node, text) { if (node.textContent !== text) node.textContent = text; }

async function answer(res) {
  let body = null;
  try { body = await res.json(); } catch { /* not JSON */ }
  if (res.ok) return body;
  throw new Error(body?.error || `The server answered ${res.status}.`);
}

function moneyInput(label) {
  const input = el('input', 'hm-ac-input');
  input.type = 'number';
  input.min = '0';
  input.step = '0.01';
  input.inputMode = 'decimal';
  input.setAttribute('aria-label', label);
  return input;
}

function build() {
  const c = makeCard({ id: 'api-credits', title: 'API credits', follow: () => p.cap.focus(), label: 'API credits: go to the weekly cap' });
  const p = { ...c, model: null, loadedAt: 0, loading: false, busy: false, ctx: null, accountInputs: new Map(), dead: false };
  p.card.classList.add('hm-ac-card');
  setText(p.lead, BILLING);
  p.lead.hidden = false;

  // The cap and the budgets
  const form = el('div', 'hm-ac-form');
  const capRow = el('label', 'hm-ac-field');
  capRow.append(el('span', 'hm-ac-key', 'Weekly cap'));
  p.cap = moneyInput('Weekly cap on API spend, all accounts together, in dollars');
  p.capNote = el('span', 'hm-ac-note');
  capRow.append(p.cap, p.capNote);
  p.accounts = el('div', 'hm-ac-accounts');
  const actions = el('div', 'hm-ac-actions');
  p.save = el('button', 'hm-ac-btn hm-ac-save', 'Save');
  p.save.type = 'button';
  p.save.dataset.hmKey = 'ac-save';
  p.match = el('button', 'hm-ac-btn', 'Match the budgets');
  p.match.type = 'button';
  p.match.dataset.hmKey = 'ac-match';
  p.match.title = 'Set the weekly cap to the sum of the account budgets (the most the accounts can cover) and save';
  p.status = el('span', 'hm-ac-status');
  p.status.setAttribute('role', 'status');
  actions.append(p.save, p.match, p.status);
  p.read = el('p', 'hm-ac-read');
  form.append(capRow, p.accounts, actions, p.read);

  // The runs
  p.runsHead = el('p', 'hm-ac-runs-head', 'Runs on API credits');
  p.runs = el('ul', 'hm-ac-runs');
  p.runs.setAttribute('aria-label', 'Runs on API credits');
  p.howTo = el('p', 'hm-ac-howto', 'Open a run: paste its claude attach line in a terminal, or find its name in the Claude desktop sidebar. They are background sessions on this Mac.');
  c.list.replaceWith(form);
  p.card.insertBefore(p.runsHead, p.more);
  p.card.insertBefore(p.runs, p.more);
  p.card.insertBefore(p.howTo, p.more);
  p.card.insertBefore(p.empty, p.more);

  p.save.addEventListener('click', () => save(p));
  p.match.addEventListener('click', () => {
    if (!p.model) return;
    p.cap.value = String(p.model.sumUsd);
    save(p);
  });
  form.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches('input')) { e.preventDefault(); save(p); }
    if (e.key === 'Escape' && e.target.matches('input') && p.model) { e.preventDefault(); fill(p, p.model, true); setStatus(p, ''); }
  });
  form.addEventListener('input', () => paintMatch(p));
  return p;
}

function setStatus(p, msg, isError = false) {
  setText(p.status, msg);
  p.status.classList.toggle('is-error', isError);
}

const editing = p => p.card.contains(document.activeElement) && document.activeElement?.matches?.('input');

/** Inputs from the model; `force` overwrites what Tal typed (Escape, after a save). */
function fill(p, m, force = false) {
  if (force || !editing(p)) { p.cap.value = String(m.capUsd); p.cap.removeAttribute('aria-invalid'); }
  const names = m.accounts.map(a => a.name);
  for (const [name, row] of [...p.accountInputs]) if (!names.includes(name)) { row.row.remove(); p.accountInputs.delete(name); }
  for (const a of m.accounts) {
    let row = p.accountInputs.get(a.name);
    if (!row) {
      const r = el('label', 'hm-ac-field');
      const input = moneyInput(`Budget of the ${a.name} account, in dollars`);
      const note = el('span', 'hm-ac-note');
      r.append(el('span', 'hm-ac-key', a.name), input, note);
      p.accounts.appendChild(r);
      row = { row: r, input, note };
      p.accountInputs.set(a.name, row);
    }
    if (force || document.activeElement !== row.input) { row.input.value = String(a.budgetUsd); row.input.removeAttribute('aria-invalid'); }
    setText(row.note, a.dry ? 'Out of credit: top up this account in the Console, then change its budget here' : `${usd(a.spentUsd)} spent, ${usd(a.leftUsd)} left`);
    row.note.classList.toggle('is-dry', a.dry);
  }
}

/** Sum of the budgets as typed (or saved), and whether the cap already matches it. */
function paintMatch(p) {
  const m = p.model;
  if (!m) return;
  let sum = 0;
  for (const a of m.accounts) {
    const v = Number(p.accountInputs.get(a.name)?.input.value);
    sum += Number.isFinite(v) ? v : a.budgetUsd;
  }
  sum = cents(sum);
  const cap = cents(Number(p.cap.value));
  setText(p.capNote, `Budgets add up to ${usd(sum)}${cap === sum ? ' (matches)' : ''}`);
  p.match.disabled = cap === m.sumUsd && sum === m.sumUsd;
}

function paintRead(p, m) {
  const r = m.autorunRead;
  if (!r) { setText(p.read, m.enabled ? 'Autorun has not read the cap yet.' : 'API mode is off in autorun.json.'); return; }
  const at = r.at ? new Date(r.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '?';
  setText(p.read, r.current ? `Autorun is using ${usd(r.capUsd)} (read at ${at}).` : `Saved ${usd(m.capUsd)}; autorun still uses ${usd(r.capUsd)} (read at ${at}) and picks the new cap up on its next tick.`);
}

function runRow(p, r, now) {
  const li = el('li', 'hm-ac-run');
  li.dataset.id = r.id;
  const top = el('div', 'hm-ac-run-top');
  const ids = el('span', 'hm-ac-ids');
  for (const t of r.tickets.slice(0, 4)) ids.appendChild(p.ctx?.idButton ? p.ctx.idButton(t, 'rp-link rp-chip-id') : el('span', 'hm-ac-id', t));
  if (r.tickets.length > 4) ids.appendChild(el('span', 'hm-ac-more', `+${r.tickets.length - 4}`));
  const state = el('span', `hm-ac-state ${r.live ? 'is-live' : ''}`, r.state === 'working' ? 'Working' : r.state === 'finished' ? 'Finished' : 'Ended');
  const spend = el('span', 'hm-ac-spend', r.counted ? usd(r.spentUsd) : `~${usd(r.spentUsd)} reserved`);
  spend.title = r.counted ? 'Cost from the tracker\'s session metrics' : 'Not in the tracker\'s metrics yet; autorun counts this reserve until it is';
  top.append(ids, state, spend);
  const started = r.startedAt ? new Date(r.startedAt) : null;
  const meta = el('div', 'hm-ac-run-meta', [
    r.account ? `on ${r.account}` : 'account not recorded',
    started ? `started ${started.toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })} (${howLong(started.toISOString(), now)} ago)` : '',
    !r.live && r.endedAt ? `ended ${howLong(new Date(r.endedAt).toISOString(), now)} ago` : '',
    r.name ? `sidebar: ${r.name}` : '',
  ].filter(Boolean).join(' · '));
  const open = el('div', 'hm-ac-open');
  const code = el('code', 'hm-ac-cmd', r.attach);
  const copy = el('button', 'hm-ac-btn hm-ac-copy', 'Copy');
  copy.type = 'button';
  copy.title = `Copy "${r.attach}"`;
  copy.addEventListener('click', () => {
    navigator.clipboard?.writeText(r.attach).then(() => { setText(copy, 'Copied'); setTimeout(() => setText(copy, 'Copy'), 1500); }, () => setText(copy, 'Copy failed'));
  });
  open.append(code, copy);
  li.append(top, meta, open);
  return li;
}

function paint(p, m) {
  p.model = m;
  tick(p.count, m.live);
  setText(p.sub, `${m.live} working · ${usd(m.spentWeekUsd)} spent this week${m.weekLeftUsd === null ? '' : `, ${usd(m.weekLeftUsd)} left`}${m.enabled ? '' : ' · API mode off'}`);
  fill(p, m);
  paintMatch(p);
  paintRead(p, m);
  const now = Date.now();
  p.runs.replaceChildren(...m.runs.slice(0, 8).map(r => runRow(p, r, now)));
  setText(p.empty, 'No runs on API credits yet.');
  reveal(p.empty, m.runs.length === 0);
  p.runsHead.hidden = m.runs.length === 0;
  p.howTo.hidden = m.runs.length === 0;
  p.more.hidden = m.runs.length <= 8;
  if (m.runs.length > 8) setText(p.more, `and ${m.runs.length - 8} older runs`);
}

async function load(p) {
  if (p.loading || p.busy) return;
  p.loading = true;
  try {
    const m = await answer(await fetch(URL_BASE, { cache: 'no-store' }));
    if (p.dead) return;
    p.card.hidden = !m?.present;
    if (m?.present) paint(p, m);
  } catch (e) {
    if (!p.dead && p.model) setStatus(p, `Could not refresh (${e.message})`, true);
  } finally {
    p.loadedAt = Date.now();
    p.loading = false;
  }
}

/** Send only what changed, so saving the cap never rewrites a budget (a changed budget clears an out-of-credit mark). */
async function save(p) {
  const m = p.model;
  if (!m || p.busy) return;
  const body = {};
  const bad = (input, msg) => { input.setAttribute('aria-invalid', 'true'); input.focus(); setStatus(p, msg, true); return true; };
  const read = (input) => { const raw = input.value.trim(); return raw === '' ? NaN : Number(raw); };
  const cap = read(p.cap);
  if (!Number.isFinite(cap) || cap < 0) return void bad(p.cap, 'The weekly cap must be a number, 0 or more.');
  if (cents(cap) !== m.capUsd) body.capUsd = cents(cap);
  for (const a of m.accounts) {
    const input = p.accountInputs.get(a.name).input;
    const v = read(input);
    if (!Number.isFinite(v) || v < 0) return void bad(input, `The budget of ${a.name} must be a number, 0 or more.`);
    if (cents(v) !== a.budgetUsd) (body.budgets ||= {})[a.name] = cents(v);
  }
  if (!Object.keys(body).length) { setStatus(p, 'Nothing changed.'); return; }
  p.busy = true;
  p.save.disabled = true;
  setStatus(p, 'Saving...');
  try {
    const out = await answer(await fetch(URL_BASE, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
    if (p.dead) return;
    paint(p, out);
    fill(p, out, true);
    paintMatch(p);
    setStatus(p, 'Saved');
  } catch (e) {
    setStatus(p, `Save failed: ${e.message}`, true);
  } finally {
    p.busy = false;
    p.save.disabled = false;
  }
}

/** Mount the card into the Overview grid before `before`. `sync(ctx)` refreshes it (every 30 s at most). */
export function mountApiCredits(grid, before) {
  const p = build();
  p.card.hidden = true; // until the server says autorun.json has an apiMode section
  grid.insertBefore(p.card, before);
  return {
    sync(ctx) {
      p.ctx = ctx;
      if (!editing(p) && Date.now() - p.loadedAt > REFRESH_MS) load(p);
    },
    dispose() { p.dead = true; p.card.remove(); },
  };
}
