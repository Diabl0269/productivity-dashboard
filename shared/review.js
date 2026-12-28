/**
 * shared/review.js — "Ready for review": shipped work waiting for Tal's own look.
 *
 * A ticket lands in the `review` section (between In progress and Done) when its PR has
 * merged. It carries:
 *   - `result`  what shipped, set by the session that shipped it (see normalizeResult)
 *   - `checks`  the "worth checking yourself" list, ticked one by one in the tracker
 * Ticking the last check moves it to Done. A ticket opened while reviewing another one
 * records `reviewOf: <id>`, so the Plan page can show the relation both ways.
 *
 * Pure (no fs, no DOM); used by the CLI, the run plan and the dashboard.
 */

import { REASON_TAG_RE } from './ask-check-overlap.js';
import { noChatReasonError } from './chat-check.js';
import { hasUnsentNotes, unsentNotes } from './review-notes.js';
import { LATER_TITLE } from './epic-ready.js';
import { isNeedsTalLine } from './proof-gate.js';
import { unresolvedInterpretations } from './interpretation-lines.js';
import { unansweredPickBlock } from './pick-close-guard.js';

export const REVIEW_SECTION = 'review';
export const REVIEW_SECTION_NAME = 'Ready for review';

const ISO_RE = /^\d{4}-\d{2}-\d{2}T/;

/** True when every check is ticked (also when there are none). */
export function allChecksTicked(task) {
  return (task?.checks || []).every(c => c && c.checked);
}

/**
 * AGE306: a review ticket is finished when it has at least one check, every check is ticked and no `needs-tal:`
 * Unverified line is left, whatever else sits on the card. PRO159: a finished row is not counted under Needs you and
 * the For you list can hide it. An unsent note stays reachable in the Notes bar and an open ask is its own card in
 * the list (`asks`), so hiding the ticket's card loses neither. The Checks tab's own rule is shared/open-checks.js.
 */
export function isFinishedReview(task) {
  return (task?.checks || []).length > 0 && allChecksTicked(task) && !hasNeedsTalLine(task);
}

/** An Unverified line only Tal can judge is still on the ticket. */
export function hasNeedsTalLine(task) {
  return (task?.result?.unverified || []).some(isNeedsTalLine);
}

/**
 * PRO159: what a finished ticket in review waits for, in words. '' while it has an open ask (that is Tal's turn).
 * The caller says whether the ticket is a finished review one, and skips tickets with an open interpretation.
 */
export function finishedWaitText(task) {
  if ((task?.asks || []).some(a => a && a.state === 'open')) return '';
  const openSubtask = (task?.subtasks || []).some(st => st && !st.checked);
  return openSubtask && !hasUnsentNotes(task) ? 'Waiting on open subtasks' : 'Waiting for the notes run';
}

/** { done, total } for a ticket's checks. A handed-over check counts as done: the check list draws it ticked (BAC305). */
export function checkProgress(task) {
  const checks = (task?.checks || []).filter(Boolean);
  return { done: checks.filter(c => c.checked || c.handedTo).length, total: checks.length };
}

/**
 * Should a review ticket move to Done now? Only after a tick in this action, so a ticket
 * with no checks doesn't jump to Done on an unrelated edit. Never while review notes are
 * still unsent (neither filed nor dismissed).
 */
export function reviewComplete(task, sectionId, { ticked }) {
  return sectionId === REVIEW_SECTION && !!ticked && allChecksTicked(task) && !hasUnsentNotes(task);
}

/**
 * PRO138: has a ticket in `sectionId` nothing left for Tal, whichever way its last check got ticked (a tick, an
 * answered ask that links the check, a bulk sweep)? At least one check, all ticked, no unsent review note, no open
 * ask, no open subtask and no unresolved `needs-tal:` Unverified line. Plain `tried:` lines and `left` lines do not hold it.
 */
export function reviewReadyToClose(task, sectionId) {
  return sectionId === REVIEW_SECTION && (task?.checks || []).length > 0 && allChecksTicked(task)
    && !hasUnsentNotes(task)
    && !(task.asks || []).some(a => a && a.state === 'open')
    && !(task.subtasks || []).some(st => st && !st.checked)
    && !(task.result?.unverified || []).some(isNeedsTalLine);
}

/**
 * PRO138: the one close for every tick path. When `task` sits in review and reviewReadyToClose, move it to done
 * (history event, optional `note`), roll its epic up and unpin what closed. Mutates `doc`.
 * Returns null when nothing moved, else { id, epics: [{ id, from, to }], unpinned: [ids] }.
 */
export function closeIfReviewComplete(doc, task, { now = new Date().toISOString(), note } = {}) {
  const row = task ? findRow(doc, task.id) : null;
  if (!row || !reviewReadyToClose(row.task, row.section)) return null;
  const epicId = epicOf(doc, row.task)?.task.id;
  if (!moveBetween(doc, row.task, REVIEW_SECTION, 'done', now)) return null;
  if (note) row.task.history[row.task.history.length - 1].note = note;
  const epics = rollUpAfterClose(doc, epicId, { now });
  const gone = new Set(epicsToUnpin(doc, row.task));
  for (const m of epics) for (const e of epicsToUnpin(doc, findRow(doc, m.id).task)) gone.add(e);
  return { id: row.task.id, epics, unpinned: unpinFromPlan(doc, [...gone]) };
}

/**
 * When the ticket shipped into review: its result's time (set when the work shipped, so a
 * backfilled result keeps its original date), else the last history move to `review`,
 * else updated.
 */
export function enteredReviewAt(task) {
  if (task?.result && typeof task.result.at === 'string') return task.result.at;
  const history = Array.isArray(task?.history) ? task.history : [];
  for (let i = history.length - 1; i >= 0; i--) {
    const h = history[i];
    if (h && h.to === REVIEW_SECTION && typeof h.at === 'string') return h.at;
  }
  return task?.updated || task?.created || '';
}

function cleanList(value, name) {
  if (value === undefined || value === null) return [];
  const list = Array.isArray(value) ? value : [value];
  return list.map((item) => {
    if (typeof item !== 'string') throw new Error(`result.${name} must be a list of strings`);
    return item.trim();
  }).filter(Boolean);
}

/**
 * Validate and tidy a ship result. Shape on the ticket:
 *   { at: ISO, shipped: string[], left?: string[], tests?: string[], ci: string,
 *     proven?: string[], kinds?: string[], unverified?: string[], risks?: string[], fixed?: string[], opened?: string[] }
 * Optional lists are omitted when empty: `left` (blocked or left over), `tests` (added or
 * changed), `proven` (how it was proven for real: clicked in the app, frames checked, audio rendered
 * and measured), `kinds` (bug kinds checked), `unverified` (major things not checked for real), `risks`, `fixed` (fixed on
 * the way) and `opened` (tickets opened). Judgment calls go in the ticket's `decisions`;
 * `ci` defaults to "all passed".
 */
export function normalizeResult(input, { now = new Date().toISOString() } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('result must be an object');
  }
  const shipped = cleanList(input.shipped, 'shipped');
  if (!shipped.length) throw new Error('result.shipped needs at least one line');
  const out = { at: typeof input.at === 'string' && ISO_RE.test(input.at) ? input.at : now, shipped };
  const left = cleanList(input.left, 'left');
  if (left.length) out.left = left;
  const tests = cleanList(input.tests, 'tests');
  if (tests.length) out.tests = tests;
  for (const key of ['proven', 'kinds', 'unverified', 'risks', 'fixed', 'opened']) {
    const list = cleanList(input[key], key);
    if (list.length) out[key] = list;
  }
  const ci = typeof input.ci === 'string' && input.ci.trim() ? input.ci.trim() : 'all passed';
  out.ci = ci;
  return out;
}

/** Schema errors for a stored result (empty when valid). */
export function resultErrors(result, ref) {
  try {
    if (result && typeof result === 'object' && typeof result.at !== 'string') {
      return [`${ref}.result.at must be an ISO string`];
    }
    normalizeResult(result);
    return [];
  } catch (e) {
    return [`${ref}.${e.message}`];
  }
}

// PRO223: a question with one of these asks for Tal's eye, whatever screen or command it names.
const TASTE_WORDS = String.raw`clear(?:ly)?|calm|readable|feels?|looks?|natural|easy|smooth|well|at a glance`;

