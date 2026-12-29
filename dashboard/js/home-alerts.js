// home-alerts.js — the Overview's "Alerts" card (MAR137): messages (comments, emails) that still wait for a reply
// installs out of step with their source (BAC334) and lines on closed tickets that still wait on the owner with no
// question (PRO241), first in the grid. Nothing to tick: a row goes when its source says it is settled. Rules, clipping and the
// draft prompt are shared/home-alerts.js; the data is home-alerts-data.js. The file's text was written by
// strangers, so it only ever reaches the page through textContent. No messages and no notes: no card.

import { el, makeCard, reveal, tick, setMore, toggleMore, isOpen, refocusAfterTicket } from './home-overview-cards.js';
import { howLong } from './home-running-rows.js';
import { alertsModel, askPromptFor, draftPromptFor, noteText, subLine } from '../../shared/home-alerts.js';
import { claudeCodeSessionUrl } from '../../shared/claude-deeplink.js';
import { rememberedProject } from './home-state.js';
import { getAlertsState, onAlerts, answered, loadAlertsIfStale, startAlertsPolling, stopAlertsPolling, holdLeft, endHold } from './home-alerts-data.js';

const SHOW = 4;
const DUR = 160;
const GLIDE = 240;
const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
function setText(node, text) { if (node.textContent !== text) node.textContent = text; }

const controlsOf = li => [...li.querySelectorAll('a[href], button')].filter(n => !n.hidden);

function buildRow(p, key) {
  const li = el('li', 'hm-al-row');
  const head = el('div', 'hm-al-head');
  const parts = { chip: el('span', 'hm-al-chip', 'Reply'), who: el('span', 'hm-al-who'), kind: el('span', 'hm-al-kind'), age: el('span', 'hm-al-age') };
  head.append(parts.chip, parts.who, parts.kind, parts.age);
  parts.text = el('p', 'hm-al-text');
  parts.title = el('p', 'hm-al-title');
  const actions = el('div', 'hm-al-actions');
  parts.open = el('a', 'hm-al-open', 'Open');
  parts.open.target = '_blank';
  parts.open.rel = 'noopener noreferrer';
  parts.open.tabIndex = -1;
  parts.open.dataset.hmKey = `alert-open-${key}`;
  parts.draft = el('button', 'hm-al-draft');
  parts.draft.type = 'button';
  parts.draft.tabIndex = -1;
  parts.draft.dataset.hmKey = `alert-draft-${key}`;
  parts.draft.addEventListener('click', () => draft(p, li));
  actions.append(parts.open, parts.draft);
  li.append(head, parts.text, parts.title, actions);
  li._parts = parts;
  return li;
}

/** BAC334: "<label> are out of sync", the command to run, and Copy. */
function buildSyncRow(p, key) {
  const li = el('li', 'hm-al-row');
  const parts = { text: el('p', 'hm-al-say'), command: el('code', 'hm-al-code'), copy: el('button', 'hm-al-copy', 'Copy') };
  parts.copy.type = 'button';
  parts.copy.tabIndex = -1;
  parts.copy.dataset.hmKey = `alert-copy-${key}`;
  parts.copy.addEventListener('click', () => copy(p, li));
  const line = el('div', 'hm-al-cmd');
  line.append(parts.command, parts.copy);
  li.append(parts.text, line);
  li._parts = parts;
  return li;
}

function copy(p, li) {
  const button = li._parts.copy;
  const done = (word) => { setText(button, word); setTimeout(() => setText(button, 'Copy'), 1500); };
  const write = navigator.clipboard?.writeText(li._item.command);
  if (!write) { done('Copy failed'); return; }
  write.then(() => { done('Copied'); p.ctx?.toast('Command copied'); }, () => done('Copy failed'));
}

function fillSyncRow(li, item) {
  const x = li._parts;
  li._item = item;
  setText(x.text, `${item.label} are out of sync. Run this in a terminal:`);
  setText(x.command, item.command);
  x.copy.setAttribute('aria-label', `Copy the command that syncs ${item.label}`);
}

