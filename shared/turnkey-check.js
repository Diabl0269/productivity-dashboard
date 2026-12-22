/**
 * shared/turnkey-check.js — FRO2246: every check Tal gets is turnkey (kind check-tal-should-not-get).
 *
 * `ch tasks review` already refuses wording shapes (shared/review.js checkOwnerProblem) and checks without a
 * project (checkProjectGateProblem). These rules decide by what the check carries and by the ticket, not by
 * wording, so a check that slips past the phrase lists is still refused:
 *   - AI ticket (label `ai` on it or its epic): every check carries the project or the audio the AI made.
 *   - Every check, in every repo, carries a clip, a still or audio, or a no-video reason; on a ui, website,
 *     frontend or AI ticket a reason shaped "nothing to see" is refused.
 *   - Every check was tried by the session (agentVerified, `--check-verify N=<how>`) or is Tal's own judgement
 *     (a taste question: phrased as a question, a `taste:` line, audio to hear, or names taste, hearing,
 *     hardware or consent), so only taste reaches Tal.
 * Plus the script-path guard for held-PR try steps: a script the steps name must exist where they say.
 * Pure (no fs, no DOM): the caller passes `exists`.
 */

import { openCheckEntries } from './check-entries.js';

// FRO2829: "nothing in the app to see", "nothing here to look at" too (a few words between "nothing" and "to").
export const NOTHING_TO_SEE_RE = /\bnothing (?:(?:[\w-]+ ){0,4}to (?:see|show|look at|watch|film)|visible|visual|on (?:the )?screen)\b|\bno (?:visible|visual|ui|screen|on-screen) (?:change|difference)s?\b|\bnot (?:a )?visual\b|^\s*(?:n\/?a|none|-)\s*\.?\s*$/i;
const TAL_ONLY_RE = /needs-tal|taste|\bhear|\blisten|\bby ear|hardware|consent|\bsounds?\b|\b(?:microphone|headphones|airpods|bluetooth|midi (?:controller|keyboard))\b/i;
const QUESTION_RE = /\?\s*$/;

/** Is this check Tal's own judgement (taste, hearing, hardware, consent), which no session can settle? */
export function isTalOnlyCheck(c) {
  if (!c) return false;
  const text = String(c.text || '');
  return !!(c.taste || c.audio || QUESTION_RE.test(text) || TAL_ONLY_RE.test(text));
}

export const DEFAULT_ALWAYS_ON_PORTS = [3100];
const LOCAL_PORT_RE = /\b(?:localhost|127\.0\.0\.1):(\d{2,5})\b/g;
const EVAL_RUN_LINK_RE = /\b(?:localhost|127\.0\.0\.1):\d+\/ai-evals\/#run=/i;
const COUNT_RE = /\b\d+\s+of\s+\d+\b/i;
const DECISION_RE = /\b(?:decide|decision|choose|pick|keep|ship)\b/i;
const FENCE_RE = /```[^\n]*\n?[\s\S]*?\S[\s\S]*?```/;

/** FRO2437: does the text carry a sentence that says what Tal decides (a decision word, or a question)? */
function hasDecisionSentence(text) {
  return String(text).split(/(?<=[.!?])\s+|\n+/).some(s => DECISION_RE.test(s) || /\?\s*$/.test(s.trim()));
}

/** The ticket kinds the rules depend on, from its and its epic's labels and its project. */
export function turnkeyContext({ labels = [], project = null } = {}) {
  const set = new Set((labels || []).map(l => String(l).toLowerCase()));
  const ai = set.has('ai');
  const visual = !set.has('no-ui') && (ai || set.has('ui') || project === 'website' || project === 'frontend');
  return { ai, visual };
}

/**
 * Problems with the review's checks (`items`: normalized { text, project?, video?, image?, audio?, noVideo?,
 * agentVerified?, taste? }), one line each, or [] when every check is turnkey.
 */