const CHECK_OWNER_RULES = [
  // FRO2776 (kind check-tal-should-not-get, "padded check"; PRO93's check-text lint): a check is the action Tal takes and what he
  // should see. Reaching the screen is one short clause: never "run/open the app/site/project" and never the project name in brackets
  // (the Open project button carries it).
  ['a check starts from the action, not from setup: drop "run the site/app" and "open the project/app" (Tal opens it with the check\'s Open project button)', /\b(?:run|start|launch)\s+(?:the\s+)?(?:site|app)\b|\bopen the (?:project|app)\b/i],
  ['a check never repeats the project name in brackets: the Open project button carries it', /\(\s*in\s+['"‘’“”][^'"‘’“”)]+['"‘’“”]\s*\)\s*(?:[.!?:;,]|$)/i],
  ['CI or a PR being green is yours to watch and verify', /\bCI\b[^.]{0,40}\b(green|passed|passes|pass|red|build|checks?|shards?)\b|\bPR\b[^.]{0,40}\bgreen\b|\bCI (build|run)\b/i],
  ['running a command or test suite is yours to do: run it yourself and put the result in --tests', /(^|[\s:])Run:\s|\brun (the |all |a |your )?(full )?(test suite|tests?|gate|lint)\b|\bTools\/|\bgit (status|diff|log)\b|\b(npm|pnpm|node) (run |test|--test)|\bci-local\b/i],
  ['opening older or saved projects is a compatibility check you can run yourself', /\bproject saved (before|with|in)\b|\bopen (a|an|the) (saved|older|previous|old) (project|patch|file)\b|\b(older|previous|old) (project|build|version|release)s?\b/i],
  ['regressions are yours to check with tests', /\bregress(ion|ions)?\b|\bstill works?\b/i],
  ['VoiceOver checks are yours to run (see the accessibility notes)', /voice ?over/i],
  // BAC231 (kind check-tal-should-not-get): scores and rule checks are computed; Tal only listens to the song a check names.
  ['scores are automatic and nothing is rated by hand: name the one song to hear (its link) and what to listen for', /(?:^|[:;,.]\s*|\b(?:and|then|please|you)\s+)(?:score|rate|grade)\s+(?:any|an?|the|each|every|some|all|one|these|those|this|that|\d+)\b[^.]{0,60}\b(?:songs?|sections?|runs?|evals?|tracks?|answers?|results?|rows?)\b/i],
  ['a rule-check result is yours to read: read it yourself and put it in --tests', /\b(?:read|open|look at|review|check|confirm|see|verify)\b[^.]{0,80}\brule[- ]checks?\b|\brule[- ]checks?\b[^.]{0,40}\b(?:pass(?:es|ed)?|fail(?:s|ed)?|says?|results?|n\/a)\b/i],
  ['a check that waits on a merge is yours: merge the PR (when the gate allows), run what it needs yourself and attach the result; while the merge is held, use --held-pr "<why>" --try-steps "<steps>"', /\b(?:after|once|when)\s+(?:the\s+)?(?:PR|pull request)\b[^.]{0,20}\b(?:merges?|merged|lands?|landed)\b|^\s*(?:[A-Za-z]{2,6}\d+:\s*)?After\b[^.:]{0,60}\bmerges?\b/i],
  ['a "Try on branch" check needs exact steps: pass --held-pr "<why>" --try-steps "<steps and what to see>"', /^\s*(?:[A-Za-z]{2,6}\d+:\s*)?Try on branch\s+\S+?\s*(?:,?\s*then say merge or not)?\s*\.?\s*$/i],
  // PRO223 (kind check-tal-should-not-get): a flow walked on test data, what a `ch` command prints and what a command lists or
  // refuses are all things the session can run. Narrow on purpose: taste questions about the same screens still pass.
  ['a flow on a test job or ticket is yours: walk it yourself (e2e or throwaway data) and put the result in --tests', new RegExp(String.raw`^(?!.*\b(?:${TASTE_WORDS})\b).*\b(?:on|with|in|using) (?:a|an|the) (?:test|throwaway|scratch|dummy|fake) (?:job|ticket)\b`, 'i')],
  ['what a ch command prints is yours to read: run it on throwaway data and put the result in --tests', new RegExp(String.raw`^(?!.*\b(?:${TASTE_WORDS})\b)(?=.*\bch (?:tasks?|notes?|projects?) [a-z])(?=.*\b(?:does|do)\b[^?]*\b(?:reads?|shows?|says?|prints?|lists?|refuses?)\b)`, 'i')],
  ['what a command lists or refuses is yours to check: run it and put the result in --tests', /\b(?:does|will) the (?:command(?!\s+(?:palette|bar|menu|list\s+(?:read|look|feel|scan)))|CLI)\b[^?]{0,80}\b(?:lists?|refuses?|prints?|posts?|rejects?)\b/i],
  ['a design pick is a Co-task: pick ticket, so it shows in the Design round lane, not a check', /\b(pick|answer|choose)\b[^.]{0,60}\bboard\b|\bboard\b[^.]{0,30}\b(pick|answer|choose)\b/i],
];

// Rules that depend on what is attached to the check (see checkOwnerProblem's `evidence`).
// Each reason names the fix. Kept narrow: ordinary UI wording ("Press Run", "Run your finger
// along the strip", "the node snaps to the grid") must pass. `needs`: true = refused unless
// something is attached; 'project' = refused unless a project is attached; false = always.
const ID = String.raw`(?:[A-Za-z]{2,6}\d+:\s*)?`;
// BAC204: each named clip past the first is an attachment of its own (`audio` already counts the first).
const extraClips = c => Math.max((c?.clips?.length || 0) - 1, 0);
const attachmentCount = c => ['project', 'video', 'audio', 'image'].filter(k => c && c[k]).length + extraClips(c);
const mediaCount = c => ['video', 'audio', 'image'].filter(k => c && c[k]).length + extraClips(c);
/** FRO2246: a check that names a design board (not the app's own canvas or a sound design). */
export const DESIGN_BOARD_RE = /\b(?:story|design|mood|review)\s*boards?\b|\bdesign (?:canvas|round|picks?|options?)\b|\bboard (?:round|option|pick)s?\b/i;
const FILE_EXTS = String.raw`(?:wav|mp3|flac|ogg|m4a|mp4|mov|png|jpe?g|agsproj)`;
const NO_DIFFERENCE_REASON = 'a check whose answer is "no difference" is a measurement: measure it (null test, level match) and put the numbers in --tests; a check asks Tal what changed';
const CHECK_EVIDENCE_RULES = [
  {
    reason: NO_DIFFERENCE_REASON,
    needs: false,
    re: { test: (t) => NO_DIFFERENCE_RE.test(t) },
  },
  {
    reason: 'this is a measured result, not a check: put it in --tests',
    needs: false,
    re: new RegExp([
      String.raw`^\s*${ID}(?:Eval|Evals|Result|Results|Measured|Benchmark|Tests?|CI):`,
      String.raw`\bcosts?\b[^.]{0,20}\$\s?\d`,
      String.raw`\$\s?\d+(?:\.\d+)?\s*(?:per|each|total)\b`,
      String.raw`\b\d+\s*(?:/|of)\s*\d+\s+(?:tests?|checks?|songs?|cases?)?\s*pass(?:ed)?\b`,
      String.raw`\b\d+\s+(?:tests?|checks?|songs?|cases?)\s+(?:pass(?:ed)?|green)\b`,
      String.raw`\bops per song\b`,
    ].join('|'), 'i'),
  },
  {
    reason: 'there is nothing to check: use --no-checks "<reason>" instead of a placeholder check',
    needs: false,
    re: new RegExp([
      String.raw`^\s*${ID}(?:there is |there's |there are )?(?:nothing|no manual|n/a|none)\b[^.]{0,40}$`,
      String.raw`\bnothing (?:left )?to (?:check|test|verify|review)\b`,
      String.raw`\bno manual (?:check|test|step|verification)s?\b`,
      String.raw`\bno need to (?:check|test|verify)\b`,
    ].join('|'), 'i'),
  },
  {
    reason: 'it tells the reviewer to run something: run it yourself and put the result in --tests',
    needs: false,
    re: new RegExp([
      String.raw`\b(?:run|rerun|re-run|execute|launch|kick off|invoke)\s+(?:the |this |that |an? |your |our |each )?(?:[\w-]+\s+){0,2}(?:evals?|evaluations?|scripts?|commands?|benchmarks?|harness|pipeline|cli)\b`,
      String.raw`^\s*${ID}eval\b`,
      String.raw`\b(?:node|python3?|bash|sh|zsh)\s+(?:-\S+|\S*\.(?:m?js|cjs|py|sh|ts)\b|[\w.-]+/\S+)`,
      String.raw`\b(?:npm|pnpm|yarn|npx)\s+(?:run|test|install|ci|exec|start|build|-\S+|[\w@/.-]+)`,
      '`\\s*(?:bash|sh|zsh|node|npm|pnpm|npx|python3?|git|ch|curl|make|cmake|ctest|cd|\\./|/|~/)[^`]*`',
      String.raw`\b[\w-]+\.(?:sh|py|mjs)\b`,
      String.raw`\bscripts?/`,
    ].join('|'), 'i'),
  },
  {
    reason: 'it asks the reviewer to read a doc, source file or log, or run a CLI command: do it yourself and put the result in --tests',
    needs: false,
    re: new RegExp([
      String.raw`(?:^|[\s("'\x60])docs?/\S*`,
      String.raw`\b[\w.~/-]*\.(?:md|markdown|cpp|hpp|h|mm|js|mjs|ts|py|sh|json|log|txt|ya?ml|toml)\b`,
      String.raw`\b(?:run|runs|running)\s+(?:ch|gh|git|curl|make|cmake|ctest|npm|pnpm|node|docker|ssh)\s+[\w-]`,
      String.raw`\b(?:autorun|server|crash|debug|console|build|session|error|tick|stop-cause)\s+logs?\s+(?:shows?|contains?|has|lists?|prints?|says?)\b`,
    ].join('|'), 'i'),
  },
  {
    reason: 'it points at a file on disk: attach it (--check-video / --check-audio / --check-project) instead of a path',
    needs: true,
    re: new RegExp([
      String.raw`(?:^|[\s("'\x60])(?:~/|/Users/|/home/|/tmp/|/private/|/var/)\S*`,
      String.raw`\b[\w.-]+/[\w./-]*\.${FILE_EXTS}\b`,
      String.raw`\b[\w-]+\.${FILE_EXTS}\b`,
    ].join('|'), 'i'),
  },
  {
    reason: 'it is about AI-generated content: create the project with the AI yourself and attach it with --check-project',
    needs: 'project',
    re: /\bask (?:the |an? )?(?:ai|assistant|chatbot|claude)\b|\bmake (?:me )?an? ai[- ](?:song|project|patch|track|preset)\b|\bgenerate\b[^.]{0,50}\bwith (?:the )?(?:ai|assistant)\b|\b(?:ai|assistant)[- ]generated\b|\bprompt (?:the )?(?:ai|assistant)\b/i,
  },
  {
    // PRO138 (BAC106): Tal only listens. A check that has him prompt, run, re-run or generate an AI song or eval, or waits on a deploy,
    // is the session's job: render the song itself and attach the audio or project.
    reason: 'Tal only listens: render the song yourself and attach its audio/project (analytics/ai-evals/make-listen-clip.mjs)',
    needs: 'listen',
    re: new RegExp([
      String.raw`\bafter (?:the|this) next (?:[\w-]+ ){0,2}(?:deploy|deployment|release)\b`,
      String.raw`\b(?:re-?run|run|try|send)\s+(?:the\s+)?[a-z]+(?:-[a-z0-9]+)+\s+(?:solo\s+)?(?:prompt|eval|song)\b`,
      String.raw`\bre-?run\s+[a-z]+(?:-[a-z0-9]+){2,}\b`,
      String.raw`\b(?:run|re-?run) the [\w-]+ (?:solo )?prompt\b`,
      String.raw`\bgenerate\s+(?:an?|the|some|another)?\s*(?:[\w-]+\s+){0,3}(?:song|track|patch|preset|groove|beat|bassline|melody)\b`,
      String.raw`\bask (?:it |the ai |the assistant |claude )?for (?:an?|the|some)\s+(?:[\w-]+\s+){0,3}(?:song|track|patch|preset|groove|beat|bassline|melody)\b`,
    ].join('|'), 'i'),
  },
  {
    // FRO2246 (item 3, kind check-tal-should-not-get): a check describes the finished state only. "Compare with the old",
    // "previously", "louder than before" make Tal rebuild the old state; only an A/B with both sides attached may say it.
    reason: 'a check describes only the finished state: drop the before/old comparison, or make it an A/B with both sides attached (two of --check-video / --check-audio / --check-image / --check-project)',
    needs: 'ab',
    re: new RegExp([
      String.raw`\bcompared?\s+(?:it\s+|this\s+|that\s+)?(?:with|to|against)\s+(?:the\s+|how\s+it\s+)?(?:old|older|previous|earlier|last|current main|before|was)\b`,
      String.raw`\bpreviously\b`,
      String.raw`\bused to\b`,
      String.raw`\b(?:before|old)\s*(?:vs\.?|versus|->|\u2192|\/)\s*(?:after|new)\b`,
      String.raw`\bbefore and after\b`,
      String.raw`\bbefore (?:this|the) (?:change|fix|pr|ticket)\b`,
      String.raw`\bthan (?:before|it (?:was|used to be))\b`,
      String.raw`(?:^|[\s(])before:\s`,
    ].join('|'), 'i'),
  },
  {
    // FRO2246 (item 4, FRO1594#10 "what story board?"): a check that names a board or a design links it, or shows it.
    reason: 'it names a design board: link it on the check (--check-link N=<artifact url>; on a design ticket --design-link fills it), a clip alone does not say which board',
    needs: 'link',
    re: DESIGN_BOARD_RE,
  },
];

