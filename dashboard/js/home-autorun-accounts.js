// home-autorun-accounts.js — the account rows of the Autorun card's API-credits part (PRO178): each account's budget,
// what it spent, whether its keychain key exists and the command that stores it, a Remove button (with Undo for 7 s),
// and the form that adds an account. Nothing here ever sees a key: the server only says whether one exists, and the
// command ends in a bare `-w` so `security` asks for the key at a terminal prompt. No Save button, no confirm dialog.
// `ctx` is what home-autorun-card.js shares: { status, flag, creditSave, field, setText, usd }.

import { el, reveal } from './home-overview-cards.js';
import { validateCreditsEdit } from '../../shared/api-credits.js';

const UNDO_MS = 7000; // the Remove account Undo

const FADE_MS = 200;

// ===== one account row =====

function copyButton(row, name, ctx) {
  const copy = el('button', 'hm-ar-btn', 'Copy');
  copy.type = 'button';
  copy.dataset.hmKey = `ar-copy-${name}`;
  copy.setAttribute('aria-label', `Copy the command that stores the ${name} key`);
  copy.addEventListener('click', () => {
    const text = row.code.textContent;
    navigator.clipboard?.writeText(text).then(() => { ctx.setText(copy, 'Copied'); setTimeout(() => ctx.setText(copy, 'Copy'), 1500); }, () => ctx.setText(copy, 'Copy failed'));
  });
  return copy;
}

function makeRow(p, ctx, a) {
  const f = ctx.field({ id: `hmArAcct-${a.name}`, label: `Budget of the ${a.name} account`, unit: 'dollars', step: '0.01', mode: 'decimal' });
  f.input.dataset.credit = 'budget';
  f.input.dataset.account = a.name;
  f.input.dataset.hmKey = `ar-budget-${a.name}`;
  const note = el('span', 'hm-ar-note');
  const keyText = el('span', 'hm-ar-note');
  const code = el('code', 'hm-ar-cmd');
  const row = { input: f.input, note, keyText, code };
  const copy = copyButton(row, a.name, ctx);
  const cmd = el('div', 'hm-ar-keycmd');
  cmd.append(code, copy);
  cmd.hidden = true;
  const remove = el('button', 'hm-ar-btn', 'Remove');
  remove.type = 'button';
  remove.dataset.hmKey = `ar-remove-${a.name}`;
  remove.setAttribute('aria-label', `Remove the ${a.name} account`);
  remove.addEventListener('click', () => removeAccount(p, ctx, a.name));
  const wrap = el('div', 'hm-ar-account');
  wrap.dataset.account = a.name;
  wrap.append(f.row, note, keyText, cmd, remove);
  Object.assign(row, { wrap, cmd });
  return row;
}

function fillKey(row, a, ctx) {
  const text = a.keyStored === true ? `Key stored in the keychain (${a.keychainService})`
    : a.keyStored === false ? (a.keyCommand ? 'No key yet. Run this in a terminal, then paste the key when it asks:' : 'No key yet, and this keychain service name is not one autorun accepts.')
      : 'Key not checked';
  ctx.setText(row.keyText, text);
  const show = a.keyStored === false && !!a.keyCommand;
  if (show) ctx.setText(row.code, a.keyCommand);
  if (row.cmd.hidden === show) reveal(row.cmd, show);
}

/** Bring the rows in line with the model: new rows fade in, gone rows fade out, order follows the file. */
export function syncAccounts(p, ctx, m, keep) {
  const first = !p.accountsShown;
  p.accountsShown = true;
  const names = m.accounts.map(a => a.name);
  for (const [name, row] of [...p.creditInputs]) {
    if (names.includes(name)) continue;
    p.creditInputs.delete(name);
    row.wrap.classList.add('is-leaving');
    reveal(row.wrap, false);
    setTimeout(() => row.wrap.remove(), FADE_MS);
  }
  m.accounts.forEach((a, i) => {
    let row = p.creditInputs.get(a.name);
    if (!row) {
      row = makeRow(p, ctx, a);
      p.creditInputs.set(a.name, row);
      if (!first) row.wrap.hidden = true;
    }
    const live = [...p.accounts.children].filter(n => !n.classList.contains('is-leaving'));
    if (live[i] !== row.wrap) p.accounts.insertBefore(row.wrap, live[i] || null);
    if (row.wrap.hidden && !first) reveal(row.wrap, true);
    if (!keep(row.input)) { row.input.value = String(a.budgetUsd); row.input.removeAttribute('aria-invalid'); }
    ctx.setText(row.note, a.dry ? 'Out of credit: top up this account in the Console, then change its budget here' : `${ctx.usd(a.spentUsd)} spent, ${ctx.usd(a.leftUsd)} left`);
    row.note.classList.toggle('is-dry', a.dry);
    fillKey(row, a, ctx);
  });
}