/** PRO241: a line left on a closed ticket: Open the ticket, or have Claude turn it into a question. */
function buildWaitRow(p, key) {
  const li = el('li', 'hm-al-row');
  const head = el('div', 'hm-al-head');
  const parts = { who: el('span', 'hm-al-who'), text: el('p', 'hm-al-text') };
  head.append(parts.who, el('span', 'hm-al-kind', 'left on a closed ticket'));
  const actions = el('div', 'hm-al-actions');
  const button = (name, cls, label, run) => {
    const b = el('button', cls, label);
    b.type = 'button';
    b.tabIndex = -1;
    b.dataset.hmKey = `alert-${name}-${key}`;
    b.addEventListener('click', run);
    actions.append(b);
    return b;
  };
  parts.open = button('open', 'hm-al-open', 'Open', () => { refocusAfterTicket(); p.ctx?.openTicket(li._item.ticket); });
  parts.ask = button('ask', 'hm-al-draft', 'Ask me', () => openSession(p, askPromptFor(li._item), 'Opening Claude to ask you'));
  li.append(head, parts.text, actions);
  li._parts = parts;
  return li;
}

function fillWaitRow(li, item) {
  const x = li._parts;
  li._item = item;
  setText(x.who, item.ticket);
  setText(x.text, item.text);
  x.open.setAttribute('aria-label', `Open ticket ${item.ticket}`);
  x.ask.setAttribute('aria-label', `Ask me: turn the line on ${item.ticket} into a question`);
}

const BUILD = { message: buildRow, sync: buildSyncRow, wait: buildWaitRow };

function fillRow(li, item, alert, now) {
  if (item.type === 'sync') { fillSyncRow(li, item); return; }
  if (item.type === 'wait') { fillWaitRow(li, item); return; }
  const x = li._parts;
  li._item = item;
  li._alert = alert;
  setText(x.who, item.author);
  x.chip.hidden = item.kind !== 'comment';
  setText(x.kind, `${item.sourceName} ${item.kind}`);
  setText(x.age, howLong(item.at, now));
  x.age.title = item.at ? new Date(item.at).toLocaleString() : '';
  setText(x.text, item.text);
  setText(x.title, item.title);
  x.title.hidden = !item.title;
  x.open.hidden = !item.url;
  if (item.url) x.open.href = item.url; else x.open.removeAttribute('href');
  x.open.setAttribute('aria-label', `Open the ${item.kind} from ${item.author} in a new tab`);
  x.draft.hidden = !alert?.draft;
  setText(x.draft, alert?.draft?.label || '');
  x.draft.setAttribute('aria-label', `${alert?.draft?.label || 'Draft'}: reply to ${item.author}`);
}

function openSession(p, prompt, say) {
  const url = claudeCodeSessionUrl(prompt, window.dashboardConfig?.claudeSessionFolder);
  if (!url) return;
  window.location.assign(url);
  p.ctx?.toast(say);
}

function draft(p, li) {
  openSession(p, draftPromptFor(li._alert, li._item), 'Opening Claude to draft a reply');
}

/** Take one row out; a focused one hands the focus to the next row, else the card heading. */
function retire(p, li, animate) {
  if (li.contains(document.activeElement)) {
    const live = n => n && !n.classList.contains('hm-run-leaving') && controlsOf(n).length;
    let next = li.nextElementSibling;
    while (next && !live(next)) next = next.nextElementSibling;
    let prev = li.previousElementSibling;
    while (prev && !live(prev)) prev = prev.previousElementSibling;
    const row = next || prev;
    (row ? controlsOf(row)[0] : p.btn).focus({ preventScroll: true });
  }
  li.classList.add('hm-run-leaving');
  li.inert = true;
  if (!animate) { li.remove(); return; }
  li.animate([{ opacity: 1, height: `${li.offsetHeight}px` }, { opacity: 0, height: '0px', paddingTop: '0px', paddingBottom: '0px' }],
    { duration: DUR, easing: 'ease', fill: 'forwards' });
  setTimeout(() => li.remove(), DUR);
}