/**
 * Checks are for what only Tal can judge (look, feel, taste). Returns a reason when `text`
 * is something the shipping session should do itself, else null. `evidence` is what the check
 * carries ({ project?, video?, audio? }): a file path in the text is fine when something is
 * attached, and an AI-content check needs an attached project. Tuned so ordinary product
 * steps ("Press Run", "drag Cutoff") pass.
 */
export function checkOwnerProblem(text, evidence = {}) {
  const t = String(text ?? '');
  for (const [reason, re] of CHECK_OWNER_RULES) if (re.test(t)) return reason;
  const ev = evidence || {};
  const attached = !!(ev.project || ev.video || ev.audio || ev.image);
  for (const { reason, re, needs } of CHECK_EVIDENCE_RULES) {
    if (!re.test(t)) continue;
    if (needs === true && attached) continue;
    if (needs === 'project' && ev.project) continue;
    if (needs === 'listen' && (ev.project || ev.audio)) continue;
    if (needs === 'ab' && mediaCount(ev) >= 2) continue;
    if (needs === 'link' && ev.link) continue;
    return reason;
  }
  // Last, so a more specific refusal speaks first. A command quoted as code is one only Tal can run (a secret, an
  // install: MAR64), so only a flag in the prose counts (PRO223).
  const prose = t.replace(/```[\s\S]*?```|`[^`]*`/g, ' ');
  if (/(?:^|[\s(])--[a-z][a-z0-9]*(?:-[a-z0-9]+)*\b/i.test(prose)) return 'a command-line flag in a check is a command to run: run it yourself (quote a command only Tal can run as code)';
  return null;
}

// AGE363: review checks the reviewer should never get (a statement, a per-theme list, a gap with no highlight, a test run, test evidence for no media).
const CHECK_ID_PREFIX_RE = /^\s*[A-Z]{2,5}\d+:\s*/;
const THEME_NAMES_RE = /\b(?:obsidian|daylight|neon|warm)\b/gi;
const THEME_EACH_RE = /\b(?:each|every|all|both|per)\s+(?:of\s+the\s+)?(?:four\s+|two\s+)?themes?\b|\bin all (?:four )?themes\b|\bacross (?:all )?(?:the )?themes\b/i;
const THEME_WORD_RE = /\bthemes?\b/i;
const THEME_NAME_ONE_RE = /\b(?:obsidian|daylight|neon|warm)\b/i; // non-global: safe for .test()
const THEME_SCOPE_RE = /\b(?:in|on|under|with)\s+(?:the\s+)?[\w-]+\s+theme\b/gi;
const GAP_RE = /\b(?:gaps?|spacing|spaced|margins?|padding|align(?:s|ed|ment)?|touching|touches)\b/i;
const RUN_TESTS_RE = /\brun\b(?:\s+[\w'-]+){0,4}?\s+tests?\b/i;
const TEST_BINARY_RE = /\btest binary\b/i;
const SUITE_TEST_RE = /(?<![\w./-])[A-Z][a-z0-9]*(?:[A-Z][a-z0-9]*)+\.[A-Z][a-z0-9]*(?:[A-Z][a-z0-9]*)+(?![\w.-])/;
const NO_VIDEO_TEST_RE = /\bunit tests?\b|\btests? (?:prove|proves|show|shows|cover|covers|pass|passes)\b|\bproven by (?:a |the )?tests?\b/i;
const UNTIL_THEN_RE = /\buntil then\b/i;

function normalizeThemeText(text) {
  return String(text ?? '').replace(CHECK_ID_PREFIX_RE, '').toLowerCase().replace(THEME_SCOPE_RE, ' ').replace(THEME_NAMES_RE, ' ')
    .replace(/[^a-z0-9]+/g, ' ').trim();
}

/**
 * AGE363: lines naming why a check must not reach the reviewer, one per problem ([] when fine).
 * `items`: normalized checks. `existing`: the ticket's and its epic's open stored checks (rule 2's pair test only).
 * `fixtures` skips rule 1 (this repo's own fixture tests); rules 2-5 always run.
 */
export function checkWorthReviewerProblems(items, { existing = [], fixtures = false } = {}) {
  const out = [];
  const list = Array.isArray(items) ? items : [];
  const norms = list.map(c => normalizeThemeText(c.text));
  const existingNorms = (existing || []).map(e => ({ raw: String(e?.text ?? e ?? ''), norm: normalizeThemeText(e?.text ?? e) }));
  list.forEach((c, i) => {
    const raw = String(c.text ?? '');
    const text = raw.replace(CHECK_ID_PREFIX_RE, '');
    const head = `check ${i + 1} ("${raw.slice(0, 80)}")`;
    if (!fixtures) {
      const question = text.includes('?') || LISTEN_FOR_RE.test(text) || isPickCheckText(text) || c.taste
        || (c.heldPr && /^\s*Try on branch/i.test(text));
      if (!question) out.push(`${head}: a statement is not a check: if you verified it, put the result in --tests; if only the reviewer can judge it, ask it as a question`);
    }
    const themeList = THEME_WORD_RE.test(text) && ((text.match(THEME_NAMES_RE) || []).map(x => x.toLowerCase()).filter((x, k, a) => a.indexOf(x) === k).length >= 2);
    let themeProblem = THEME_EACH_RE.test(text) || themeList;
    // A pair "differs only by theme" when one of them names a theme and their texts, theme words and ID prefix removed, match
    // (an epic's rolled-up "<id>: <same text>" copy is not a pair).
    const strip = (t) => String(t).replace(CHECK_ID_PREFIX_RE, '').trim();
    const namesTheme = (t) => THEME_WORD_RE.test(t) || THEME_NAME_ONE_RE.test(t);
    const differsByTheme = (other) => strip(other) !== strip(raw) && (namesTheme(raw) || namesTheme(other));
    if (!themeProblem && norms[i]) {
      themeProblem = list.some((c2, j) => j !== i && norms[j] === norms[i] && differsByTheme(c2.text ?? ''))
        || existingNorms.some(e => e.norm === norms[i] && differsByTheme(e.raw));
    }
    if (themeProblem) out.push(`${head}: the session proves every theme itself (put theme stills in --tests); the reviewer gets at most one check, in one theme`);
    if (GAP_RE.test(text) && !c.image) out.push(`${head}: a gap or alignment check needs the elements outlined: attach --check-image ${i + 1}=<a still with the elements to compare outlined>`);
    if (RUN_TESTS_RE.test(text) || TEST_BINARY_RE.test(text) || SUITE_TEST_RE.test(text)) {
      out.push(`${head}: running tests is yours: run them and put the result in --tests`);
    }
    const nv = String(c.noVideo ?? '');
    if ((nv && NO_VIDEO_TEST_RE.test(nv)) || UNTIL_THEN_RE.test(nv) || UNTIL_THEN_RE.test(text)) {
      out.push(`${head}: a test is never why a check has no media; film or still it, or if nothing is reachable in the app yet it is not a check`);
    }
  });
  return out;
}

// AGE332 (Tal: "not sure what bump you're talking about"): a check with a clip is read by someone listening, not by a DSP engineer.
const LISTEN_FOR_RE = /\blisten for\b/i;
// FRO2829 (FRO2703 "sounds almost the same", FRO2579 "both sound the same"): a check whose expected answer is "no
// difference" is a measurement (a null test, a level match): the session measures it and puts the numbers in --tests.
export const NO_DIFFERENCE_RE = /\b(?:should|will|must|do(?:es)?|they|both|two|it)\s+(?:still\s+)?sound\s+(?:(?:almost|nearly|about|roughly|exactly|basically|just)\s+)?(?:the\s+same|identical|alike)\b|\bsounds?\s+(?:(?:almost|nearly|about|roughly|exactly|basically|just)\s+)?(?:the\s+same|identical)\b|\bno\s+(?:audible\s+)?difference\b|\b(?:can(?:'|no)?t|cannot)\s+hear\s+(?:a|any)\s+difference\b/i;
const LISTEN_JARGON_RE = /\b(?:resonant bump|knee|harmonics?)\b/i;
// FRO2678 (Tal: "not sure what exactly i should pick"): a pick among several clips says which words to answer with.
const WHICH_RE = /\bwhich\b/i;
const REPLY_WITH_RE = /\b(?:reply|answer) with\b/i;

/** Why a check with an audio clip is unclear to the ear, or null. */
export function listenCheckProblem(check) {
  if (!check?.audio) return null;
  const text = String(check.text ?? '');
  const jargon = LISTEN_JARGON_RE.exec(text);
  if (jargon) return `says "${jargon[0]}": use everyday words for what the ear hears (where in the clip, brighter, thinner, louder)`;
  if (NO_DIFFERENCE_RE.test(text)) return NO_DIFFERENCE_REASON;
  if (!LISTEN_FOR_RE.test(text)) return 'a sound check says what to listen for: add "Listen for <where in the clip and what each side does>"';
  if ((check.clips?.length || 0) >= 3 && WHICH_RE.test(text) && !REPLY_WITH_RE.test(text)) {
    return 'asks "which" over several clips without saying what to answer: add "Reply with <the names to choose from, or none>" and what the choice changes';
  }
  return null;
}

// PRO224: with nothing attached, the text itself must say where to look.
const PLACE_RE = /\b(?:screens?|windows?|dialogs?|pages?|panels?|cards?|menus?|submenu|buttons?|tabs?|rows?|columns?|list|sidebar|toolbar|strip|header|footer|field|slider|knobs?|faders?|toggle|switch|chips?|icons?|tooltips?|popups?|popover|badge|label|canvas|graph|board|timeline|mixer|piano roll|transport|track|lane|settings|dashboard|storybook|homepage|website|email|inbox|terminal|command|installer|account|microphone|mic|headphones|speakers?|airpods|bluetooth|controller|keyboard|trackpad|mouse|pointer|audio (?:device|interface)|phone|project|minimap|map|modules?|cables?|oscillator|filter|curve|cursor|playhead|box|notes?|dots?|blocks?|grid|editor|viewer|player|preset|theme|marker|epic|ticket|site|app|dock|notification|modal|table|chart|meter|macros?|library|search|status (?:bar|message|line)|pads?|ports?|plugins?|waveform|dropdown|select)\b/i;
const NAMED_RE = /["'\u201c\u2018`][^"'\u201d\u2019`]{2,}["'\u201d\u2019`]|https?:\/\/|~?\/[\w.-]+\/|[a-z,;:)] (?!I\b)[A-Z][\w+-]+/;
/** Why nobody could tell what a check (or needs-tal line) is about, or null. `check` = { text, project?, video?, audio?, image?, link? }. */
export function checkUnclearProblem(check) {
  if (!check || check.project || check.video || check.audio || check.clips?.length || check.image || check.link) return null;
  const text = String(check.text ?? '').replace(CHECK_ID_PREFIX_RE, '').replace(REASON_TAG_RE, '');
  if (PLACE_RE.test(text) || NAMED_RE.test(text)) return null;
  return 'it names no screen, control or device and nothing is attached, so nobody can tell what to look at: say where ("in the Mixer panel, the Reverb card") or attach the clip, still or project';
}

// FRO3237 (kind check-missing-setup-steps): "recorded with Notes on ..." is no use to someone who forgot the switch.
const SETTING_RE = /\b(?:[Ww]ith|[Ww]hile|[Ww]hen)\s+(?:the\s+)?([A-Z][\w+-]*)(?:\s+[\w+-]+){0,2}?\s+(?:is\s+)?(?:set to|turned on|turned off|enabled|disabled|off|on(?!\s+(?:the|a|an|your|this|that)\b))\b/;
const SETTING_HOW = '(?:[Cc]lick|[Pp]ress|[Tt]urn|[Ss]witch|[Cc]hoose|[Pp]ick|[Tt]ick|[Tt]oggle|[Ee]nable|[Ss]elect|[Ss]et)';
/** Why a check that depends on a setting does not say how to turn it on, or null. Attachments do not excuse it. */
export function checkSettingStepsProblem(check) {
  const text = String(check?.text ?? '').replace(CHECK_ID_PREFIX_RE, '');
  const found = SETTING_RE.exec(text);
  if (!found) return null;
  const name = found[1];
  const rest = text.replace(found[0], ' ');
  const how = new RegExp(`\\b${SETTING_HOW}\\b[^.;?]{0,60}\\b${name.replace(/[+]/g, '\\$&')}\\b`);
  if (how.test(rest)) return null;
  return `it needs the ${name} setting ("${found[0]}") and does not say how to set it: add the clicks ("in the side pane, click ${name} and choose ...")`;
}

/** Does this check or question ask to choose between lettered options, or for a design pick? */
export function asksForPick(text) {
  const t = String(text ?? '').replace(CHECK_ID_PREFIX_RE, '');
  return isPickCheckText(t) || (t.match(OPTION_LIST_RE) || []).length > 0;
}

/** Does this check text (without the "<id>: " prefix) ask Tal to pick a design option? */
export function isPickCheckText(text) {
  const t = String(text ?? '');
  // AGE329: or ends by asking for the pick ("... Comment your pick", "Comment A, B or C on the board").
  return /^\s*(Pick\b|Answer Pick\b|Open the [^.]{0,80}\bboard\b|Board shows\b)/i.test(t)
    || /\bcomment\b[^.?]{0,40}\b(?:pick|A, B or C|A or B)\b/i.test(t);
}

/**
 * Drop from `epic` the unticked pick checks that were rolled up from tickets in `blockerIds`
 * (a pick that is answered no longer needs to be checked). Returns how many were removed.
 */
export function removeStalePickChecks(epic, blockerIds) {
  if (!Array.isArray(epic?.checks) || !blockerIds?.length) return 0;
  const before = epic.checks.length;
  epic.checks = epic.checks.filter((c) => {
    if (!c || c.checked) return true;
    const text = String(c.text ?? '');
    return !blockerIds.some(id => text.startsWith(`${id}: `) && isPickCheckText(text.slice(id.length + 2)));
  });
  return before - epic.checks.length;
}

export const REVIEW_DONE_FAST_MS = 5 * 60 * 1000;

/** True when the ticket's history shows a move review -> done less than 5 minutes after it entered review. */
export function reviewClosedTooFast(task) {
  const history = Array.isArray(task?.history) ? task.history : [];
  for (let i = 0; i < history.length; i++) {
    const h = history[i];
    if (!h || h.to !== 'done' || h.from !== REVIEW_SECTION) continue;
    const doneAt = Date.parse(h.at);
    for (let j = i - 1; j >= 0; j--) {
      const e = history[j];
      if (e && e.to === REVIEW_SECTION) {
        const inAt = Date.parse(e.at);
        if (Number.isFinite(doneAt) && Number.isFinite(inAt) && doneAt - inAt <= REVIEW_DONE_FAST_MS) return true;
        break;
      }
    }
  }
  return false;
}

/**
 * Evidence paths: a check can carry a saved `project` (.agsproj) and a short `video` (.mp4),
 * each a path relative to $CH_HOME/evidence. Returns an error message, or null when valid.
 */
export function evidencePathError(value, ext, label = 'path') {
  if (typeof value !== 'string' || !value.trim()) return `${label} must be a non-empty string`;
  const p = value.trim();
  if (p.includes('\0')) return `${label} must not contain a NUL byte`;
  if (p.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('\\')) return `${label} must be relative to the evidence folder: ${p}`;
  if (p.split(/[\\/]/).some(seg => seg === '..')) return `${label} must not contain "..": ${p}`;
  if (!p.toLowerCase().endsWith(ext)) return `${label} must end with ${ext}: ${p}`;
  return null;
}

export const projectPathError = (v, label = 'project') => evidencePathError(v, '.agsproj', label);
export const CHECK_IMAGE_EXTS = ['.png', '.jpg', '.jpeg', '.gif', '.webp'];
/** FRO2246: a still on a check (any of CHECK_IMAGE_EXTS), same path rules as the other evidence. */
export function checkImagePathError(v, label = 'image') {
  const ext = CHECK_IMAGE_EXTS.find(e => String(v ?? '').trim().toLowerCase().endsWith(e));
  if (ext) return evidencePathError(v, ext, label);
  const base = evidencePathError(v, '.png', label);
  return base && !base.includes('must end with') ? base : `${label} must end with one of ${CHECK_IMAGE_EXTS.join(', ')}: ${String(v ?? '').trim()}`;
}
/** FRO2246: a check's link ({ label, url }, https only); '' when fine. */
export function checkLinkError(v, label = 'link') {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return `${label} must be { label, url }`;
  if (typeof v.url !== 'string' || !/^https:\/\/\S+$/.test(v.url.trim())) return `${label}.url must be an https URL`;
  if (v.label !== undefined && (typeof v.label !== 'string' || !v.label.trim() || v.label.length > 60)) return `${label}.label must be 1-60 characters`;
  return '';
}
/** A check link from a URL or { label, url }: { label, url }, label "Design board" by default. Throws on a bad one. */
export function toCheckLink(v) {
  const obj = typeof v === 'string' ? { url: v } : v;
  const err = checkLinkError(obj, 'check link');
  if (err) throw new Error(err);
  return { label: (obj.label || 'Design board').trim(), url: obj.url.trim() };
}
export const videoPathError = (v, label = 'video') => evidencePathError(v, '.mp4', label);
export const AUDIO_EXTS = ['.wav', '.mp3', '.m4a', '.ogg', '.flac'];
/** Audio evidence: any of AUDIO_EXTS, otherwise the same rules as video. */
export function audioPathError(v, label = 'audio') {
  const ext = AUDIO_EXTS.find(e => String(v ?? '').trim().toLowerCase().endsWith(e));
  if (ext) return evidencePathError(v, ext, label);
  const base = evidencePathError(v, '.wav', label);
  return base && base.includes('must end with') ? `${label} must end with one of ${AUDIO_EXTS.join(', ')}: ${String(v).trim()}` : base || `${label} must end with one of ${AUDIO_EXTS.join(', ')}: ${String(v).trim()}`;
}

/** Forward-slash, trimmed, no "./" or doubled slashes. */
export function tidyEvidencePath(value) {
  return String(value).trim().replace(/\\/g, '/').split('/').filter(seg => seg && seg !== '.').join('/');
}

// BAC204: a listening check shows each clip under a name, with the real thing to compare it to. `check.audio` stays the
// first clip's path (every older reader works); `check.clips` is [{ label, audio }].

/** `<label>=<path>` or `<path>` (the part after `N=`): a label has no "/" and what follows ends in an audio extension. */
export function splitLabelledAudio(value) {
  const v = String(value).trim();
  const at = v.indexOf('=');
  if (at > 0) {
    const label = v.slice(0, at).trim();
    const audio = v.slice(at + 1).trim();
    if (label && !label.includes('/') && AUDIO_EXTS.some(e => audio.toLowerCase().endsWith(e))) return { label, audio };
  }
  return { audio: v };
}

/** Why a stored or given `clips` list is malformed, or ''. */
export function clipsError(v, label = 'clips') {
  if (!Array.isArray(v) || !v.length) return `${label} must be a non-empty list of { label, audio }`;
  for (const [i, c] of v.entries()) {
    if (!c || typeof c !== 'object' || typeof c.label !== 'string' || !c.label.trim() || c.label.trim().length > 60) {
      return `${label}[${i}].label must be 1-60 characters (the clip's name, e.g. "ours")`;
    }
    const e = audioPathError(c.audio, `${label}[${i}].audio`);
    if (e) return e;
  }
  return '';
}

/** A check's `noRef` reason: why there is no second clip to compare with (3-200 chars after trim); '' when fine. */
export const noRefReasonError = (v, label = 'noRef') => {
  if (typeof v !== 'string') return `${label} must be a string (the reason there is nothing to compare with)`;
  const n = v.trim().length;
  return n < 3 || n > 200 ? `${label} must be 3-200 characters (why there is nothing to compare with), got ${n}` : '';
};

const OPTION_LIST_RE = /\b[A-H](?:(?:\s*,\s*(?:(?:or|and)\s+)?|\s*\/\s*|\s+(?:or|and)\s+)[A-H]\b)+/g;
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const namedIn = (text, label) => new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(label)}(?![\\p{L}\\p{N}])`, 'iu').test(text);

// FRO3073/FRO3074: several recordings glued into one file cannot be judged one by one.
const JOINED_CLIP_RE = /\bblip count\b|\b\d+ in order\b|\bjoined (?:clip|recording|file|take|wav)s?\b|\b(?:clips|takes|recordings) joined\b|\bA\/B joined\b/i;

// PRO224: said of any number of clips, these mean one file holds several sounds.
const JOINED_ANY_RE = new RegExp([
  String.raw`\b(?:first|second|other|last) half of (?:each|every)\b`,
  String.raw`\b(?:first|second) half\b[^?]*\b(?:first|second) half\b`,
  String.raw`\b(?:\d+|two|three|four|five|six|seven|eight) (?:parts|sounds|takes|versions) in (?:that|this) order\b`,
].join('|'), 'i');
// Said of one clip only: with separate clips, "Play old, then new" and "after a pause" are fine.
const JOINED_ONE_RE = new RegExp([
  String.raw`\bafter a (?:short )?(?:pause|gap)\b`,
  String.raw`\b(?:short )?pause between\b`,
  String.raw`\b\d+(?:\.\d+)? ?s(?:econds?)? (?:gap|of silence)\b`,
  String.raw`\b(?:already joined|joined in)\b`,
  String.raw`\bone (?:recording|clip|file) (?:in|with|of) (?:\d+|two|three|four|five|several) (?:parts|sounds|takes|versions)\b`,
].join('|'), 'i');
// "pair.wav", "demo-AB.wav", "x-joined-a-b.wav", "part-A-old-B-new.wav"; not "pair-1-real.wav" beside "pair-1-ours.wav".
const JOINED_NAME_RE = /(?:^|[-_ ])joined(?=[-_ ]|$)|(?:^|[-_ ])(?:pair|ab)$/i;
const JOINED_LETTERS_RE = /[-_ ]AB[-_ ]|[-_ ]A[-_ ].*[-_ ]B(?:[-_ ]|$)/;
// "a-then-b.wav" can be one sound that changes, so the text must also speak of two things.
const THEN_NAME_RE = /[-_ ]then[-_ ]/i;
const TWO_THINGS_RE = /\b(?:first|second)\s+(?:take|one|part|version|sound)\b|\b(?:old|new|before|after|earlier|real|ours)\b/i;
const stemOf = (p) => String(p ?? '').split('/').pop().replace(/\.[a-z0-9]+$/i, '');

/**
 * Why a question or check may not hand over a clip that joins several sounds, or ''. `audio` = the attached files' paths
 * (their names count too), `noRef` = the reason given for having nothing to compare with.
 */
export function joinedClipProblem(text, { audio = [], noRef = '' } = {}) {
  const t = `${text ?? ''}\n${noRef ?? ''}`;
  const stems = audio.map(stemOf);
  return JOINED_ANY_RE.test(t) || stems.some(s => JOINED_NAME_RE.test(s) || JOINED_LETTERS_RE.test(s) || (THEN_NAME_RE.test(s) && TWO_THINGS_RE.test(t)))
    || (audio.length < 2 && (JOINED_CLIP_RE.test(t) || JOINED_ONE_RE.test(t)))
    ? 'it describes several sounds joined into one clip: attach each separately under its own name (<label>=<path>, one per sound)'
    : '';
}

/**
 * BAC204: every clip of a new listening check has a name the text uses, and there is something to compare it with.
 * Only for checks being filed (never stored ones). `items` are normalized checks; returns the refusal text, or null.
 */
export function soundCheckNamesClipsProblem(items) {
  const bad = [];
  (items || []).forEach((c, i) => {
    if (!c || (!c.audio && !c.clips?.length)) return;
    const text = String(c.text || '');
    const clips = c.clips?.length ? c.clips : [{ audio: c.audio }];
    const labels = clips.map(x => String(x.label || '').trim()).filter(Boolean);
    const why = [];
    for (const x of clips) if (!String(x.label || '').trim()) why.push(`clip ${x.audio} has no label`);
    for (const l of labels) if (!namedIn(text, l)) why.push(`the text never names the clip "${l}"`);
    const letters = [...new Set((text.match(OPTION_LIST_RE) || []).flatMap(m => m.match(/\b[A-H]\b/g)))];
    if (letters.length > labels.length) why.push(`the text lists options ${letters.join(', ')} but only ${labels.length} labelled clip(s) are attached`);
    if (labels.length < 2 && !c.noRef) why.push('fewer than two labelled clips and no reason there is nothing to compare with');
    const joined = joinedClipProblem(text, { audio: clips.map(x => x.audio), noRef: c.noRef });
    if (joined) why.push(joined);
    if (why.length) bad.push(`  - check ${i + 1}: "${text}"\n${why.map(w => `      ${w}`).join('\n')}`);
  });
  if (!bad.length) return null;
  return `${bad.length} listening check(s) do not say which clip is which:\n${bad.join('\n')}\n`
    + 'Attach each clip under a name and use that name in the text: --check-audio N=ours=<wav> --check-audio N="real tawny owl"=<wav> '
    + '(analytics/sound-match target_sounds.py writes the pair as -1-ours.wav / -2-reference.wav). For a sound with nothing to compare, '
    + 'add --check-no-ref N=<reason>. A "needs-tal: taste:" line cannot name clips: pass it as --check instead. (--allow-check-owner overrides.)';
}

/**
 * A check as given on the CLI or in --result-json: a string or { text, project?, video?, audio?, noVideo? }.
 * Returns { text, project?, video?, audio?, noVideo? } with tidied paths; throws on a bad shape or path.
 */
export function normalizeCheckInput(item) {
  const obj = typeof item === 'string' ? { text: item } : item;
  if (!obj || typeof obj !== 'object' || Array.isArray(obj) || typeof obj.text !== 'string') {
    throw new Error('each check must be a string or an object with a text string');
  }
  const out = { text: obj.text.replace(REASON_TAG_RE, '').trim() }; // PRO224: the reason tag is for the gate, not for the reader
  for (const [key, check] of [['project', projectPathError], ['video', videoPathError], ['audio', audioPathError], ['image', checkImagePathError]]) {
    if (obj[key] === undefined || obj[key] === null || obj[key] === '') continue;
    const err = check(obj[key], `check ${key}`);
    if (err) throw new Error(err);
    out[key] = tidyEvidencePath(obj[key]);
  }
  if (obj.clips !== undefined && obj.clips !== null) {
    const err = clipsError(obj.clips, 'check clips');
    if (err) throw new Error(err);
    out.clips = obj.clips.map(c => ({ label: c.label.trim(), audio: tidyEvidencePath(c.audio) }));
    out.audio = out.clips[0].audio;
  }
  if (obj.noRef !== undefined && obj.noRef !== null && obj.noRef !== '') {
    const err = noRefReasonError(obj.noRef, 'check noRef');
    if (err) throw new Error(err);
    out.noRef = obj.noRef.trim();
  }
  if (obj.link !== undefined && obj.link !== null && obj.link !== '') out.link = toCheckLink(obj.link);
  if (obj.taste === true) out.taste = true;
  // FRO2246: `verify` says how the session ran the check itself (stored as agentVerified, like --check-verify N=<note>).
  if (obj.verify !== undefined && obj.verify !== null && obj.verify !== '') {
    if (typeof obj.verify !== 'string' || obj.verify.trim().length < 10) throw new Error('check verify must say how it was run (at least 10 characters)');
    out.agentVerified = { at: new Date().toISOString(), by: 'agent', result: 'pass', note: obj.verify.trim() };
  }
  if (obj.noVideo !== undefined && obj.noVideo !== null && obj.noVideo !== '') {
    const err = noVideoReasonError(obj.noVideo, 'check noVideo');
    if (err) throw new Error(err);
    if (out.video) throw new Error('a check cannot carry both video and noVideo (attach the video or give the reason, not both)');
    out.noVideo = obj.noVideo.trim();
  }
  if (obj.noProject !== undefined && obj.noProject !== null && obj.noProject !== '') {
    const err = noProjectReasonError(obj.noProject, 'check noProject');
    if (err) throw new Error(err);
    if (out.project) throw new Error('a check cannot carry both a project and a noProject reason (attach the project or give the reason, not both)');
    out.noProject = obj.noProject.trim();
  }
  if (obj.noChat !== undefined && obj.noChat !== null) { // FRO3102: a blank reason is refused, not ignored
    const err = noChatReasonError(obj.noChat, 'check noChat');
    if (err) throw new Error(err);
    out.noChat = obj.noChat.trim();
  }
  return out;
}

/** A check's `noProject` reason: why there is no project to open for it (3-200 chars after trim); '' when fine. */
export const noProjectReasonError = (v, label = 'noProject') => {
  if (typeof v !== 'string') return `${label} must be a string (the reason there is no project to open)`;
  const n = v.trim().length;
  return n < 3 || n > 200 ? `${label} must be 3-200 characters (why there is no project to open), got ${n}` : '';
};

/**
 * PRO100: every check a review files carries a project to open or says why it has none.
 * `items` are normalized checks ({ text, project?, noProject? }); returns the refusal text, or null.
 */
const SOUND_CHECK_RE = /\b(sound|sounds|loudness|loud|louder|quieter|quiet|hear|listen|audio|dB)\b/i;
// AGE475: "Listen" as a UI label (quoted, "the Listen group", or an item of a list of names) is not an ear check.
const LISTEN_LABEL_RE = /["'\u2018\u201c]Listen["'\u2019\u201d]|\bListen(?= (?:heading|group|chip|button|tab|filter|label)\b)|(?<=, )Listen(?=, [A-Z])/g;
const isSoundCheck = (text) => SOUND_CHECK_RE.test(String(text || '').replace(LISTEN_LABEL_RE, ''));
const SOUND_NO_PROJECT_REASON_RE = /any .{0,40}(patch|project|song|preset) works|no saved project|\bdeploy/i;

/**
 * BAC118: a sound check is a recipe, not a check, when its no-project reason says "any patch works",
 * "no saved project involved" or "needs a deploy" and it has no audio attached: Tal would have to
 * build the setup himself. Returns an error string, or null.
 */
export function soundCheckNoProjectProblem(items) {
  const bad = [];
  (items || []).forEach((c, i) => {
    if (c && !c.project && c.noProject && !c.audio && isSoundCheck(c.text)
      && SOUND_NO_PROJECT_REASON_RE.test(c.noProject)) bad.push({ n: i + 1, text: c.text, why: c.noProject });
  });
  if (!bad.length) return null;
  return `${bad.length} sound check(s) say there is no project ("any patch works", "no saved project", "needs a deploy") and carry no audio:\n`
    + bad.map(b => `  - check ${b.n}: "${b.text}" (reason: ${b.why})`).join('\n')
    + '\nRun the check yourself: build the state, attach the saved project (--check-project N=<path>) and the render Tal must hear '
    + '(--check-audio N=<label>=<path>). A check waiting on an undeployed API is not a check yet: run it against the local API or hold it. '
    + '(--force "<why>" overrides and is recorded on the ticket.)';
}

/**
 * FRO2259 (kind check-tal-should-not-get): an ear check ships its project. A sound check with no project
 * is refused whatever its no-project reason says, audio or not: Tal must be able to open and play it.
 */
export function soundCheckNeedsProjectProblem(items) {
  const bad = [];
  (items || []).forEach((c, i) => {
    if (c && !c.project && isSoundCheck(c.text)) bad.push({ n: i + 1, text: c.text });
  });
  if (!bad.length) return null;
  return `${bad.length} sound check(s) carry no project, and an ear check ships its project so Tal can open it and press play:\n`
    + bad.map(b => `  - check ${b.n}: "${b.text}"`).join('\n')
    + '\nBuild or find the project that plays it, prove it yourself (render it and read the numbers), attach it with '
    + '--check-project N=<path> and the render with --check-audio N=<label>=<path>. (--force "<why>" overrides and is recorded on the ticket.)';
}

const TWO_SIDED_RE = /\b(two|both)\b|\bours?\b.{0,30}\bthen\b.{0,30}\breference\b/i;


/**
 * FRO2260 (kind proof-misses-claim): a check whose text says "two", "both" or "ours then the reference"
 * promises two things to compare, so it must carry two attachments (e.g. a project and a clip, or split it
 * into two adjacent checks that each carry theirs and name the other as their pair).
 */
export function twoSidedCheckProblem(items) {
  const bad = [];
  (items || []).forEach((c, i) => {
    if (c && TWO_SIDED_RE.test(c.text || '') && attachmentCount(c) < 2) bad.push({ n: i + 1, text: c.text });
  });
  if (!bad.length) return null;
  return `${bad.length} check(s) say "two", "both" or "ours then the reference" but carry fewer than two attachments, so there is nothing to compare:\n`
    + bad.map(b => `  - check ${b.n}: "${b.text}"`).join('\n')
    + '\nAttach both sides (project + --check-audio N=<label>=<path>, or --check-video), or split it into two adjacent checks, one per side, '
    + 'each naming the other as its pair and carrying its own attachment. (--force "<why>" overrides and is recorded on the ticket.)';
}

export function checkProjectGateProblem(items) {
  const bare = [];
  (items || []).forEach((c, i) => { if (c && !c.project && !c.noProject) bare.push({ n: i + 1, text: c.text }); });
  if (!bare.length) return soundCheckNoProjectProblem(items) || soundCheckNeedsProjectProblem(items) || twoSidedCheckProblem(items);
  return `${bare.length} check(s) have neither a project nor a reason, and Tal opens every check from the Checks page:\n`
    + bare.map(b => `  - check ${b.n}: "${b.text}"`).join('\n')
    + '\nAttach the saved project the check was rendered from (--check-project N=<path>, N = the check number above), '
    + 'or say why there is none (--check-no-project N=<reason>, 3-200 chars, e.g. "reads a setting, no project involved"). '
    + '(--force "<why>" overrides and is recorded on the ticket.)';
}

/** A check's `noVideo` reason: why this check has no video (3-200 chars after trim); '' when fine. */
export const noVideoReasonError = (v, label = 'noVideo') => {
  if (typeof v !== 'string') return `${label} must be a string (the reason there is no video)`;
  const n = v.trim().length;
  return n < 3 || n > 200 ? `${label} must be 3-200 characters (why there is no video), got ${n}` : '';
};

/** Schema errors for a stored check's project/video/noVideo (empty when valid). */
export function checkEvidenceErrors(check, ref) {
  const errors = [];
  if (check?.project !== undefined) {
    const e = projectPathError(check.project, `${ref}.project`);
    if (e) errors.push(e);
  }
  if (check?.video !== undefined) {
    const e = videoPathError(check.video, `${ref}.video`);
    if (e) errors.push(e);
  }
  if (check?.audio !== undefined) {
    const e = audioPathError(check.audio, `${ref}.audio`);
    if (e) errors.push(e);
  }
  if (check?.clips !== undefined) {
    const e = clipsError(check.clips, `${ref}.clips`);
    if (e) errors.push(e);
    else if (check.audio !== check.clips[0].audio) errors.push(`${ref}.audio must be the first clip's path`);
  }
  if (check?.noRef !== undefined) {
    const e = noRefReasonError(check.noRef, `${ref}.noRef`);
    if (e) errors.push(e);
  }
  if (check?.image !== undefined) {
    const e = checkImagePathError(check.image, `${ref}.image`);
    if (e) errors.push(e);
  }
  if (check?.link !== undefined) {
    const e = checkLinkError(check.link, `${ref}.link`);
    if (e) errors.push(e);
  }
  if (check?.noVideo !== undefined) {
    const e = noVideoReasonError(check.noVideo, `${ref}.noVideo`);
    if (e) errors.push(e);
    if (check.video !== undefined) errors.push(`${ref} cannot carry both video and noVideo`);
  }
  if (check?.noProject !== undefined) {
    const e = noProjectReasonError(check.noProject, `${ref}.noProject`);
    if (e) errors.push(e);
  }
  if (check?.noChat !== undefined) {
    const e = noChatReasonError(check.noChat, `${ref}.noChat`);
    if (e) errors.push(e);
  }
  return errors;
}

