/**
 * shared/open-check-sweep.js — FRO2829 (kind check-tal-should-not-get): every filing rule, over stored checks.
 *
 * `ch tasks review` refuses a new check that breaks a filing rule, but a check filed before a rule existed stayed
 * on its card and reached Tal (FRO1921 no project, FRO2449 "run the ... test", FRO2703 "sounds almost the same").
 * This module runs the SAME rules over checks already stored, so the review gate and the sweep cannot drift:
 * FILING_RULES is the one list, and filing-rules-sweep.test.js fails when `ch tasks review` calls a check rule
 * that is not in it.
 *
 * Used by `ch tasks review` (the card a review touches: its own and its epic's open checks, before the card
 * reaches Tal) and by `ch tasks checks --turnkey` (every open check). A check filed with `--allow-check-owner` or
 * `--force` carries `ruleOverride` and is skipped, so an accepted exception is not flagged again.
 * Pure (no fs, no DOM).
 */

import { checkOwnerProblem, checkUnclearProblem, checkSettingStepsProblem, checkWorthReviewerProblems, listenCheckProblem, soundCheckNamesClipsProblem, checkProjectGateProblem } from './review.js';
import { turnkeyCheckProblems } from './turnkey-check.js';
import { openCheckEntries } from './check-entries.js';
import { splitLeadingTicketId } from './leading-ticket-id.js';

// Left out on purpose: chatCheckProblem (shared/chat-check.js, FRO3102) judges new checks only; stored checks are
// never re-validated against it, since their projects were saved before the app could put a chat in them.

// The exemptions `ch tasks review` gives at its call sites, so whatever it just stored passes the sweep:
// a held "Try on branch" check (AGE162, gated when filed; older ones carry the generic text), the website launcher
// named in try-steps (WEB39, setup for Tal's look), and held and folded taste checks, which join after the
// project and turnkey gates (PRO100).
const HELD_TRY_RE = /^\s*(?:[A-Za-z]{2,6}\d+:\s*)?Try on branch\b/i;
const LAUNCHER_RE = /`scripts\/launch-web-branch\.sh[^`]*`/g;
const lateJoiner = (c) => !!(c.heldPr || c.taste);
const first = (s) => (s ? String(s).split('\n')[0].replace(/^\d+ (?:check|listening check)\(s\) /, '') : null);

/**
 * The rules `ch tasks review` applies to a new check, each as (check, ctx) => string[]. The names are the
 * functions the review gate calls (the drift test matches them against cli/commands/tasks.js).
 */
export const FILING_RULES = [
  { name: 'checkOwnerProblem', run: (c) => (c.heldPr && HELD_TRY_RE.test(c.text) ? []
    : [checkOwnerProblem(c.heldPr ? String(c.text).replace(LAUNCHER_RE, 'the branch site') : c.text, c)].filter(Boolean)) },
  { name: 'checkWorthReviewerProblems', run: (c, ctx) => checkWorthReviewerProblems([c], { existing: ctx.existing || [], fixtures: !!ctx.fixtures }).map(l => l.replace(/^check 1 \(".*?"\): /s, '')) },
  { name: 'checkUnclearProblem', run: (c, ctx) => (ctx.fixtures ? [] : [checkUnclearProblem(c)].filter(Boolean)) },
  { name: 'checkSettingStepsProblem', run: (c) => [checkSettingStepsProblem(c)].filter(Boolean) },
  { name: 'listenCheckProblem', run: (c) => [listenCheckProblem(c)].filter(Boolean) },
  { name: 'soundCheckNamesClipsProblem', run: (c) => [first(soundCheckNamesClipsProblem([c]))].filter(Boolean) },
  { name: 'checkProjectGateProblem', gate: 'project', run: (c) => (lateJoiner(c) ? [] : [first(checkProjectGateProblem([c]))].filter(Boolean)) },
  { name: 'turnkeyCheckProblem', gate: 'turnkey', run: (c, ctx) => (lateJoiner(c) ? [] : turnkeyCheckProblems([c], ctx)).map(l => l.replace(/^check 1 \(".*?"\): /s, '')) },
];

/**
 * Every filing rule's problems with one stored check ([] when it passes, or when it was filed with an override).
 * `ctx.off` names gates switched off the way `ch tasks review` switches them off for this repo's own fixture tests
 * (`project`, `turnkey`); `ctx.fixtures` is checkWorthReviewerProblems' own switch. Sessions run with every gate on.
 */
export function checkFilingProblems(check, ctx = {}) {
  if (!check || check.ruleOverride) return [];
  const off = new Set(ctx.off || []);
  return FILING_RULES.filter(r => !(r.gate && off.has(r.gate))).flatMap(r => r.run(check, ctx));
}

const contextOf = (e, siblings, opts) => ({
  off: opts.off, fixtures: opts.fixtures, alwaysOnPorts: opts.alwaysOnPorts,
  labels: [...(e.task.labels || []), ...(e.epic?.labels || [])],
  project: e.task.project || e.epic?.project || null,
  existing: siblings.filter(s => s !== e.check),
});

/**
 * Open checks (shared/check-entries.js) that break a filing rule: [{ id, n, text, problems }].
 * `ids` limits the sweep to those tickets' own checks (a review's card and its epic); `off` and `fixtures` as above.
 */
export function openCheckFilingProblems(doc, { ids = null, off = [], fixtures = false, alwaysOnPorts } = {}) {
  const entries = openCheckEntries(doc).filter(e => !ids || ids.includes(e.task.id));
  const byId = new Map((doc?.sections || []).flatMap(sec => sec.tasks || []).map(t => [t.id, t]));
  const out = [];
  for (const e of entries) {
    if (forcedThrough(e, byId)) continue;
    const siblings = entries.filter(x => x.task === e.task || x.task === e.epic || x.epic === e.task).map(x => x.check);
    const problems = checkFilingProblems(e.check, contextOf(e, siblings, { off, fixtures, alwaysOnPorts }));
    if (problems.length) out.push({ id: e.task.id, n: e.n, text: String(e.check.text || ''), problems });
  }
  return out;
}

/**
 * Was this check accepted by a `--force "<why>"` review (`forcedReview` on the ticket it came from: the `<ID>:` of a
 * rolled-up check, else its own), filed at or before that review? Those passed the gate on purpose.
 */
function forcedThrough(e, byId) {
  const lead = splitLeadingTicketId(e.check.text);
  const owner = (lead && byId.get(lead.id)) || e.task;
  const at = owner?.forcedReview?.at;
  if (!at) return false;
  return !e.check.addedAt || String(e.check.addedAt) <= String(at);
}

/** One line per problem, `<id>#<n> "<text>": <problem>`, as `ch tasks checks --turnkey` prints them. */
export function openCheckFilingLines(doc, opts) {
  return openCheckFilingProblems(doc, opts).flatMap(r => r.problems.map(p => `${r.id}#${r.n} ("${r.text.slice(0, 80)}"): ${p}`));
}

