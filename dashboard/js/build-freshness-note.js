// build-freshness-note.js — the "Your app: ..." line of a Ready-for-review card (PRO42, AGE35).
// Checks each PR link through GET /api/build-freshness and rolls them up (shared/build-freshness-rollup.js);
// an epic card reads its children's links, since the epic has none of its own.

import { cardPrLinks, rollUpFreshness } from '../../shared/build-freshness-rollup.js';
import { lateSlot, lookupLanded, onReturn } from './loading.js';

// Build freshness per PR link: url -> result, or null when nothing applies. Asked again when the user
// returns to the page, the old answer staying on screen until the new one lands.
const freshnessByUrl = new Map();
const freshnessPending = new Set();

function lookUp(url) {
  if (freshnessPending.has(url) || typeof fetch !== 'function') return;
  freshnessPending.add(url);
  fetch(`/api/build-freshness?url=${encodeURIComponent(url)}`).then(r => (r.ok ? r.json() : null)).catch(() => null).then((res) => {
    freshnessPending.delete(url);
    freshnessByUrl.set(url, res && res.state ? res : null);
    lookupLanded();
  });
}

onReturn(() => { for (const url of freshnessByUrl.keys()) lookUp(url); });

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

/** True while a card has a PR link whose lookup has not answered yet. */
export function freshnessWaiting(task, tasks) {
  return typeof fetch === 'function' && cardPrLinks(task, tasks).some(({ url }) => !freshnessByUrl.has(url));
}

/**
 * The rolled-up freshness line of a review card ({ text, kind, ... }), or null while loading / when no
 * rule applies. `tasks` is every ticket (flat, dashboard shape). Fetches lazily; when a lookup lands the
 * waiting nodes fill in place (lookupLanded). (PRO100: also read per check, see check-build-ui.js.)
 */
export function buildFreshnessLine(task, tasks) {
  const links = cardPrLinks(task, tasks);
  const entries = links.map(({ ticketId, url, held }) => {
    if (!freshnessByUrl.has(url)) lookUp(url);
    return { ticketId, held, result: freshnessByUrl.has(url) ? freshnessByUrl.get(url) : undefined };
  });
  return rollUpFreshness(entries, task?.taskId);
}

function fillNote(note, line) {
  note.textContent = '';
  note.className = `rp-build rp-build-${line.kind}`;
  note.appendChild(document.createTextNode(line.unknown ? line.text : `Your app: ${line.text}`));
  if (line.staleIds) note.appendChild(document.createTextNode(`. Behind: ${line.staleIds.join(', ')}`));
  if (line.command) {
    note.appendChild(document.createTextNode('. Update: '));
    note.appendChild(el('code', null, line.command));
  }
}

/** True when a configured build rule covers one of the card's PR links, so a line will most likely come. */
function lineExpected(task, tasks) {
  const patterns = (globalThis.window?.dashboardConfig?.buildFreshness || []).map(r => r?.prPattern).filter(Boolean);
  return cardPrLinks(task, tasks).some(({ url }) => patterns.some(p => url.includes(p)));
}

/**
 * The "Your app: ..." note of a review card, or null when there is nothing to say. While the lookup is out it is
 * an empty node, filled in place when the answer lands; it holds a line's height only when one is expected, so a
 * link no rule covers never leaves a gap that closes again.
 */
export function buildFreshnessNote(task, tasks) {
  if (!buildFreshnessLine(task, tasks) && !freshnessWaiting(task, tasks)) return null;
  return lateSlot('div', (note) => {
    const line = buildFreshnessLine(task, tasks);
    const waiting = !line && freshnessWaiting(task, tasks);
    if (line) fillNote(note, line);
    else note.className = waiting && lineExpected(task, tasks) ? 'rp-build-slot' : 'rp-build-none';
    return true; // stays a slot while on screen, so a later answer repaints it
  });
}