/** The project bundle name of a check ("end.agsproj"), or ''. */
export function projectName(project) {
  return String(project || '').split('/').filter(Boolean).pop() || '';
}

/**
 * Order checks for display: checks that share a `project` sit together under one group, groups in
 * order of first appearance, then the checks without a project in their own order. Each entry keeps
 * its original check object and index, so ticking and notes still address the right check.
 * @returns {Array<{ project: string|null, items: Array<{ check, index }> }>}
 */
export function groupChecksByProject(checks) {
  const groups = [];
  const byProject = new Map();
  const loose = [];
  (checks || []).forEach((check, index) => {
    const project = check && typeof check.project === 'string' && check.project ? check.project : null;
    if (!project) { loose.push({ check, index }); return; }
    let group = byProject.get(project);
    if (!group) { group = { project, items: [] }; byProject.set(project, group); groups.push(group); }
    group.items.push({ check, index });
  });
  if (loose.length) groups.push({ project: null, items: loose });
  return groups;
}

/**
 * Add checks (strings or { text, project?, video?, audio?, clips?, noRef?, noChat?, noVideo?, agentVerified?, heldPr?, ruleOverride? }), skipping texts already on the ticket.
 * A text already present keeps its tick but gains a project/video it lacked. Returns how many were added.
 */