/**
 * PRO224: open checks about an unmerged PR whose registered build is gone, so their Open project button opens nothing
 * (a cleaned build folder; found only when the reviewer pressed it). `exists(absPath)` checks the disk.
 */
export function missingHeldBuildLines(doc, exists) {
  return openCheckEntries(doc).filter(e => e.check.heldPr?.buildApp && !exists(e.check.heldPr.buildApp))
    .map(e => `${e.task.id}#${e.n} ("${String(e.check.text || '').slice(0, 80)}"): the build of branch ${e.check.heldPr.branch || '<branch>'} is gone, so Open project opens nothing: build it again in its worktree (${e.check.heldPr.buildApp})`);
}

/** The refusal for `ch tasks review` when the card's stored checks break a rule, or null. */
export function storedChecksProblem(rows) {
  if (!rows.length) return null;
  return `${rows.length} check(s) already on this card break a filing rule and would reach Tal as they are:\n`
    + rows.map(r => `  - ${r.id}#${r.n} "${r.text.slice(0, 90)}"\n${r.problems.map(p => `      ${p}`).join('\n')}`).join('\n')
    + '\nSettle each before the card goes to Tal: fix what the line says (attach it with `ch tasks update <id> --check-project N=... / --check-video N=... / --check-no-project N="<why>"`), '
    + 'verify it yourself and drop it (`--remove-check N`, the result goes in the review\'s --tests), or rewrite it (`--remove-check N`, then file it again on this review). '
    + '(--allow-check-owner, or --force "<why>", keeps them and marks them as accepted.)';
}
