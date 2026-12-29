// check-build-ui.js — PRO100: next to a check's Open project button, the exact app build it opens in
// and whether that build has the change. Nothing is shown when no build is configured or known.

import { checkBuildInfo, noProjectLine } from '../../shared/check-build.js';
import { buildFreshnessLine } from './build-freshness-note.js';
import { lateSlot, lookupLanded, onReturn } from './loading.js';
import { splitLeadingTicketId } from '../../shared/leading-ticket-id.js';

const reviewApps = new Map(); // project -> null (none configured), { app, builtAt } or { app: null, tooOld }
const pending = new Set();

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function loadReviewApp(project, again = false) {
  if ((reviewApps.has(project) && !again) || pending.has(project) || typeof fetch !== 'function') return;
  pending.add(project);
  fetch(`/api/review-app?project=${encodeURIComponent(project)}`).then(r => (r.ok ? r.json() : null)).catch(() => null).then((res) => {
    pending.delete(project);
    if (res || !again) reviewApps.set(project, res && (res.app || res.tooOld) ? res : null); // a failed re-ask keeps the old answer
    lookupLanded();
  });
}

onReturn(() => { for (const project of reviewApps.keys()) loadReviewApp(project, true); });

function fillChip(chip, info) {
  chip.textContent = '';
  chip.className = 'rp-check-build';
  chip.appendChild(el('span', 'rp-check-muted', 'Build: '));
  if (info.app) chip.appendChild(el('code', null, info.app));
  if (info.text) chip.appendChild(el('span', `rp-check-build-${info.state}`, info.app ? ` (${info.text})` : info.text));
  chip.title = info.title || `Open project opens in ${info.app}${info.builtAt ? `, built ${info.builtAt.slice(0, 16).replace('T', ' ')}` : ''}`;
}

/**
 * The build chip of one check (path + "in your build" / "needs a newer build"), or null. `tasks` is every ticket
 * (flat). The chip is an empty node until the lookups answer, then fills in place.
 */
export function checkBuildChip(task, check, tasks) {
  // FRO2246: a held check opens its branch's build (held-pr-ui owns that); never name main's newest build on it.
  if (!check?.project || check.heldPr) return null;
  loadReviewApp(check.project);
  if (reviewApps.get(check.project) === null) return null;
  // An epic's "<ID>: ..." check is about that child's PR only: one behind sibling must not mark them all.
  const lead = splitLeadingTicketId(check.text);
  const subject = (lead && (tasks || []).find(t => t?.taskId === lead.id)) || task;
  return lateSlot('span', (chip) => {
    const info = checkBuildInfo(check, reviewApps.get(check.project), buildFreshnessLine(subject, tasks));
    if (info) fillChip(chip, info);
    return true; // stays a slot while on screen, so a later answer repaints it
  });
}

/** The muted "No project: <reason>" span of a check filed without a project, or null. */
export function noProjectNote(check) {
  const text = noProjectLine(check);
  return text ? el('span', 'rp-check-muted', text) : null;
}
