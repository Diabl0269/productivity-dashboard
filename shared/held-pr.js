/**
 * shared/held-pr.js — PRO92: a check on an unmerged PR says so.
 *
 * `ch tasks review --held-pr "<why>"` leaves the ticket's PR open on purpose, so every check of
 * that review is about a build of the PR's branch, not main. Each such check carries
 *   heldPr: { pr: <GitHub PR URL>, branch: <branch name, may be empty> }
 * and the Plan page shows "on branch X (PR #n), not merged" beside it until the PR merges.
 * `clearMergedHeldPrs` drops the label once the PR is MERGED (`ch tasks asks --refresh`);
 * `sweepMergedHeldPrs` is the same clearing for the Plan page, which runs it on every load (WEB54) so a
 * merged check stops offering a branch launcher without anyone running `--refresh`.
 *
 * A PR linked after the review is stamped by `stampHeldPr` (`ch tasks update --add-link`, `ask --merge-pr`).
 *
 * Pure (no fs, no DOM); used by the CLI, the schema and the dashboard.
 */

import { mergePrError } from './asks.js';

/** Schema error for one check's `heldPr` (prefix `r` names it), or ''. */
export function heldPrError(v, r) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return `${r} must be an object { pr, branch }`;
  if (typeof v.pr !== 'string' || mergePrError(v.pr)) return `${r}.pr must be a GitHub pull request URL`;
  if (typeof v.branch !== 'string') return `${r}.branch must be a string (may be empty)`;
  if (v.buildApp !== undefined && (typeof v.buildApp !== 'string' || !v.buildApp)) return `${r}.buildApp must be a non-empty string (the branch build's .app path)`;
  return '';
}

/** A well-formed `{ pr, branch, buildApp? }` copy of a stored heldPr, or null (the dashboard loader). */
export function cleanHeldPr(v) {
  return heldPrError(v, 'heldPr') ? null : { pr: v.pr, branch: v.branch, ...(v.buildApp ? { buildApp: v.buildApp } : {}) };
}

/** "#12" for a pull request URL, or ''. */
export function prNumber(url) {
  const m = /\/pull\/(\d+)/.exec(String(url ?? ''));
  return m ? `#${m[1]}` : '';
}

/**
 * Drop `heldPr` from the checks of `task` (and `task.heldPr`) whose PR has merged.
 * `prState(url)` returns { state } (e.g. 'MERGED') or { error }; errors leave the label.
 * Mutates `task`; returns [{ pr, branch }], one per distinct PR cleared.
 */
export function clearMergedHeldPrs(task, prState) {
  const cleared = new Map();
  const merged = new Map(); // url -> boolean, one lookup per PR
  const isMerged = (url) => {
    if (!merged.has(url)) merged.set(url, String((prState(url) || {}).state || '').toUpperCase() === 'MERGED');
    return merged.get(url);
  };
  for (const c of task?.checks || []) {
    if (!c?.heldPr?.pr || !isMerged(c.heldPr.pr)) continue;
    if (!cleared.has(c.heldPr.pr)) cleared.set(c.heldPr.pr, { pr: c.heldPr.pr, branch: c.heldPr.branch || '' });
    delete c.heldPr;
  }
  if (task?.heldPr?.pr && isMerged(task.heldPr.pr)) {
    if (!cleared.has(task.heldPr.pr)) cleared.set(task.heldPr.pr, { pr: task.heldPr.pr, branch: task.heldPr.branch || '' });
    delete task.heldPr;
  }
  return [...cleared.values()];
}

/**
 * WEB54: the Plan-load twin of `ch tasks asks --refresh`. `lookup(url)` resolves to the PR's state string
 * ('MERGED', 'OPEN', '' when unknown); each distinct PR is asked once. Every task in `tasks` whose held
 * checks point at a merged PR loses the label (mutated in place), then `onCleared(task, cleared)` runs so
 * the caller can save. Resolves to the number of tasks changed. A failed lookup leaves the label.
 */
export async function sweepMergedHeldPrs(tasks, lookup, onCleared) {
  const urls = new Set();
  for (const t of tasks || []) {
    for (const c of t?.checks || []) if (c?.heldPr?.pr) urls.add(c.heldPr.pr);
    if (t?.heldPr?.pr) urls.add(t.heldPr.pr);
  }
  const states = new Map();
  await Promise.all([...urls].map(async (u) => { try { states.set(u, String((await lookup(u)) || '').toUpperCase()); } catch { states.set(u, ''); } }));
  let changed = 0;
  for (const t of tasks || []) {
    const cleared = clearMergedHeldPrs(t, (u) => ({ state: states.get(u) || '' }));
    if (cleared.length) { changed += 1; onCleared?.(t, cleared); }
  }
  return changed;
}

const OTHER_TICKET_PREFIX = /^([A-Za-z]{1,8}\d+):\s/;
const prKey = (url) => String(url ?? '').trim().replace(/\/+$/, '').toLowerCase();

/** The unticked checks a PR of `task` is about: its own, plus its "<id>: " copies on `epic`. */
export function heldPrCandidates(task, epic) {
  const open = (c) => c && !c.checked && !c.handedTo;
  // On an epic, a check prefixed with another ticket's id belongs to that child's PR, not the epic's.
  const own = (task?.checks || []).filter(open).filter(c => {
    const m = OTHER_TICKET_PREFIX.exec(String(c.text));
    return !(task.type === 'epic' && m && m[1] !== task.id);
  });
  const rolled = (epic?.checks || []).filter(c => open(c) && String(c.text).startsWith(`${task?.id}: `));
  return { own, rolled };
}

/** The first `buildApp` any check, ticket or ask of `doc` holds for this PR, or undefined. */
export function buildAppForPr(doc, pr) {
  const key = prKey(pr);
  for (const s of doc?.sections || []) {
    for (const t of s.tasks || []) {
      const holders = [...(t.checks || []).map(c => c?.heldPr), t.heldPr, ...(t.asks || []).map(a => ({ pr: a?.mergePr, buildApp: a?.buildApp }))];
      const hit = holders.find(h => h?.buildApp && prKey(h.pr) === key);
      if (hit) return hit.buildApp;
    }
  }
  return undefined;
}

/**
 * Label the candidate checks of `task` (see heldPrCandidates) with `{ pr, branch, buildApp? }`.
 * A check that already has a `heldPr` keeps it; only a missing `buildApp` of this same PR is filled in.
 * Mutates the checks; returns { own, rolled }: how many changed on the ticket and on the epic.
 */
export function stampHeldPr({ task, epic, pr, branch, buildApp }) {
  const stamp = (checks) => checks.filter((c) => {
    if (!c.heldPr) {
      c.heldPr = { pr, branch: branch || '', ...(buildApp ? { buildApp } : {}) };
      return true;
    }
    if (buildApp && !c.heldPr.buildApp && prKey(c.heldPr.pr) === prKey(pr)) {
      c.heldPr.buildApp = buildApp;
      return true;
    }
    return false;
  }).length;
  const { own, rolled } = heldPrCandidates(task, epic);
  return { own: stamp(own), rolled: stamp(rolled) };
}