// ===== remove, with Undo =====

function endUndo(p) {
  clearTimeout(p.undo?.timer);
  p.undo = null;
}

async function removeAccount(p, ctx, name) {
  const m = p.credits;
  const at = m?.accounts.findIndex(a => a.name === name);
  if (!m || at < 0) return;
  const a = m.accounts[at];
  const next = m.accounts[at + 1]?.name;
  const entry = { name, budgetUsd: a.budgetUsd, ...(a.keychainService ? { keychainService: a.keychainService } : {}), at };
  if (!await ctx.creditSave(p, { removeAccount: name })) return;
  (p.creditInputs.get(next)?.input || p.addName).focus();
  endUndo(p);
  p.undo = { entry, timer: setTimeout(() => { if (p.undo?.entry === entry) p.undo = null; }, UNDO_MS) };
  ctx.status(p, `Removed ${name}. `, false, UNDO_MS);
  const undo = el('button', 'hm-ar-btn hm-ar-undo', 'Undo');
  undo.type = 'button';
  undo.dataset.hmKey = 'ar-undo';
  undo.addEventListener('click', () => undoRemove(p, ctx));
  p.status.append(undo);
}

async function undoRemove(p, ctx) {
  const u = p.undo;
  if (!u) return;
  endUndo(p);
  if (await ctx.creditSave(p, { addAccount: u.entry })) ctx.status(p, `Put ${u.entry.name} back.`);
}

/** Cmd/Ctrl+Z inside the card, during the Undo window (not while typing a name or budget into the add form). */
function undoKey(p, ctx, e) {
  if (!p.undo || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || String(e.key).toLowerCase() !== 'z') return;
  const t = e.target;
  if ((t === p.addName || t === p.addBudget) && t.value) return;
  e.preventDefault();
  e.stopPropagation();
  undoRemove(p, ctx);
}

// ===== add form =====

function clearForm(p) {
  for (const i of [p.addName, p.addBudget]) { i.value = ''; i.removeAttribute('aria-invalid'); }
}

async function submitAdd(p, ctx) {
  const m = p.credits;
  if (!m) return;
  const name = p.addName.value.trim();
  const raw = p.addBudget.value.trim();
  const budget = raw === '' ? 0 : Number(raw);
  if (p.addBudget.validity.badInput || !Number.isFinite(budget)) { ctx.flag(p, p.addBudget, 'That needs a number.'); return; }
  const body = { addAccount: { name, budgetUsd: budget } };
  const checked = validateCreditsEdit(body, { present: true, accounts: m.accounts });
  if (!checked.ok) { ctx.flag(p, /budget/i.test(checked.error) ? p.addBudget : p.addName, checked.error); return; }
  if (!await ctx.creditSave(p, body)) return;
  clearForm(p);
  p.addName.focus();
}

export function buildAddForm(p, ctx) {
  const box = el('div', 'hm-ar-add');
  box.append(el('span', 'hm-ar-label', 'Add an account'));
  const name = el('input', 'hm-ar-add-input hm-ar-add-name');
  name.type = 'text';
  name.id = 'hmArAddName';
  name.placeholder = 'Console account name';
  name.maxLength = 40;
  name.autocomplete = 'off';
  name.spellcheck = false;
  name.setAttribute('aria-describedby', 'hmArAddHint');
  const budget = el('input', 'hm-ar-add-input hm-ar-add-budget');
  budget.type = 'number';
  budget.id = 'hmArAddBudget';
  budget.min = '0';
  budget.step = '0.01';
  budget.inputMode = 'decimal';
  budget.placeholder = '0';
  budget.setAttribute('aria-label', 'Budget of the new account, in dollars');
  const add = el('button', 'hm-ar-btn', 'Add');
  add.type = 'button';
  add.dataset.hmKey = 'ar-add';
  add.addEventListener('click', () => submitAdd(p, ctx));
  name.dataset.hmKey = 'ar-add-name';
  budget.dataset.hmKey = 'ar-add-budget';
  for (const input of [name, budget]) {
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); submitAdd(p, ctx); }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); clearForm(p); ctx.status(p, ''); }
    });
  }
  const ctl = el('div', 'hm-ar-add-row');
  ctl.append(name, budget, el('span', 'hm-ar-unit', 'dollars'), add);
  const hint = el('p', 'hm-ar-hint', 'Name it after the Console organization. Then store its key with the command its row shows.');
  hint.id = 'hmArAddHint';
  box.append(ctl, hint);
  p.addName = name;
  p.addBudget = budget;
  p.card.addEventListener('keydown', e => undoKey(p, ctx, e), true);
  return box;
}