export function addChecks(task, texts, { now = new Date().toISOString() } = {}) {
  if (!Array.isArray(task.checks)) task.checks = [];
  const byText = new Map(task.checks.map(c => [String(c.text).trim(), c]));
  let added = 0;
  for (const raw of texts) {
    const input = typeof raw === 'object' && raw ? raw : { text: raw };
    const text = String(input.text || '').trim();
    if (!text) continue;
    const have = byText.get(text);
    if (have) {
      // BAC204: names arrive with their paths, so a re-filed check takes the labelled clips over its bare audio.
      if (input.clips && !have.clips) { have.clips = input.clips.map(c => ({ ...c })); have.audio = input.clips[0].audio; }
      if (input.noRef && !have.noRef) have.noRef = input.noRef;
      if (input.noChat && !have.noChat) have.noChat = input.noChat;
      for (const key of ['project', 'video', 'audio', 'image', 'link']) if (input[key] && !have[key]) have[key] = input[key];
      if (input.taste && !have.taste) have.taste = true;
      if (input.noVideo && !have.noVideo && !have.video) have.noVideo = input.noVideo;
      if (input.video && have.noVideo) delete have.noVideo;
      if (input.noProject && !have.noProject && !have.project) have.noProject = input.noProject;
      if (input.project && have.noProject) delete have.noProject;
      if (input.agentVerified && !have.agentVerified) have.agentVerified = input.agentVerified;
      if (input.heldPr && !have.heldPr) have.heldPr = { ...input.heldPr };
      if (input.ruleOverride && !have.ruleOverride) have.ruleOverride = input.ruleOverride;
      continue;
    }
    const check = { text, checked: false, addedAt: now };
    for (const key of ['project', 'video', 'audio', 'image', 'link']) if (input[key]) check[key] = input[key];
    if (input.clips) { check.clips = input.clips.map(c => ({ ...c })); check.audio = input.clips[0].audio; }
    if (input.noRef) check.noRef = input.noRef;
    if (input.noChat) check.noChat = input.noChat;
    if (input.taste) check.taste = true;
    if (input.noVideo && !check.video) check.noVideo = input.noVideo;
    if (input.noProject && !check.project) check.noProject = input.noProject;
    if (input.ruleOverride) check.ruleOverride = String(input.ruleOverride); // FRO2829: filed past a rule on purpose
    if (input.agentVerified) check.agentVerified = input.agentVerified;
    if (input.heldPr) check.heldPr = { ...input.heldPr };
    task.checks.push(check);
    byText.set(text, check);
    added++;
  }
  return added;
}