function syncAlertRows(p, items, alerts, now) {
  const animate = !reduced() && p.card.isConnected && !p.card.hidden && !p.holding;
  const wanted = new Set(items.map(i => i.key));
  // Fill and place the rows that stay first, so a leaving row can hand its focus to a new one.
  let prev = null;
  for (const item of items) {
    let li = p.rows.get(item.key);
    const fresh = !li;
    if (fresh) { li = BUILD[item.type](p, item.key); p.rows.set(item.key, li); }
    fillRow(li, item, alerts.find(a => a.id === item.alertId), now);
    let at = prev ? prev.nextElementSibling : p.rowList.firstElementChild;
    while (at && at !== li && (at.classList.contains('hm-run-leaving') || !wanted.has(at._item?.key))) at = at.nextElementSibling;
    if (at !== li) {
      const focused = li.contains(document.activeElement) ? document.activeElement : null;
      p.rowList.insertBefore(li, at);
      focused?.focus({ preventScroll: true });
    }
    if (fresh && animate) li.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: DUR, easing: 'ease-out' });
    prev = li;
  }
  for (const [key, li] of [...p.rows]) {
    if (wanted.has(key)) continue;
    p.rows.delete(key);
    retire(p, li, animate);
  }
}

/** One note: its words, with each ticket it names as a button (PRO255). */
function noteItem(p, note, n) {
  const li = el('li', 'hm-al-note');
  for (const part of note.parts) {
    if (typeof part === 'string') { li.append(part); continue; }
    const b = el('button', 'hm-al-ticket', part.ticket);
    b.type = 'button';
    b.tabIndex = -1;
    b.dataset.hmKey = `alert-note-${n}-${part.ticket}`;
    b.setAttribute('aria-label', `Open ticket ${part.ticket}`);
    b.addEventListener('click', () => { refocusAfterTicket(); p.ctx?.openTicket(part.ticket); });
    li.append(b);
  }
  return li;
}

function syncNotes(p, notes) {
  const sig = notes.map(noteText).join('\n');
  if (p.noteSig === sig) return;
  p.noteSig = sig;
  const held = p.notes.contains(document.activeElement) ? document.activeElement.textContent : null;
  p.notes.replaceChildren(...notes.map((n, i) => noteItem(p, n, i)));
  p.notes.hidden = !notes.length;
  // A repaint that rewrites the lines must not drop the focus.
  if (held) ([...p.notes.querySelectorAll('button')].find(b => b.textContent === held) || p.btn).focus({ preventScroll: true });
}

/** The card is about to go: move the focus on, and let the rows fade with it. */
function leave(p) {
  if (p.card.contains(document.activeElement)) {
    let next = p.card.nextElementSibling;
    while (next && (next.hidden || !next.querySelector('.hm-ov-title'))) next = next.nextElementSibling;
    next?.querySelector('.hm-ov-title').focus({ preventScroll: true });
  }
  const gone = [...p.rows.values()];
  p.rows.clear();
  for (const li of gone) li.classList.add('hm-run-leaving');
  setTimeout(() => gone.forEach(li => li.remove()), DUR);
}

/** Run a change that resizes the card; the cards below glide to their new place instead of jumping. */
function glide(p, change) {
  const grid = p.card.parentElement;
  if (reduced() || p.holding || p.quiet || !grid?.offsetParent) { change(); return; }
  const cards = [...grid.children].filter(c => c !== p.card && !c.hidden);
  const before = cards.map(c => c.getBoundingClientRect().top);
  change();
  cards.map((c, i) => before[i] - c.getBoundingClientRect().top).forEach((dy, i) => {
    if (Math.abs(dy) > 1) cards[i].animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: GLIDE, easing: 'ease-out' });
  });
}

/** Fade the card out; its space closes only when the fade ends. */
function hide(p) {
  reveal(p.card, false);
  if (p.card.dataset.leaving !== 'true') return;
  p.card.getAnimations().at(-1)?.finished.then(() => {
    if (p.card.dataset.leaving === 'true') glide(p, () => { p.card.hidden = true; p.card.dataset.leaving = 'false'; });
  }, () => {});
}

