// held-pr-ui.js — PRO92: a check on an unmerged PR says so on the Plan page.
// A check with `heldPr: { pr, branch }` (shared/held-pr.js) gets a chip "on branch X (PR #n), not merged"
// and, when it has a project, its Open project button's tooltip says the project needs a build of that
// branch. The PR state comes from /api/pr-state (one lookup per distinct PR per page load); once it says
// MERGED the chip goes and the tooltip is restored. Silent when the server or gh cannot answer.
// FRO2246: while unmerged, when the branch has no build (/api/review-app?branch=) the buttons say so and are
// disabled ("No build of branch X"): Open project never opens main's build in its place.

import { prNumber, sweepMergedHeldPrs } from '../../shared/held-pr.js';
import { markBranchBuildMissing } from './check-evidence.js';
import { list as storeList } from './ticket-store.js';

const lookups = new Map(); // PR url -> Promise<{ state, branch }>
const builds = new Map(); // "branch\0buildApp" -> Promise<boolean missing>

/** FRO2246: does the branch have no registered build? Asked once per branch per page load; false when unknown. */
function branchBuildMissingOnce(branch, buildApp) {
  const key = `${branch}\0${buildApp || ''}`;
  if (!builds.has(key)) {
    if (typeof fetch !== 'function' || (typeof location !== 'undefined' && location.protocol === 'file:')) builds.set(key, Promise.resolve(false));
    else {
      const q = `branch=${encodeURIComponent(branch)}${buildApp ? `&buildApp=${encodeURIComponent(buildApp)}` : ''}`;
      builds.set(key, fetch(`/api/review-app?${q}`).then(r => (r.ok ? r.json() : null)).then(res => !!res?.branchMissing).catch(() => false));
    }
  }
  return builds.get(key);
}

/** The PR's { state, branch } ('OPEN', 'MERGED', ...; '' when it cannot be read); asked once per page load. */
function prInfoOnce(url) {
  if (!lookups.has(url)) {
    const none = Promise.resolve({ state: '', branch: '' });
    if (typeof fetch !== 'function' || (typeof location !== 'undefined' && location.protocol === 'file:')) lookups.set(url, none);
    else {
      lookups.set(url, fetch(`/api/pr-state?url=${encodeURIComponent(url)}`)
        .then(r => (r.ok ? r.json() : null))
        .then(res => ({ state: String(res?.state || '').toUpperCase(), branch: String(res?.branch || '') }))
        .catch(() => ({ state: '', branch: '' })));
    }
  }
  return lookups.get(url);
}
/**
 * WEB54: on Plan load, drop the held label (and with it the Run site / branch buttons) from every check whose
 * PR merged, through the normal save. One PR lookup per page load; silent when the server or gh cannot answer.
 * `commit(task)` saves; `redraw()` runs once when anything changed.
 */
export async function clearMergedHeldChecks(state, commit, redraw) {
  const tasks = storeList();
  const withHeld = tasks.filter(t => t?.heldPr?.pr || (t?.checks || []).some(c => c?.heldPr?.pr));
  if (!withHeld.length) return 0;
  const n = await sweepMergedHeldPrs(withHeld, async (url) => (await prInfoOnce(url)).state, (task) => commit(task));
  if (n) redraw?.();
  return n;
}

/** The chip text for a heldPr. */
export function heldPrText(held) {
  const n = prNumber(held.pr);
  const pr = n ? ` (PR ${n})` : '';
  return `${held.branch ? `on branch ${held.branch}` : 'on its PR branch'}${pr}, not merged`;
}

/** The tooltip for an Open project button whose project lives only on the held branch. */
export function heldPrProjectTitle(held) {
  return `This project needs a build of branch ${held.branch || 'the PR'}; main does not have the change yet`;
}

/** AGE162: the tooltip for the Open project button of a held check that has no saved project. */
export function heldPrBranchTitle(held) {
  return `Open the build of ${held.branch ? `branch ${held.branch}` : 'its PR branch'} (no saved project)`;
}

/**
 * The chip for `check` (null when it has no heldPr). `buttons` are Open project buttons (the check's
 * group header's) whose tooltip is replaced while the PR is unmerged.
 */
export function heldPrChip(check, buttons = []) {
  return heldChip(check?.heldPr, buttons);
}

/**
 * WEB56: the held data of an ask with a `mergePr`: the branch and registered build app of any of its
 * checks whose heldPr is the same PR (the ask's own `buildApp` wins; the PR lookup fills the branch later when no check carries it).
 * `checks` = the check objects the ask settles (its checkRefs resolved).
 */
export function askHeld(ask, checks = []) {
  if (!ask?.mergePr) return null;
  const key = (u) => String(u ?? '').trim().replace(/\/+$/, '').toLowerCase();
  const own = (checks || []).map(c => c?.heldPr).filter(h => h?.pr && key(h.pr) === key(ask.mergePr));
  const branch = own.find(h => h.branch)?.branch || '';
  const buildApp = ask.buildApp || own.find(h => h.buildApp)?.buildApp;
  return { pr: ask.mergePr, branch, ...(buildApp ? { buildApp } : {}) };
}

/**
 * PRO101: the same chip for an ask with a `mergePr` (its branch comes from its checks or the PR lookup).
 * `buttons` are the ask's Open project buttons; `checks` the checks it settles (WEB56).
 */
export function askHeldPrChip(ask, buttons = [], checks = []) {
  return ask?.mergePr ? heldChip(askHeld(ask, checks), buttons) : null;
}

function heldChip(held, buttons) {
  if (!held?.pr) return null;
  const chip = document.createElement('span');
  chip.className = 'rp-check-branch';
  chip.textContent = heldPrText(held);
  chip.title = held.pr;
  const was = new Map();
  // PRO101: while unmerged, Open project asks for the PR's branch build; MERGED clears it (newest main build again).
  const live = { pr: held.pr, branch: held.branch, ...(held.buildApp ? { buildApp: held.buildApp } : {}) };
  const titleOf = (b, h) => (b.branchOnly ? heldPrBranchTitle(h) : heldPrProjectTitle(h));
  for (const b of buttons) { was.set(b, b.title); b.title = titleOf(b, held); b.held = live; }
  prInfoOnce(held.pr).then(({ state, branch }) => {
    if (state === 'MERGED') {
      chip.remove();
      // AGE162: a branch-only button has nothing to open on main (no project), so it goes.
      for (const [b, title] of was) { if (b.branchOnly) { b.remove(); continue; } b.title = title; b.held = null; }
      return;
    }
    if (!live.branch && branch) {
      live.branch = branch;
      chip.textContent = heldPrText(live);
      for (const b of was.keys()) b.title = titleOf(b, live);
    }
    // FRO2246: while unmerged, a missing branch build is shown plainly on the buttons, never replaced by main's build.
    if (live.branch && was.size) {
      return branchBuildMissingOnce(live.branch, live.buildApp).then((missing) => {
        if (missing) markBranchBuildMissing([...was.keys()], live.branch);
      });
    }
    return null;
  });
  return chip;
}