export function turnkeyCheckProblems(items, ctx = {}) {
  const { ai, visual } = turnkeyContext(ctx);
  const out = [];
  (items || []).forEach((c, i) => {
    if (!c) return;
    const n = i + 1;
    const head = `check ${n} ("${String(c.text || '').slice(0, 80)}")`;
    if (ai && !c.project && !c.audio) {
      out.push(`${head}: an AI ticket's check carries what the AI made: make it yourself and attach --check-project ${n}=<path> (or --check-audio ${n}=<label>=<wav>)`);
    }
    if (!c.video && !c.image && !c.audio && !c.noVideo) {
      out.push(`${head}: no clip or still: attach --check-video ${n}=<mark clip>, --check-image ${n}=<still> or --check-audio ${n}=<label>=<wav>, or say why there is nothing to see with --check-no-video ${n}=<reason>`);
    } else if (c.noVideo && visual && NOTHING_TO_SEE_RE.test(c.noVideo)) {
      out.push(`${head}: "${c.noVideo}" is not a reason on a ui, website or AI ticket: film it or attach a still (--check-video / --check-image ${n}=<path>)`);
    }
    // FRO2437: a feature-branch port dies with the branch's server; an eval run link needs its meaning beside it.
    const text = String(c.text || '');
    const always = new Set((ctx.alwaysOnPorts || DEFAULT_ALWAYS_ON_PORTS).map(Number));
    const ports = [...new Set([...text.matchAll(LOCAL_PORT_RE)].map(m => Number(m[1])))].filter(p => !always.has(p));
    const held = !!(c.heldPr || ctx.heldPr);
    if (ports.length && !(held && FENCE_RE.test(String(ctx.trySteps ?? (c.heldPr ? text : ''))))) {
      out.push(`${head}: localhost:${ports.join(', localhost:')} dies with the branch's server, so Tal cannot open it later: merge first and point the check at main (an always-on dashboard port: ${[...always].join(', ')}), or hold the PR (--held-pr) and give the exact start command in a fenced block (\`\`\`...\`\`\`) in --try-steps`);
    }
    if (EVAL_RUN_LINK_RE.test(text) && !(COUNT_RE.test(text) && hasDecisionSentence(text))) {
      out.push(`${head}: an eval run link alone says nothing: write in plain words what the run shows with counts (e.g. "new prompt draws the curve in 18 of 18 chats, old in 9 and 12 of 18") and what Tal decides, or it is not a check (put it in --tests)`);
    }
    if (!c.agentVerified && !isTalOnlyCheck(c)) {
      out.push(`${head}: you can try this one yourself: run it and pass --check-verify ${n}="<the scenario or run that proved it, what it showed>", or if only Tal can judge it, ask it as a taste question ("in the Mixer panel, is the peak field readable next to the fader?")`);
    }
  });
  return out;
}

/** The refusal text for `ch tasks review`, or null. */
export function turnkeyCheckProblem(items, ctx = {}) {
  const lines = turnkeyCheckProblems(items, ctx);
  if (!lines.length) return null;
  return `${lines.length} problem(s) keep these checks from being turnkey (only taste goes to Tal, ready to judge):\n`
    + lines.map(l => `  - ${l}`).join('\n')
    + '\n(--force "<why>" overrides and is recorded on the ticket.)';
}

/**
 * AGE215: every open check is turnkey. Runs turnkeyCheckProblems over every open check (shared/check-entries.js:
 * unticked, not handed off, on open epics and in-progress/review tickets) with its ticket's and epic's labels
 * and project. @returns {string[]} one line per problem, prefixed `<id>#<n>`.
 */
export function turnkeyOpenChecksProblems(doc) {
  const out = [];
  for (const e of openCheckEntries(doc)) {
    const labels = [...(e.task.labels || []), ...(e.epic?.labels || [])];
    const project = e.task.project || e.epic?.project || null;
    for (const l of turnkeyCheckProblems([e.check], { labels, project })) out.push(`${e.task.id}#${e.n} ${l.replace(/^check 1 /, '')}`);
  }
  return out;
}

const ABS_SCRIPT_RE = /(?:^|[\s`'"(])((?:~\/|\/)[\w.@+/-]+\.(?:sh|py|mjs|cjs|js|ts))\b/g;
const REL_SCRIPT_RE = /(?:^|[\s`'"(])((?:\.\/)?(?:scripts|tools|bin)\/[\w.@+/-]+\.(?:sh|py|mjs|cjs|js|ts))\b/g;

/**
 * FRO2246 (WEB5 "No such file"): script paths named in `text` that do not exist. `exists(absPath)` checks the disk,
 * `home` expands `~/`, and a relative `scripts/...` path is looked up under each of `roots` (skipped when none).
 * @returns {string[]} the missing paths as written
 */
export function missingScriptPaths(text, { exists, home = '', roots = [] } = {}) {
  const t = String(text ?? '');
  const missing = [];
  for (const m of t.matchAll(ABS_SCRIPT_RE)) {
    const p = m[1];
    const abs = p.startsWith('~/') ? `${home.replace(/\/$/, '')}/${p.slice(2)}` : p;
    if (!exists(abs)) missing.push(p);
  }
  if ((roots || []).length) {
    for (const m of t.matchAll(REL_SCRIPT_RE)) {
      const rel = m[1].replace(/^\.\//, '');
      if (!roots.some(r => exists(`${String(r).replace(/\/$/, '')}/${rel}`))) missing.push(m[1]);
    }
  }
  return [...new Set(missing)];
}