/** Plain lines describing a result, for `ch tasks get` and the markdown export. */
export function resultLines(result) {
  if (!result) return [];
  const lines = [];
  for (const s of result.shipped || []) lines.push(`Shipped: ${s}`);
  for (const s of result.left || []) lines.push(`Left: ${s}`);
  for (const s of result.tests || []) lines.push(`Tests: ${s}`);
  for (const s of result.proven || []) lines.push(`Proven by: ${s}`);
  for (const s of result.kinds || []) lines.push(`Bug kind: ${s}`);
  if (result.ci) lines.push(`CI: ${result.ci}`);
  for (const s of result.unverified || []) lines.push(`Unverified: ${s}`);
  for (const s of result.risks || []) lines.push(`Risk: ${s}`);
  for (const s of result.fixed || []) lines.push(`Fixed: ${s}`);
  for (const s of result.opened || []) lines.push(`Opened: ${s}`);
  return lines;
}

export function flat(doc) {
  const rows = [];
  for (const section of doc?.sections || []) {
    for (const task of section.tasks || []) rows.push({ task, section: section.id });
  }
  return rows;
}

/** Tickets opened from reviewing `id`: [{ id, title, section }] in id order of appearance. */
export function followUpsOf(doc, id) {
  return flat(doc)
    .filter(({ task }) => task.reviewOf === id)
    .map(({ task, section }) => ({ id: task.id, title: task.title, section }));
}

