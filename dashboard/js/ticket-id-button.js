// A ticket id as a button that opens the ticket modal (PRO108). Shared by Home's Lanes,
// the ticket modal's check list and the ask cards. Tasks are looked up through the getter that
// tasks-main registers (via setTicketLookup), so no caller passes state around.

import * as store from './ticket-store.js';
import { openTaskDetail } from './task-detail.js';

let getState = null;
let onMissing = null;

/** Register the dashboard-state getter and what to do when an id has no ticket. */
export function setTicketLookup(getter, missing) { getState = getter; onMissing = missing; }

/**
 * Open a ticket's detail in place (no navigation); tells the user if the ticket is gone.
 * PRO162: `{ landOnChecks: true }` opens it on its review checks (Essentials tab, first open check focused).
 * AGE431: `{ landOnAsk: true }` opens it on its first open question (first answer button focused).
 */
export function openTicket(id, opts = {}) {
  const task = store.get(id);
  if (task) { openTaskDetail(task, opts.landOnChecks ? { landOnChecks: true } : opts.landOnAsk ? { landOnAsk: true } : {}); return; }
  onMissing?.(`Ticket ${id} not found`);
}

/** Is there a ticket with this id on the page? (MP3 or A4 in a check's text are not tickets.) */
export function ticketExists(id) {
  return !!store.get(id);
}

const TEXT_ID_RE = /\b[A-Z]{1,4}\d+\b/g; // same shape as shared/running.js ID_RE

/**
 * FRO2246: free text (a check, a question) as a span whose ticket ids are idButtons, so a ticket id named
 * inside a check opens that ticket. Ids with no ticket stay plain text.
 */
export function textWithIds(text, className = null, idClass = 'rp-link rp-text-id') {
  const span = document.createElement('span');
  if (className) span.className = className;
  const s = String(text ?? '');
  let last = 0;
  for (const m of s.matchAll(TEXT_ID_RE)) {
    if (!ticketExists(m[0])) continue;
    if (m.index > last) span.appendChild(document.createTextNode(s.slice(last, m.index)));
    span.appendChild(idButton(m[0], idClass));
    last = m.index + m[0].length;
  }
  if (last < s.length) span.appendChild(document.createTextNode(s.slice(last)));
  return span;
}

// The ticket window does not hand the focus back when it closes; put it back on the button that opened it.
function focusBackOnClose(btn) {
  const overlay = document.getElementById('taskDetailOverlay');
  if (!overlay) return;
  const watch = new MutationObserver(() => {
    if (!overlay.hidden) return;
    watch.disconnect();
    const lost = !document.activeElement || document.activeElement === document.body || overlay.contains(document.activeElement);
    if (lost && btn.isConnected) btn.focus({ preventScroll: true });
  });
  watch.observe(overlay, { attributes: true, attributeFilter: ['hidden'] });
}

/** AGE456: keep `host` holding one id button per open ticket of an automation; redrawn only when they change, so a poll never drops focus. */
export function syncTicketButtons(host, tickets = [], hmPrefix = 'ticket') {
  const sig = tickets.map(t => `${t.id} ${t.title}`).join('\n');
  host.hidden = !tickets.length;
  if ((host.dataset.sig || '') === sig) return;
  host.dataset.sig = sig;
  host.textContent = '';
  for (const t of tickets) {
    const btn = idButton(t.id);
    btn.title = `Open ${t.id}: ${t.title}`;
    btn.dataset.hmKey = `${hmPrefix}-${t.id}`;
    btn.addEventListener('click', () => focusBackOnClose(btn));
    host.appendChild(btn);
  }
}

/** A ticket id as a button that opens the ticket. */
export function idButton(id, className = 'rp-id rp-link') {
  const btn = document.createElement('button');
  btn.className = className;
  btn.textContent = id;
  btn.type = 'button';
  btn.title = `Open ${id}`;
  btn.setAttribute('aria-label', `Open ticket ${id}`);
  btn.dataset.ticket = id;
  btn.addEventListener('click', () => openTicket(id));
  return btn;
}