function paint(p) { glide(p, () => paintNow(p)); }

function paintNow(p) {
  const { body, failed } = getAlertsState();
  const project = p.project();
  const ready = answered(project);
  const alerts = (ready && body?.alerts) || [];
  const now = Date.now();
  const isClosed = id => !!p.ctx?.doc()?.sections?.some(s => s.tasks?.some(t => t.id === id && t.checked));
  const m = ready && body ? alertsModel(body.sources, alerts, now, body.waits, isClosed) : { count: 0, items: [], notes: [] };
  if (ready && body?.waitsError) m.notes.push({ parts: [`Left-over lines on closed tickets could not be checked: ${body.waitsError}.`] });
  // A failed request must not read as "all answered" when this project has alerts.
  if (ready && failed && (alerts.length || p.ctx?.config()?.alerts?.length)) m.notes.push({ parts: ['The alerts could not be refreshed from the dashboard server.'] });
  const show = m.items.length > 0 || m.notes.length > 0;
  if (!show) {
    if (!p.card.hidden && p.card.dataset.leaving !== 'true') leave(p);
  } else {
    tick(p.count, m.count);
    setText(p.sub, subLine(m.items));
    setMore(p, Math.max(0, m.items.length - SHOW));
    syncNotes(p, m.notes);
    syncAlertRows(p, isOpen(p) ? m.items : m.items.slice(0, SHOW), alerts, now);
  }
  // Painted from the last answer, or behind the load hold: no fade. Otherwise like the sibling cards.
  if (p.quiet) p.card.hidden = !show; else if (show) reveal(p.card, true); else hide(p);
  if (ready) p.quiet = false;
}

/** Keep the grid unseen until the first alerts answer (or the cap), so a late card does not push the others down. */
function hold(p, grid) {
  const left = holdLeft();
  if (!left) return;
  p.holding = true;
  grid.classList.add('hm-ov-wait');
  p.release = () => {
    if (!p.holding) return;
    p.holding = false;
    p.quiet = false;
    clearTimeout(p.holdTimer);
    grid.classList.remove('hm-ov-wait');
    endHold();
  };
  p.holdTimer = setTimeout(p.release, left);
}

/** Mount the card into the Overview grid before `beforeNode`. `sync(ctx)` repaints at once from the last answer. */
export function mountAlerts(grid, beforeNode) {
  const c = makeCard({
    id: 'alerts', title: 'Alerts', label: 'Alerts: go to the first item', onMore: () => toggleMore(p, () => paint(p)),
    follow: () => {
      const li = p.rowList.querySelector('.hm-al-row:not(.hm-run-leaving)');
      (li ? controlsOf(li)[0] : p.notes.querySelector('button'))?.focus();
    },
  });
  const p = Object.assign(c, { ctx: null, rows: new Map(), noteSig: '', holding: false, quiet: false, offs: [] });
  p.project = () => p.ctx?.project() || rememberedProject() || '';
  c.card.classList.add('hm-ov-wide', 'hm-al-card');
  c.card.hidden = true;
  p.notes = el('ul', 'hm-al-notes');
  p.notes.setAttribute('role', 'status');
  p.notes.hidden = true;
  p.rowList = el('ul', 'hm-al-list');
  c.list.replaceWith(p.rowList);
  c.empty.remove();
  c.lead.replaceWith(p.notes);
  grid.insertBefore(c.card, beforeNode);
  startAlertsPolling();
  p.offs.push(onAlerts(() => {
    if (!answered(p.project())) return;
    paint(p);
    p.release?.();
  }));
  return {
    sync(ctx) {
      const first = !p.ctx;
      p.ctx = ctx;
      const project = p.project();
      if (first) {
        p.quiet = answered(project);
        if (!p.quiet) { hold(p, grid); p.quiet = p.holding; }
      }
      loadAlertsIfStale(project);
      paint(p);
    },
    dispose() {
      p.offs.forEach(off => off());
      clearTimeout(p.holdTimer);
      stopAlertsPolling();
      p.card.remove();
    },
  };
}