/**
 * Everything waiting for review, oldest first (the order it shipped in).
 * @returns {Array<{ id, title, project, parentId, enteredAt, checks: {done,total}, result, followUps, reviewOf }>}
 */
export function reviewQueue(doc) {
  const rows = flat(doc).filter(({ section }) => section === REVIEW_SECTION);
  return rows
    .map(({ task }) => ({
      id: task.id,
      title: task.title,
      project: task.project || null,
      parentId: task.parentId || null,
      reviewOf: task.reviewOf || null,
      enteredAt: enteredReviewAt(task),
      checks: checkProgress(task),
      notes: unsentNotes(task).length,
      result: task.result || null,
      followUps: followUpsOf(doc, task.id),
      finished: isFinishedReview(task),
    }))
    .sort((a, b) => (a.enteredAt < b.enteredAt ? -1 : a.enteredAt > b.enteredAt ? 1 : 0));
}

/**
 * Checks waiting on tickets that are still open, oldest first. A child's checks roll up onto its
 * epic the day it ships, but the epic only reaches Ready for review with its last child, so the
 * queue above never shows these until then.
 */
export function checksOnOpenWork(doc, { lines = new Map() } = {}) {
  const untickedOf = (task) => (task.checks || []).filter(c => c && !c.checked && !c.handedTo);
  // PRO97: `lines` (shared/needs-tal-lines.js) are needs-tal Unverified lines of done children; they count as unticked checks.
  return flat(doc)
    .filter(({ task, section }) => !CLOSED_SECTIONS.has(section) && (untickedOf(task).length || (lines.get(task.id) || []).length))
    .map(({ task }) => ({
      id: task.id,
      title: task.title,
      project: task.project || null,
      parentId: task.parentId || null,
      reviewOf: task.reviewOf || null,
      enteredAt: untickedOf(task).map(c => c.addedAt || '').sort()[0] || task.result?.at || '',
      checks: addLines(checkProgress(task), lines.get(task.id)),
      lines: lines.get(task.id) || [],
      notes: unsentNotes(task).length,
      result: task.result || null,
      followUps: followUpsOf(doc, task.id),
    }))
    .sort((a, b) => (a.enteredAt < b.enteredAt ? -1 : a.enteredAt > b.enteredAt ? 1 : 0));
}

const addLines = (progress, lines) => ({ done: progress.done, total: progress.total + (lines || []).length });

function findRow(doc, id) {
  return flat(doc).find(({ task }) => task.id === id) || null;
}

/** The nearest ancestor of `task` that is an epic, or null (standalone tickets have none). */
export function epicOf(doc, task) {
  const seen = new Set([task.id]);
  let parentId = task.parentId;
  while (parentId && !seen.has(parentId)) {
    seen.add(parentId);
    const row = findRow(doc, parentId);
    if (!row) return null;
    if (row.task.type === 'epic') return row;
    parentId = row.task.parentId;
  }
  return null;
}

/**
 * PRO160 (kind check-tal-should-not-get; FRO2504 -> FRO2522 -> FRO2591): a ticket whose note says "merged into <ID>"
 * was replaced by that ticket. When <ID> has shipped (done, review or archive), what the old ticket asked Tal to
 * check no longer exists. Returns the replacing id, or '' when the ticket is not superseded.
 */
export function supersededBy(doc, task) {
  const notes = Array.isArray(task?.notes) ? task.notes : [];
  for (let i = notes.length - 1; i >= 0; i--) {
    const m = /\bmerged into ([A-Za-z]+\d+)\b/i.exec(String(notes[i]?.text || ''));
    if (!m) continue;
    const row = findRow(doc, m[1].toUpperCase());
    if (row && (CLOSED_SECTIONS.has(row.section))) return row.task.id;
  }
  return '';
}

/**
 * PRO160: drop the unticked checks a superseded child left on its epic (they read "<child>: ...").
 * Returns the removed checks' texts; ticked checks stay as history.
 */
export function pruneSupersededChecks(doc, epic) {
  const dropped = [];
  if (!Array.isArray(epic?.checks)) return dropped;
  epic.checks = epic.checks.filter((c) => {
    const m = c && !c.checked && !c.handedTo ? /^([A-Za-z]+\d+):/.exec(String(c.text || '')) : null;
    const row = m ? findRow(doc, m[1].toUpperCase()) : null;
    if (row && supersededBy(doc, row.task)) { dropped.push(c.text); return false; }
    return true;
  });
  return dropped;
}

/** parent id -> its direct children's rows. Build once and pass it in when asking about many tickets. */
export function childIndex(doc) {
  const index = new Map();
  for (const row of flat(doc)) {
    const parent = row.task.parentId;
    if (!parent) continue;
    if (!index.has(parent)) index.set(parent, []);
    index.get(parent).push(row);
  }
  return index;
}

/** Every ticket under `epicId`, at any depth. */
export function descendantsOf(doc, epicId, index = childIndex(doc)) {
  const out = [];
  const seen = new Set([epicId]);
  const queue = [epicId];
  while (queue.length) {
    for (const row of index.get(queue.shift()) || []) {
      if (seen.has(row.task.id)) continue;
      seen.add(row.task.id);
      out.push(row);
      queue.push(row.task.id);
    }
  }
  return out;
}

/**
 * Fold a shipped child's result and checks into its epic, so the Plan page's "Ready for
 * review" holds one card per epic. Lines are prefixed with the child's id; the child keeps
 * its own result and goes to Done. Returns { epic, epicSection, added, moveEpicToReview, moveEpicToDone } for the
 * caller to apply, or null when the ticket has no epic.
 *
 * The epic moves to review once every other ticket under it is Done or Ready for review
 * An epic already in Done comes back to review only when the child added checks. An epic with
 * nothing left for Tal (epicNeedsTal: no checks, or all ticked or handed on, PRO252) goes to
 * Done (moveEpicToDone) instead of review.
 */
export function rollUpIntoEpic(doc, task, checkTexts, { now = new Date().toISOString() } = {}) {
  // checkTexts items are strings or { text, project?, video?, audio?, noVideo? }; the prefix goes on the text only.
  const found = epicOf(doc, task);
  if (!found) return null;
  const { task: epic, section: epicSection } = found;
  const prefix = (s) => `${task.id}: ${s}`;

  const result = task.result;
  const already = (epic.result?.shipped || []);
  const fresh = (result?.shipped || []).map(prefix).filter(l => !already.includes(l));
  if (result && fresh.length) {
    const mine = epic.result || { at: result.at, shipped: [], ci: result.ci || 'all passed' };
    mine.shipped = [...(mine.shipped || []), ...fresh];
    for (const key of ['left', 'tests', 'proven', 'kinds', 'unverified', 'risks', 'fixed', 'opened']) {
      const lines = (result[key] || []).map(prefix);
      if (lines.length) mine[key] = [...(mine[key] || []), ...lines];
    }
    if (mine.ci === 'all passed' && result.ci && result.ci !== 'all passed') mine.ci = prefix(result.ci);
    epic.result = mine;
  }
  removeStalePickChecks(epic, task.blockedBy);
  pruneSupersededChecks(doc, epic);
  if (supersededBy(doc, task)) checkTexts = [];
  const added = addChecks(epic, checkTexts.map((c) => (
    typeof c === 'object' && c ? { ...c, text: prefix(c.text) } : prefix(c)
  )), { now });

  const siblingsOpen = descendantsOf(doc, epic.id).some(
    ({ task: t, section }) => t.id !== task.id && t.type !== 'epic' && !CLOSED_SECTIONS.has(section),
  );
  // An epic with no checks at all (none unticked, none ever) has nothing for Tal to look at: Done, not review.
  // Left or unverified lines on its result are still for Tal, so those epics go to review.
  // PRO111: checks a run verified that need only the page or CLI (no clip, project or taste) are not Tal's either.
  const noChecks = !epicNeedsTal(epic);
  const closing = epicSection !== REVIEW_SECTION && !siblingsOpen;
  if (closing && noChecks) settleMechanicalChecks(epic, now);
  const moveEpicToDone = closing && noChecks && epicSection !== 'done';
  const moveEpicToReview = closing && !noChecks && (epicSection !== 'done' || added > 0);
  return { epic, epicSection, added, moveEpicToReview, moveEpicToDone };
}

const CLOSED_SECTIONS = new Set(['done', REVIEW_SECTION, 'archive']);

/**
 * PRO111 (Tal, 2026-11-15): a check a run verified (`agentVerified.result` pass) that is purely
 * mechanical (no clip, audio, project or taste flag, not on a held PR) needs no tick from Tal.
 * Taste, hardware and hearing checks always carry media or the taste flag and stay his.
 */
export function isMechanicalVerified(c) {
  return !!c && c.agentVerified?.result === 'pass' && !c.video && !c.audio && !c.project && !c.taste && !c.heldPr;
}

/**
 * Does anything on `epic` still need Tal: an unticked check that is not mechanical-verified, an open ask, a `needs-tal:`
 * Unverified line or an unsent review note? PRO252: a ticked or handed-on check is finished with. An epic with checks
 * also stays for an open checklist item, an open reading or an unanswered pick, which Done would take off the screen. PRO205 (Tal, 2026-12-16): plain left / tried lines are not his to act on, so they no longer
 * hold a card in review (they stay on the ticket); a card with nothing to tick and no question just hangs.
 */
export function epicNeedsTal(epic) {
  const checks = (epic.checks || []).filter(Boolean);
  return checks.some(c => !c.checked && !c.handedTo && !isMechanicalVerified(c))
    || (epic.asks || []).some(a => a && a.state === 'open')
    || hasNeedsTalLine(epic)
    || hasUnsentNotes(epic)
    || (checks.length > 0 && ((epic.subtasks || []).some(st => st && !st.checked)
      || unresolvedInterpretations(epic).length > 0
      || !!unansweredPickBlock(epic)));
}

/**
 * PRO205: a ticket (or epic) that would sit in review with 0 checks, no open ask, no `needs-tal:` line, no unsent
 * note and no open subtask has nothing for Tal: it goes to Done on every path into review.
 */
export function nothingForTal(task) {
  return (task?.checks || []).length === 0
    && !(task.asks || []).some(a => a && a.state === 'open')
    && !hasNeedsTalLine(task)
    && !hasUnsentNotes(task)
    && !(task.subtasks || []).some(st => st && !st.checked);
}

/** Tick the mechanical-verified checks of an epic that closes without Tal. Returns how many. */
export function settleMechanicalChecks(epic, now = new Date().toISOString()) {
  let n = 0;
  for (const c of epic.checks || []) {
    if (c.checked || !isMechanicalVerified(c)) continue;
    c.checked = true;
    c.checkedAt = now;
    c.checkedNote = `Verified by ${c.agentVerified.by || 'agent'}: ${c.agentVerified.note}`;
    n++;
  }
  return n;
}

/**
 * Epics to drop from the day plan now that `task` has closed (done, review or archive):
 * the ticket itself when it is an epic, and each enclosing epic once nothing under it is
 * still open. Call after the move, so sections reflect the new state.
 */
export function epicsToUnpin(doc, task) {
  const row = findRow(doc, task.id);
  if (!row || !CLOSED_SECTIONS.has(row.section)) return [];
  const out = task.type === 'epic' ? [task.id] : [];
  let found = epicOf(doc, task);
  while (found) {
    const { task: epic } = found;
    const open = descendantsOf(doc, epic.id).some(
      ({ task: t, section }) => t.type !== 'epic' && !CLOSED_SECTIONS.has(section),
    );
    if (open) break;
    out.push(epic.id);
    found = epicOf(doc, epic);
  }
  return out;
}

/** The open tickets (not epics, not done / review / archive) under `id`, at any depth: what holds an epic open. */
export function openDescendants(doc, id, index) {
  return descendantsOf(doc, id, index).filter(
    ({ task: t, section }) => t.type !== 'epic' && !CLOSED_SECTIONS.has(section),
  );
}

function moveBetween(doc, task, from, to, now) {
  const src = (doc.sections || []).find(s => s.id === from);
  const dst = (doc.sections || []).find(s => s.id === to);
  if (!src || !dst) return false;
  src.tasks = src.tasks.filter(t => t.id !== task.id);
  dst.tasks.push(task);
  task.checked = true;
  task.updated = now.slice(0, 10);
  if (!Array.isArray(task.history)) task.history = [];
  task.history.push({ at: now, event: 'moved', from, to });
  return true;
}

/**
 * An epic closes whichever way its last child closes (done, moved out to another epic, ticked
 * off in review). Starting at `epicId`, move each epic that no longer has open work under it:
 * to review when something on it still needs Tal (epicNeedsTal, or an unsent note), else straight to done; then do the same
 * for the epic above it. An epic already in review/done/archive, one with open work left, and
 * one that never had any children, result or checks stay put.
 * `closeEmptyLater` (PRO114, passed when a child was moved out): a "later"/"future" epic left with no
 * descendants closes too instead of staying open and empty.
 * Mutates `doc`; returns [{ id, from, to }] for the epics moved, innermost first.
 */
export function rollUpAfterClose(doc, epicId, { now = new Date().toISOString(), closeEmptyLater = false } = {}) {
  const moved = [];
  let row = epicId ? findRow(doc, epicId) : null;
  while (row && row.task.type === 'epic') {
    const { task: epic, section } = row;
    if (CLOSED_SECTIONS.has(section) || openDescendants(doc, epic.id).length) break;
    const hadWork = !!epic.result || (epic.checks || []).length > 0;
    const toReview = (hadWork && epicNeedsTal(epic)) || hasUnsentNotes(epic); // PRO252
    const emptiedLater = closeEmptyLater && LATER_TITLE.test(String(epic.title || ''));
    if (!hadWork && !descendantsOf(doc, epic.id).length && !emptiedLater) break;
    if (!toReview) settleMechanicalChecks(epic, now);
    const to = toReview ? REVIEW_SECTION : 'done';
    if (!moveBetween(doc, epic, section, to, now)) break;
    moved.push({ id: epic.id, from: section, to });
    row = epicOf(doc, epic);
  }
  return moved;
}

/** Drop the Nth (1-based) Unverified line of a ticket's result. Returns the removed text; throws on a bad N. */
export function resolveUnverified(task, n) {
  const list = task?.result?.unverified || [];
  if (!Number.isInteger(n) || n < 1 || n > list.length) {
    throw new Error(`--resolve-unverified N must be between 1 and ${list.length}`);
  }
  const [gone] = list.splice(n - 1, 1);
  if (!list.length) delete task.result.unverified;
  return gone;
}

/** Drop every Unverified line of a ticket's result. Returns how many were removed. */
export function clearUnverified(task) {
  const had = (task?.result?.unverified || []).length;
  if (had) delete task.result.unverified;
  return had;
}

/**
 * AGE80: a review item with no checks, no unsent notes, no needs-tal lines and no decision card of its own
 * shows on the Plan page as one compact row (id, title, tick box) instead of a full card.
 * `asks` are the grouped ask cards ({ members: [{ id }] }).
 */
export function isCompactReview(item, asks = []) {
  if (!item) return false;
  const id = String(item.id || '').toUpperCase();
  return (item.checks?.total || 0) === 0
    && !(item.notes > 0)
    && !(item.lines?.length)
    && !asks.some(card => (card.members || []).some(m => String(m.id || '').toUpperCase() === id));
}

/** Remove ids from the day plan (pins and carried) of `doc` (tasks.json shape). Returns the ids that were pinned. */
export function unpinFromPlan(doc, ids) {
  const plan = doc.meta?.dailyPlan;
  if (!plan || !ids.length) return [];
  const drop = new Set(ids);
  const was = [...(plan.taskIds || []), ...(plan.carriedIds || [])];
  const removed = [...new Set(was.filter(id => drop.has(id)))];
  if (!removed.length) return [];
  plan.taskIds = (plan.taskIds || []).filter(id => !drop.has(id));
  plan.carriedIds = (plan.carriedIds || []).filter(id => !drop.has(id));
  return removed;
}
