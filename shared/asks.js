/**
 * shared/asks.js — "Asks for you": decisions a session left for Tal (PRO73, PRO86).
 *
 * An ask is a choice between options, never a thing to look at (those are checks on the epic's
 * review card). It lives on the ticket as `asks`:
 *   asks: [{ n, at, text, by?, mergePr?, options?: [{ key, text }], recommend?, details?, buildApp? (a merge ask's branch .app),
 *            media?: { video?, audio?, clips?: [{ label, audio }] (several recordings, one player each; audio is the first), image?, project?, board? }, evalRun?: { label, url }, sameAs?, checkRefs?: [{ id, text }], notSame?,
 *            state, answer?, resolvedAt?, filedAs? }]
 *   readBy (MAR38): short slug of an automation job that reads the answer (`ch tasks ask --read-by`); such an ask is never
 *   "finished" outside done / archive, so a typed answer stays a decision and is never filed as a note or follow-up ticket.
 *   filedAs (PRO102, PRO104): where a free-text answer nobody will read went: the review note handle
 *   ("T1#2") or the ticket id the notes run filed; a filed ask is never listed or filed again.
 *   checkRefs (PRO90): checks (ticket id + exact text) that put the same judgement; they hide while the ask
 *   is open and tick themselves when it is answered or done (tickLinkedChecks); notSame says why a check
 *   that looks alike is a different judgement.
 *   state: 'open' | 'answered' | 'done' | 'dismissed' | 'parked'
 * evalRun (AGE244): the eval run behind a deploy ask, `{ label, url }` (the eval viewer's run page); a merge ask that
 *   mentions "prompt v<N>" needs it, or says `no eval ran: <why>` in its details (evalRunProblem).
 * A new ask's text is at most 140 characters (the rest goes in `details`, which is required: at least
 * ASK_DETAILS_MIN characters; a question about something seen or heard also needs media); media paths are
 * relative to $CH_HOME/evidence, like review evidence. A taste question ("taste: ...") is never
 * an ask: it is a check on the epic (`ch tasks review`, cli/lib/taste-checks.js). Adding an ask
 * sets the ticket's `waitingOn` to Tal; resolving it clears that.
 *
 * Decisions the Plan page's "For you" list shows (openAsks), only while the work is open (inbox / todo / in-progress / review):
 *   - the ticket's own open asks, while the ticket or its epic is open
 *   - older tickets' Left lines ending in "?" or saying "Merge it" (key L<i>), while the ticket is open;
 *     a legacy merge ask takes the PR link from the ticket's links and closes once that PR merges
 *   - an open ticket whose `waitingOn` names Tal (key W)
 * needs-tal Unverified lines are not asks: they roll up as checks on the epic's review card.
 * Rows with the same question (normalized text) or joined by `sameAs` show as one card
 * (groupAsks), as does a waiting-on line about another ticket's question (PRO233); answering one answers them all.
 *
 * Answering records a decision and clears waitingOn. On a finished ticket (ticked, done / archived, or
 * open with no live run: PRO102) a free-text answer adds a review note instead, which is filed as a
 * follow-up ticket (shared/review-filing.js); an option pick is only a decision. Park records the
 * reason and moves the ticket to backlog.
 *
 * Pure (no fs, no DOM); used by the CLI and the dashboard.
 */

import {
  evidencePathError, videoPathError, audioPathError, projectPathError, tidyEvidencePath, epicOf, clipsError, joinedClipProblem,
} from './review.js';
import { addReviewNote } from './review-notes.js';
import { autoMergeProblem, cleanSha } from './ask-auto-merge.js';
import { START_NOW_MARK, startsSession } from './ask-start-now.js';
import { tagError, tagOfAsk } from './ask-tags.js';
import { epicsToUnpin, unpinFromPlan, closeIfReviewComplete, isPickCheckText } from './review.js';
import { planFiling, applyFiling } from './review-filing.js';

export const ASK_STATES = ['open', 'answered', 'done', 'dismissed', 'parked'];
const RESOLVED_STATES = ['answered', 'done', 'dismissed', 'parked'];
const RESOLVED_KINDS = ['left', 'needs-tal', 'interpretation']; // interpretation: shared/interpretations.js (PRO96)
/** Sections where work is still open: an ask outside them is stale. */
export const ASK_OPEN_SECTIONS = ['inbox', 'todo', 'in-progress', 'review'];
const CLOSED_SECTIONS = ['done', 'archive'];

/**
 * `isLive(task)` for resolveAsk / answerAsk: true when one of `liveEpics` (the dispatcher's live runs) is
 * the ticket itself or its epic. Pass the doc the ticket sits in.
 */
export function liveOwnerOf(doc, liveEpics = []) {
  const live = new Set((liveEpics || []).map(x => String(x).toUpperCase()));
  return (task) => {
    if (!task) return false;
    if (live.has(String(task.id).toUpperCase())) return true;
    const epic = epicOf(doc, task);
    return !!epic && live.has(String(epic.task.id).toUpperCase());
  };
}

/**
 * Is `task` finished, so nobody will read an answer on it: ticked, done / archived, or open with no live run.
 * A ticket in review is Tal's own queue: its answered asks are picked up by the notes run (PRO104) instead.
 */
function isFinished(task, section, isLive, readBy) {
  if (section === 'review') return false;
  if (CLOSED_SECTIONS.includes(section)) return true;
  if (readBy) return false; // MAR38: a job reads the answer, whatever the run state
  if (task?.checked === true) return true;
  return typeof isLive === 'function' && !isLive(task);
}
/** A new question's length cap; longer context goes in --details. */
export const ASK_TEXT_MAX = 140;
const STORED_TEXT_MAX = 1000; // older asks were longer; the schema still accepts them
const OPTION_MAX = 200;
const DETAILS_MAX = 4000;
const NO_MEDIA_MAX = 200;
/** A new question's --details must be at least this long: which screen or card, what to try, why it matters. */
export const ASK_DETAILS_MIN = 60;

const MERGE_WORD_RE = /\bmerg(e|es|ing)\b/i;
const PR_REF_RE = /(\bPR\s*#?\d+|#\d+|\/pull\/\d+)/i;

/** AGE346: does this text ask for a PR merge? */
export function namesPrMerge(text) {
  const t = String(text ?? '');
  return MERGE_WORD_RE.test(t) && PR_REF_RE.test(t);
}

/** AGE346: error for a hand-set waitingOn that asks Tal to merge a PR (a text-only card), else ''. */
export function bareMergeWaitError(text) {
  const t = String(text ?? '');
  if (!TAL_RE.test(t) || !namesPrMerge(t)) return '';
  return 'a merge question for Tal is not a waiting-on line (he cannot tell what he approves from text): ask it with ch tasks ask <id> "<question>" --merge-pr <url> --details "<...>" and --video/--audio/--image plus --project (or --no-media "<why>")';
}
/** FRO2581: error for a hand-set waitingOn that asks Tal to listen to or watch something (a card with nothing to play), else ''. */
export function bareListenWaitError(text) {
  const t = String(text ?? '');
  if (!TAL_RE.test(t) || !/\b(listen|hear|watch)\b/i.test(t)) return '';
  return 'a listen or watch request for Tal is not a waiting-on line (the card has nothing to play): if a review check already asks it, set no waiting-on; else ask with ch tasks ask <id> "<question>" --details "<what to listen for>" --audio/--video <path>';
}

// "pick A/B/C on the box-mark ask", "answer the question": words that send Tal looking for a question card.
const POINTS_AT_ASK_RE = /\b(?:the|that|my|open)\s+(?:[\w'-]+\s+){0,3}(?:ask|question)\b|\bpick\s+[A-D](?:\s*\/\s*[A-D])+\b/i;
/** FRO2650: error for a waitingOn that points Tal at a question (or lettered options) the ticket does not have open, else ''. */
export function danglingAskWaitError(text, task) {
  const t = String(text ?? '');
  if (!TAL_RE.test(t) || !POINTS_AT_ASK_RE.test(t) || (task?.asks || []).some(a => a?.state === 'open')) return '';
  return 'this waiting-on line points Tal at a question the ticket does not have open (he sees the line with nothing to answer): file it with ch tasks ask <id> "<question>" --option "A: ..." --details "<which screen and control to look at>", which sets waiting-on itself';
}

// "the FRO2678 check on FRO1018", "check 13", "reply with low, lower": words that send Tal to a check card for the thing to judge.
const POINTS_AT_CHECK_RE = /\bchecks?\s*#?\d+\b|\b[A-Z]{1,8}\d+\b[^.;]{0,40}\bcheck\b|\bcheck\b[^.;]{0,20}\b[A-Z]{1,8}\d+\b|\breply with\b/;
/** FRO2683: error for a waitingOn that points Tal at a check (a card with nothing to play), else ''. */
export function checkPointerWaitError(text) {
  const t = String(text ?? '');
  if (!TAL_RE.test(t) || !POINTS_AT_CHECK_RE.test(t)) return '';
  return 'this waiting-on line points Tal at a check (his card shows only the text, nothing to play or open): if the check is enough, set no waiting-on; if the ticket must wait for the answer, file ch tasks ask <id> "<question>" --option "A: ..." --link-check <ticket>:<n> --tag unblocks --details "<...>", whose card plays the check\'s clips';
}

/** FRO2792: error for a waitingOn that sends Tal to a design board without its link, else ''. */
export function bareBoardWaitError(text) {
  const t = String(text ?? '');
  if (!TAL_RE.test(t) || !/\bboards?\b|\bdesign (page|canvas)\b/i.test(t) || ANY_URL_RE.test(t)) return '';
  return 'this waiting-on line names a design board with no link (Tal cannot find it): put the board\'s claude.ai/artifact URL in the line, or ask with ch tasks ask <id> "<question>" --board <url> --details "<...>"';
}

/** Why this hand-set waitingOn would make a text-only card for Tal, else ''. `task` holds the asks it may point at. */
export function bareWaitError(text, task) {
  return bareMergeWaitError(text) || bareListenWaitError(text) || danglingAskWaitError(text, task) || checkPointerWaitError(text) || bareBoardWaitError(text);
}

// A question about something seen or heard needs the thing to judge (PRO91).
const SEEN_HEARD_RE = /\b(sound|sounds|hear|heard|listen|look|looks|see|seen|feel|feels|colou?r|visual|loud|mix)\b/i;
const MEDIA_LABELS = ['ui', 'audio'];
// FRO2118: an ask about a design (ui ticket, or its words name layout, look, board, design or colours) carries the board or artifact link.
const DESIGN_WORDS_RE = /\b(layouts?|looks?|boards?|designs?|colou?rs?)\b/i;
const ANY_URL_RE = /https?:\/\/[^\s)]+/i;
export const MEDIA_KINDS = ['video', 'audio', 'image', 'project', 'board'];
// A design board is a claude.ai artifact link, not a file under $CH_HOME/evidence.
const BOARD_URL_RE = /^https:\/\/claude\.ai\/(code\/)?artifact\/[A-Za-z0-9-]+/;
export const IMAGE_EXTS = ['.png', '.jpg', '.jpeg', '.gif', '.webp'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ID_RE = /^[A-Za-z]{1,8}\d+$/;
const PR_URL_RE = /^https:\/\/github\.com\/[^/\s]+\/[^/\s]+\/pull\/\d+\/?$/i;
const READ_BY_RE = /^[a-z][a-z0-9-]{0,39}$/;
const TAL_RE = /\bTal\b/i;
// "FRO12: " at the start of a line an epic rolled up from its child.
const ROLLED_PREFIX = /^([A-Za-z]{1,8}\d+):\s*/;

/** Is this Left line a question for Tal (ends with "?" or says "Merge it")? */
export function isLegacyQuestion(line) {
  const s = String(line ?? '').trim();
  return s.endsWith('?') || /\bMerge it\b/.test(s);
}

/** Does the ticket wait on Tal (its `waitingOn` names Tal)? */
export function waitsOnTal(task) {
  return typeof task?.waitingOn === 'string' && TAL_RE.test(task.waitingOn);
}

/** A question whose text is a `kill <pid>` (or pkill/killall) command: a run kills a stuck process itself after telling its owner (FRO1942). */
export function isKillCommandText(text) {
  return /(?:^|[\s:`])(?:kill(?:\s+-\w+)?\s+\d{2,}|pkill\s+\S|killall\s+\S)/i.test(String(text ?? ''));
}

/** A question that asks Tal to judge taste ("taste: ..."): a check, never an ask. */
export function isTasteText(text) {
  return /^\s*taste\s*:/i.test(String(text ?? ''));
}

/** Error text for an ask question, or ''. `max` is 140 for new asks, 1000 for stored ones. */
export function askTextError(text, { max = STORED_TEXT_MAX } = {}) {
  if (typeof text !== 'string' || !text.trim()) return 'the question must be a non-empty string';
  const n = text.trim().length;
  if (n > max) {
    return max === ASK_TEXT_MAX
      ? `the question is ${n} characters; keep it to ${ASK_TEXT_MAX} (one plain question) and put the rest in --details`
      : `the question must be at most ${max} characters`;
  }
  return '';
}

/** Error text for a --ask-by date, or ''. */
export function askByError(by) {
  return typeof by === 'string' && DATE_RE.test(by.trim()) ? '' : '--ask-by must be a date YYYY-MM-DD';
}

/** Error text for a --merge-pr URL, or ''. */
export function mergePrError(url) {
  return typeof url === 'string' && PR_URL_RE.test(url.trim()) ? '' : '--merge-pr must be a GitHub pull request URL (https://github.com/<owner>/<repo>/pull/<n>)';
}

/** Image evidence: any of IMAGE_EXTS, otherwise the same rules as the other evidence paths. */
export function imagePathError(v, label = 'image') {
  const ext = IMAGE_EXTS.find(e => String(v ?? '').trim().toLowerCase().endsWith(e));
  if (ext) return evidencePathError(v, ext, label);
  const base = evidencePathError(v, '.png', label);
  return base && !base.includes('must end with') ? base : `${label} must end with one of ${IMAGE_EXTS.join(', ')}: ${String(v ?? '').trim()}`;
}

/** Board link: a https://claude.ai/artifact/<id> (or /code/artifact/<id>) URL. */
export function boardUrlError(v, label = 'board') {
  return BOARD_URL_RE.test(String(v ?? '').trim()) ? '' : `${label} must be a claude.ai artifact link (https://claude.ai/artifact/<id>): ${String(v ?? '').trim()}`;
}

const EVAL_URL_RE = /^https?:\/\/\S+$/i;
const PROMPT_VERSION_RE = /\bprompt\s+v\d+/i;
const NO_EVAL_RE = /\bno eval ran:\s*\S{3,}/i;
// FRO2580: wording that quotes an eval's result, so Tal needs the run to open.
const CITES_EVAL_RE = /\bevals?\s*:|analytics\/ai-evals\//i;

/** Error text for an eval run link `{ label, url }`, or ''. */
export function evalRunError(v, flag = '--eval-run') {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return `${flag} must be { label, url }`;
  if (typeof v.label !== 'string' || !v.label.trim() || v.label.trim().length > 120) return `${flag} needs a label of 1-120 characters naming what the run tested`;
  if (typeof v.url !== 'string' || !EVAL_URL_RE.test(v.url.trim())) return `${flag} needs the run's viewer URL (http://localhost:3100/ai-evals/#run=<folder>/<run>), got: ${String(v.url ?? '').trim()}`;
  return '';
}

/**
 * AGE244: a merge ask (it has a PR, or its question says merge) that mentions "prompt v<N>" deploys a prompt, so it
 * links the eval run behind it (evalRun) or says plainly "no eval ran: <why>" in its details.
 * FRO2580: so does any ask that quotes an eval's result. Returns the error or ''.
 */
export function evalRunProblem({ text, details, options, mergePr, evalRun } = {}) {
  if (evalRun || NO_EVAL_RE.test(String(details ?? ''))) return '';
  const parts = [text, details, ...(options || []).map(o => (typeof o === 'string' ? o : o?.text))].map(x => String(x ?? ''));
  const isMerge = !!mergePr || /\bmerge\b/i.test(parts[0]);
  const how = 'add --eval-run <viewer run url> --eval-run-label "<what it tested>", or say "no eval ran: <why>" in --details';
  if (isMerge && parts.some(x => PROMPT_VERSION_RE.test(x))) return `a merge question about a prompt version needs the eval run that proves it: ${how}`;
  if (parts.some(x => CITES_EVAL_RE.test(x))) return `a question that quotes an eval needs the link to its run: ${how}`;
  return '';
}

const MEDIA_CHECK = { video: videoPathError, audio: audioPathError, image: imagePathError, project: projectPathError, board: boardUrlError };

/** Error for one media path of `kind`, or null. */
export function mediaPathError(kind, value) {
  const check = MEDIA_CHECK[kind];
  return check ? check(value, kind) : `unknown media kind "${kind}"`;
}

/** "A: Keep it" -> { key: 'A', text: 'Keep it' }; without a key the i-th letter is used. */
export function parseOption(input, i = 0) {
  if (input && typeof input === 'object') return { key: String(input.key || '').trim().toUpperCase(), text: String(input.text || '').trim() };
  const s = String(input ?? '').trim();
  const m = /^([A-Za-z])\s*[:).]\s*([\s\S]+)$/.exec(s);
  return m ? { key: m[1].toUpperCase(), text: m[2].trim() } : { key: String.fromCharCode(65 + i), text: s };
}

/** AGE244: the card's "Eval run: <label>" link as { text, url }, or null when the ask has no eval run. */
export function evalRunLink(card) {
  const e = card?.evalRun;
  return e && !evalRunError(e) ? { text: `Eval run: ${e.label.trim()}`, url: e.url.trim() } : null;
}

/**
 * AGE244: attach the eval run behind an open ask after the fact (`ch tasks ask-eval`): either a linked run
 * `{ label, url }` or `noEval` (the reason no eval ran, written into its details as "no eval ran: <why>").
 * Returns the updated ask; throws on an unknown or closed ask, a bad link or a missing reason.
 */
export function setAskEvalRun(task, n, { evalRun, noEval } = {}) {
  const ask = (task?.asks || []).find(a => a && a.n === Number(n));
  if (!ask) throw new Error(`no ask #${n} on this ticket`);
  if (ask.state !== 'open') throw new Error(`ask #${n} is ${ask.state}, not open`);
  if (!!evalRun === !!(noEval && String(noEval).trim())) throw new Error('give the eval run (--eval-run <url> --eval-run-label "<what it tested>") or --no-eval "<why no eval ran>", one of them');
  if (evalRun) {
    const e = evalRunError(evalRun);
    if (e) throw new Error(e);
    ask.evalRun = { label: evalRun.label.trim(), url: evalRun.url.trim() };
  } else {
    const why = String(noEval).trim();
    if (why.length < 3) throw new Error('--no-eval needs a reason');
    const line = `no eval ran: ${why}`;
    ask.details = `${ask.details ? `${ask.details}\n` : ''}${line}`;
  }
  return ask;
}

/**
 * Add an open ask to `task` and set its waitingOn to Tal. Returns the new ask; throws on a long or
 * empty question, a bad date, PR URL, option, recommendation or media path, or a taste question.
 */
export function addAsk(task, {
  text, by, mergePr, options, recommend, details, media, evalRun, sameAs, checkRefs, linkedMedia, notSame, labels, link, tag, readBy, startCard, noMedia, buildApp, mergeHead, now = new Date().toISOString(),
} = {}) {
  if (isKillCommandText(text) || isKillCommandText(details)) {
    throw new Error('a kill command is not a question for Tal: tell the session that owns the stuck process, then kill it yourself by pid (never pkill/killall) and note it on the ticket');
  }
  if (isTasteText(text)) {
    throw new Error('a taste question is a check, not an ask: put it on the review as --check "<what to judge>" with --check-video / --check-audio / --check-project, or as an Unverified "needs-tal: taste: <text> | video=<path>" line');
  }
  const err = askTextError(text, { max: ASK_TEXT_MAX }) || (by != null && by !== '' ? askByError(by) : '')
    || (mergePr != null && mergePr !== '' ? mergePrError(mergePr) : '');
  if (err) throw new Error(err);
  if (buildApp && !mergePr) throw new Error('--build-app goes with --merge-pr (the build of the unmerged branch)');
  const opts = (options || []).filter(o => o != null && o !== '').map(parseOption);
  const keys = new Set();
  for (const o of opts) {
    if (!/^[A-Z]$/.test(o.key) || o.key === 'P') throw new Error(`option "${o.key}: ${o.text}" needs a one-letter key other than P (Park is always offered)`);
    if (keys.has(o.key)) throw new Error(`option ${o.key} is given twice`);
    if (!o.text || o.text.length > OPTION_MAX) throw new Error(`option ${o.key} must be 1-${OPTION_MAX} characters`);
    keys.add(o.key);
  }
  const rec = recommend != null && recommend !== '' ? String(recommend).trim().toUpperCase() : '';
  if (rec && !keys.has(rec)) throw new Error(`--recommend ${rec} is not one of the options (${[...keys].join(', ') || 'none given'})`);
  let det = details != null ? String(details).trim() : '';
  if (link != null && String(link).trim()) {
    if (!/^https?:\/\/\S+$/i.test(String(link).trim())) throw new Error(`--link must be a URL (the design board or artifact link): ${String(link).trim()}`);
    det = `${det}${det ? '\n' : ''}Link: ${String(link).trim()}`;
  }
  if (det.length > DETAILS_MAX) throw new Error(`--details must be at most ${DETAILS_MAX} characters`);
  const m = {};
  for (const kind of MEDIA_KINDS) {
    const v = media?.[kind];
    if (v == null || v === '') continue;
    const e = mediaPathError(kind, v);
    if (e) throw new Error(e);
    m[kind] = kind === 'board' ? String(v).trim() : tidyEvidencePath(v);
  }
  if (media?.clips !== undefined) {
    const e = clipsError(media.clips, 'clips');
    if (e) throw new Error(e);
    m.clips = media.clips.map(c => ({ label: c.label.trim(), audio: tidyEvidencePath(c.audio) }));
    m.audio = m.clips[0].audio;
  }
  if (m.audio) {
    const joined = joinedClipProblem([text, details, ...(options || []).map(o => (typeof o === 'string' ? o : o?.text))].join('\n'),
      { audio: m.clips ? m.clips.map(c => c.audio) : [m.audio] });
    if (joined) throw new Error(joined);
  }
  if (sameAs != null && sameAs !== '' && !ID_RE.test(String(sameAs).trim())) throw new Error(`--same-as must be a ticket id: ${sameAs}`);
  if (tag != null && tag !== '' && tagError(tag)) throw new Error(tagError(tag));
  const refs = (checkRefs || []).map(r => ({ id: String(r?.id ?? '').trim(), text: String(r?.text ?? '') }));
  if (refs.some(r => !ID_RE.test(r.id) || !r.text.trim())) throw new Error('checkRefs must be [{ id: ticket id, text: the check text }]');
  const why = notSame != null ? String(notSame).trim() : '';
  if (notSame != null && !why) throw new Error('--not-same needs a reason: --not-same "<why these are different judgements>"');
  // PRO91: a question carries its context. A merge ask linked to its check card is exempt (that card holds the context), but not from the media rule above: the check's row shows the question while it is open.
  const exempt = !!mergePr && refs.length > 0;
  if (!exempt && det.length < ASK_DETAILS_MIN) {
    throw new Error(`a question needs --details (at least ${ASK_DETAILS_MIN} characters): which screen or card it is about, what to try, and why the choice matters`);
  }
  const seenHeard = SEEN_HEARD_RE.test(text) || opts.some(o => SEEN_HEARD_RE.test(o.text))
    || (labels || []).some(l => MEDIA_LABELS.includes(String(l).toLowerCase()));
  // A start card only asks when to start a session; there is nothing to judge, so the seen/heard and design-link rules do not apply.
  const noJudge = startCard === true;
  // FRO2683: a linked check's sound / video / picture / project is shown on the card, so it is the thing to judge.
  if (!exempt && !noJudge && seenHeard && !Object.keys(m).length && !(linkedMedia && refs.length)) {
    throw new Error('a question about something seen or heard needs the thing to judge: --video, --audio, --image, --project or --board');
  }
  const designAsk = (labels || []).some(l => String(l).toLowerCase() === 'ui')
    || [text, details, ...opts.map(o => o.text)].some(t => DESIGN_WORDS_RE.test(String(t ?? '')));
  if (!exempt && !noJudge && designAsk && !m.board && !ANY_URL_RE.test(det)) {
    throw new Error('a question about a design needs the link to the board or artifact it is about: add --board <claude.ai artifact url> or --link <url> (or put the URL in --details), so the answer lands on the right card');
  }
  // AGE346: Tal cannot tell what he approves from text, so every merge question shows it and opens it.
  const waiver = noMedia != null ? String(noMedia).trim() : '';
  if (noMedia != null) {
    if (!mergePr) throw new Error('--no-media goes with --merge-pr only');
    if (waiver.length < 3 || waiver.length > NO_MEDIA_MAX) throw new Error(`--no-media needs a reason of 3-${NO_MEDIA_MAX} characters: --no-media "<why there is nothing to show>"`);
  } else if (mergePr && !((m.video || m.audio || m.image) && m.project)) {
    throw new Error('a merge question shows what is approved: a clip or picture (--video, --audio or --image) AND --project, or --no-media "<why there is nothing to show>" (shown on the card)');
  }
  if (evalRun != null) { const e = evalRunError(evalRun); if (e) throw new Error(e); }
  const evalProblem = evalRunProblem({ text, details: det, options: opts, mergePr, evalRun });
  if (evalProblem) throw new Error(evalProblem);
  if (!mergePr && startCard !== true && namesPrMerge(text)) {
    throw new Error('a question that asks to merge a PR is a merge ask: add --merge-pr <url> (with --video/--audio/--image and --project, or --no-media "<why>")');
  }
  if (!Array.isArray(task.asks)) task.asks = [];
  const n = task.asks.reduce((mx, a) => Math.max(mx, Number(a?.n) || 0), 0) + 1;
  const ask = { n, at: now, text: text.trim(), state: 'open' };
  if (by) ask.by = by.trim();
  if (mergePr) ask.mergePr = mergePr.trim();
  if (mergeHead != null && mergeHead !== '') {
    if (!mergePr || !cleanSha(mergeHead)) throw new Error(`--merge-head goes with --merge-pr and is the full 40-character commit sha: ${mergeHead}`);
    ask.mergeHead = cleanSha(mergeHead);
  }
  if (buildApp) ask.buildApp = buildApp;
  if (opts.length) ask.options = opts;
  if (rec) ask.recommend = rec;
  if (det) ask.details = det;
  if (Object.keys(m).length) ask.media = m;
  if (evalRun) ask.evalRun = { label: evalRun.label.trim(), url: evalRun.url.trim() };
  if (sameAs) ask.sameAs = String(sameAs).trim();
  if (refs.length) ask.checkRefs = refs;
  if (why) ask.notSame = why;
  if (waiver) ask.noMedia = waiver;
  if (noJudge) ask.startCard = true;
  if (tag) ask.tag = String(tag).trim().toLowerCase();
  if (readBy != null && readBy !== '') {
    const rb = String(readBy).trim();
    if (!READ_BY_RE.test(rb)) throw new Error(`--read-by must be a short slug like short-production: ${readBy}`);
    ask.readBy = rb;
  }
  if (mergePr && !autoMergeProblem(ask)) ask.autoMerge = true;
  task.asks.push(ask);
  task.waitingOn = `Tal: ${ask.text}`;
  return ask;
}

const resolvedSet = (task, kind) => new Set((task?.resolvedAsks || []).filter(r => r && r.kind === kind).map(r => r.text));

/** The last GitHub PR link on the ticket, or ''. */
function prLinkOf(task) {
  const urls = (task?.links || []).map(l => String(l?.url || '').trim()).filter(u => PR_URL_RE.test(u));
  return urls.length ? urls[urls.length - 1] : '';
}

/** The ticket's waitingOn without a leading "Tal:". */
function waitingText(task) {
  const raw = String(task.waitingOn).trim();
  return raw.replace(/^Tal\s*[:,-]\s*/i, '') || raw;
}

/**
 * Every open ask of one ticket, in order: its own asks, legacy Left questions, then the
 * waitingOn row (only when no own ask is open: an ask sets waitingOn itself). No scope check:
 * `ch tasks answer` can still resolve any of these. `skipLine(kind, line)` drops legacy lines.
 * @returns {Array<{ key, kind: 'ask'|'merge'|'question'|'waiting', text, at, legacy, ... }>}
 */
export function taskAsks(task, { skipLine = () => false } = {}) {
  const out = [];
  for (const a of task?.asks || []) {
    if (!a || a.state !== 'open') continue;
    const row = { key: String(a.n), kind: a.mergePr ? 'merge' : 'ask', text: a.text, at: a.at || '', legacy: false };
    for (const k of ['by', 'mergePr', 'recommend', 'details', 'sameAs', 'tag', 'readBy', 'noMedia', 'buildApp']) if (a[k]) row[k] = a[k];
    if (a.checkRefs?.length) row.checkRefs = a.checkRefs.map(r => ({ id: r.id, text: r.text }));
    if (a.options?.length) row.options = a.options.map(o => ({ key: o.key, text: o.text }));
    if (a.media && Object.keys(a.media).length) row.media = { ...a.media };
    if (a.evalRun) row.evalRun = { label: a.evalRun.label, url: a.evalRun.url };
    out.push(row);
  }
  const ownOpen = out.length > 0;
  const at = task?.result?.at || task?.updated || '';
  const doneLeft = resolvedSet(task, 'left');
  (task?.result?.left || []).forEach((line, i) => {
    if (!isLegacyQuestion(line) || doneLeft.has(line) || skipLine('left', line)) return;
    const merge = /\bMerge it\b/.test(line);
    const row = { key: `L${i + 1}`, kind: merge ? 'merge' : 'question', text: line.trim(), line, at, legacy: true };
    const pr = merge ? prLinkOf(task) : '';
    if (pr) row.mergePr = pr;
    out.push(row);
  });
  if (!ownOpen && waitsOnTal(task)) {
    out.push({ key: 'W', kind: 'waiting', text: waitingText(task), at: task.updated || '', legacy: true });
  }
  return out;
}

/** Every ticket in the doc: [{ task, section }]. */
function flat(doc) {
  const rows = [];
  for (const section of doc?.sections || []) for (const task of section.tasks || []) rows.push({ task, section: section.id });
  return rows;
}

/**
 * A skipLine for `task`: true for an epic's copy "<child>: <line>" of a line the child
 * ticket still carries in the same list (the child shows it).
 */
function rolledCopySkipper(task, byId) {
  return (kind, line) => {
    const m = ROLLED_PREFIX.exec(line);
    if (!m || m[1] === task.id) return false;
    const child = byId.get(m[1])?.task;
    if (!child) return false;
    const rest = line.slice(m[0].length);
    return (child.result?.[kind] || []).includes(rest);
  };
}

/** Section of the nearest epic above `task`, or null. */
function epicSection(task, byId) {
  const seen = new Set([task.id]);
  let id = task.parentId;
  while (id && !seen.has(id)) {
    seen.add(id);
    const row = byId.get(id);
    if (!row) return null;
    if (row.task.type === 'epic') return row.section;
    id = row.task.parentId;
  }
  return null;
}

/**
 * Every ask on open work, one row per ask, oldest first; asks with an answer-by date come first,
 * soonest first. Own asks show while the ticket or its epic is open; legacy Left questions and
 * waitingOn rows only while the ticket itself is open.
 * @returns {Array<{ id, title, section, key, kind, text, at, legacy, ... }>}
 */
export function openAsks(doc) {
  const rows = flat(doc);
  const byId = new Map(rows.map(r => [r.task.id, r]));
  const out = [];
  for (const { task, section } of rows) {
    if (!task?.id) continue;
    const own = ASK_OPEN_SECTIONS.includes(section);
    if (!own && !ASK_OPEN_SECTIONS.includes(epicSection(task, byId))) continue;
    for (const ask of taskAsks(task, { skipLine: rolledCopySkipper(task, byId) })) {
      if (ask.legacy && !own) continue;
      const row = { id: task.id, title: task.title || '', section, ...ask };
      row.tag = tagOfAsk(row, task, byId.get(task.parentId)?.task);
      out.push(row);
    }
  }
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  return out.sort((a, b) => {
    if (a.by || b.by) {
      if (!a.by) return 1;
      if (!b.by) return -1;
      if (a.by !== b.by) return cmp(a.by, b.by);
    }
    return cmp(a.at, b.at) || cmp(a.id, b.id);
  });
}

/** Question text for grouping: lower case, single spaces, no trailing punctuation. */
export function normalizeQuestion(text) {
  return String(text ?? '').toLowerCase().replace(/\s+/g, ' ').trim().replace(/[\s?.!]+$/, '');
}

/** Does the waiting-on row `w` wait for the question `q`? Same design board, or it names q's ticket and a pick. */
function waitsFor(w, q) {
  const boards = boardsOf(w);
  if (boardsOf(q).some(b => boards.includes(b))) return true;
  return /\bpick\b/i.test(w.text) && new RegExp(`\\b${q.id}\\b`).test(w.text);
}

/**
 * One card per question: rows with the same normalized text, joined by `sameAs` (an ask on
 * one ticket naming another ticket), or a waiting-on row about another row's question (PRO233), merge. Each card is its first row plus `members` (every
 * row) and `ids` (their tickets); options, media and details come from the first member that
 * has them. Order follows `rows`.
 */
export function groupAsks(rows) {
  const parent = rows.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const union = (a, b) => { const ra = find(a); const rb = find(b); if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb); };
  const byText = new Map();
  rows.forEach((r, i) => {
    const k = normalizeQuestion(r.text);
    if (byText.has(k)) union(byText.get(k), i); else byText.set(k, i);
  });
  rows.forEach((r, i) => {
    if (!r.sameAs) return;
    const j = rows.findIndex(x => x.id === r.sameAs);
    if (j >= 0) union(i, j);
  });
  // PRO233: a hand-set waiting-on line that names a question's board, or "<ticket>'s pick", is that question.
  // It joins one question only, so two real questions on one board stay two cards.
  rows.forEach((r, i) => {
    if (r.kind !== 'waiting') return;
    const j = rows.findIndex(q => q.kind !== 'waiting' && q.id !== r.id && waitsFor(r, q));
    if (j >= 0) union(i, j);
  });
  const cards = new Map();
  rows.forEach((r, i) => {
    const root = find(i);
    if (!cards.has(root)) cards.set(root, { ...r, members: [], ids: [] });
    const card = cards.get(root);
    // The question leads the card and is answered first, never a waiting-on line about it.
    if (card.kind === 'waiting' && r.kind !== 'waiting') {
      for (const k of ['id', 'title', 'section', 'key', 'kind', 'text', 'at', 'legacy']) card[k] = r[k];
      card.members.unshift(r);
    } else card.members.push(r);
    if (!card.tag?.area && r.tag?.area) card.tag = r.tag;
    if (!card.ids.includes(r.id)) card.ids.push(r.id);
    for (const k of ['options', 'recommend', 'details', 'media', 'evalRun', 'mergePr', 'by', 'readBy', 'noMedia']) if (card[k] == null && r[k] != null) card[k] = r[k];
    // The branch build belongs to one PR: a merged card never takes another PR's.
    if (!card.buildApp && r.buildApp && r.mergePr === card.mergePr) card.buildApp = r.buildApp;
    for (const ref of r.checkRefs || []) {
      if (!card.checkRefs) card.checkRefs = [];
      if (!card.checkRefs.some(x => x.id === ref.id && x.text === ref.text)) card.checkRefs.push(ref);
    }
  });
  return [...cards.values()];
}

/** How many ask cards wait for Tal. */
export function countAsks(doc) {
  return groupAsks(openAsks(doc)).length;
}

/** "N asks for Tal are on the Checks page", or '' when there are none. */
export function asksNotice(n) {
  if (!n) return '';
  return `${n} ask${n === 1 ? '' : 's'} for Tal ${n === 1 ? 'is' : 'are'} on the Checks page`;
}

/** The rows answered together with ticket `id`'s ask `key` (its card), or just that one. */
export function askGroupMembers(doc, id, key) {
  return askCardOf(doc, id, key).members;
}

/** The card holding ticket `id`'s ask `key`: { members: [{ id, key }], options? } (just that ask when none). */
function askCardOf(doc, id, key) {
  const k = String(key).trim().toUpperCase();
  const card = groupAsks(openAsks(doc)).find(c => c.members.some(m => m.id === id && m.key.toUpperCase() === k));
  if (!card) return { members: [{ id, key: String(key).trim() }] };
  return { members: card.members.map(m => ({ id: m.id, key: m.key })), options: card.options };
}

/** The one open ask key on `task` when there is exactly one, else ''. */
export function onlyAskKey(task) {
  const open = taskAsks(task);
  return open.length === 1 ? open[0].key : '';
}

const ACTIONS = { answer: 'answered', done: 'done', dismiss: 'dismissed', park: 'parked' };

/**
 * Resolve the open ask `key` on `task`. `action`: 'answer' (needs `reply`: free text or an option
 * key of the ask, or of `options` when given), 'done', 'dismiss' or 'park' (reply = the reason). Clears waitingOn when it names Tal.
 * Answer / done write a decision, except on a finished ticket (ticked, `section` done / archive, or open
 * with no live run per `isLive(task)`; without `isLive` an open ticket counts as live), where a free-text
 * answer adds a review note for the caller to file as a follow-up (an option pick stays a decision, except
 * on a done / archived ticket). `filedTo` (a note handle) says the answer already became a note on a
 * twin ticket: this one gets the decision and the same `filedAs`, no second note. Park writes the reason as a decision; the
 * caller moves the ticket to backlog when `park` is true. `images` (PRO218): stored attachment paths of an answer's screenshots; they
 * are kept on the ask (`answerImages`), added to the ticket's notes (the note filed from the answer carries them too). Mutates `task`.
 * @returns {{ question, state, said, decision, note, park, file }}
 */
export function resolveAsk(task, key, {
  action, reply = '', now = new Date().toISOString(), by = 'Tal', section = '', options, isLive, filedTo, images, via,
} = {}) {
  const state = ACTIONS[action];
  if (!state) throw new Error(`unknown action "${action}" (answer, done, dismiss or park)`);
  const text = String(reply ?? '').trim();
  if (action === 'answer' && !text) throw new Error('an answer needs a reply');
  const open = taskAsks(task);
  const k = String(key).trim();
  const ask = open.find(a => a.key === k || a.key === k.toUpperCase());
  if (!ask) {
    const keys = open.map(a => a.key).join(', ');
    throw new Error(`${task?.id || task?.taskId || 'ticket'} has no open ask "${key}"${keys ? ` (open: ${keys})` : ' (none open)'}`);
  }
  const question = ask.text;
  const linked = ask.checkRefs || [];
  // `options`: the card's options, for a twin ask on another ticket that has none of its own.
  // PRO212: Start it now stores the option's own text plus START_NOW_MARK, which is a pick, not free text.
  const choices = ask.options || options || [];
  const picked = choices.find(o => o.key === text.toUpperCase());
  const opt = picked || choices.find(o => text === `${o.key}: ${o.text} ${START_NOW_MARK}`);
  const said = picked ? `${picked.key}: ${picked.text}` : text; // the mark stays: autorun reads it
  // Starting a session leaves nothing to file, on any ticket, closed ones included.
  const sessionStart = startsSession(question, said);
  const answerImgs = action === 'answer' || action === 'done' ? (Array.isArray(images) ? images.filter(i => typeof i === 'string' && i) : []) : [];
  if (ask.key === 'W') {
    // nothing stored to mark: clearing waitingOn below ends the row
  } else if (ask.legacy) {
    if (!Array.isArray(task.resolvedAsks)) task.resolvedAsks = [];
    task.resolvedAsks.push({ kind: 'left', text: ask.line, state, at: now });
  } else {
    const own = task.asks.find(a => String(a.n) === ask.key);
    own.state = state;
    own.resolvedAt = now;
    if (said) own.answer = said;
    if (via && action === 'answer') own.answeredVia = via; // where the pick was made: automation trusts only the dashboard
    if (via === 'cli' && action === 'dismiss') own.withdrawn = 'yes'; // a session took it back, so Tal never judged it (PRO230)
    if (answerImgs.length) own.answerImages = answerImgs;
  }
  if (answerImgs.length) {
    if (!Array.isArray(task.notes)) task.notes = [];
    task.notes.push({ at: now, text: `Screenshot from ${by}'s answer to "${ask.text}"`, images: answerImgs });
    if (task.notes.length > 100) task.notes = task.notes.slice(-100);
  }
  if (waitsOnTal(task)) delete task.waitingOn;
  const out = { question, state, said, decision: null, note: null, park: false, file: false, n: ask.key, checkRefs: linked, boards: boardsOf(ask) };
  if (action === 'dismiss') return out;
  const day = now.slice(0, 10);
  if (action === 'park') {
    out.decision = { at: now, text: `${by} ${day}: parked "${question}": ${said || 'not now'}` };
    out.park = !CLOSED_SECTIONS.includes(section) && section !== 'backlog';
  } else if (!sessionStart && (CLOSED_SECTIONS.includes(section) || (action === 'answer' && !opt && isFinished(task, section, isLive, ask.readBy || (ask.key !== 'W' && !ask.legacy ? task.asks.find(a => String(a.n) === ask.key)?.readBy : undefined))))) {
    const own = ask.key !== 'W' && !ask.legacy ? task.asks.find(a => String(a.n) === ask.key) : null;
    if (filedTo) {
      if (own) own.filedAs = filedTo;
      out.decision = { at: now, text: `${by} ${day}: asked "${question}": ${said || 'done'} (filed as ${filedTo})` };
    } else {
      out.note = addReviewNote(task, { text: `${by} answered "${question}": ${said || 'done'}`, kind: 'fix', now, images: answerImgs });
      // The dashboard's tickets carry the ticket id as `taskId` (`id` is an internal number).
      if (own) own.filedAs = `${task.taskId || task.id}#${out.note.n}`;
      out.file = true;
      return out;
    }
  } else {
    out.decision = { at: now, text: `${by} ${day}: asked "${question}": ${said || 'done'}` };
  }
  if (!Array.isArray(task.decisions)) task.decisions = [];
  task.decisions.push(out.decision);
  return out;
}

/** The ticket id a `filedAs` names when the notes run already filed it as a ticket ("FRO12"), else '' (a note handle "T1#2" or nothing). */
function filedTicketId(filedAs) {
  const f = String(filedAs || '').trim();
  return f && f !== 'dismissed' && !f.includes('#') ? f : '';
}

/**
 * PRO107: every own ask of `task` that is no longer open (answered, done, dismissed, parked), in order, as
 * { key, text, state, answer, resolvedAt, filedAs }. Older `resolvedAsks` entries are not listed: they cannot be reopened.
 */
export function resolvedTaskAsks(task) {
  return (task?.asks || []).filter(a => a && a.state && a.state !== 'open').map(a => ({
    key: String(a.n), text: a.text, state: a.state, answer: a.answer || '', images: Array.isArray(a.answerImages) ? a.answerImages : [], resolvedAt: a.resolvedAt || '', filedAs: a.filedAs || '',
  }));
}

/**
 * PRO107: one plain line saying whether Claude already acted on a resolved ask, from its `filedAs` and the
 * decisions recorded on the ticket.
 * @returns {{ acted: boolean, line: string }}
 */
export function reopenHint(task, ask) {
  const fid = filedTicketId(ask?.filedAs);
  if (fid) return { acted: true, line: `Claude already filed ${fid} from this answer: changing it won't undo that` };
  if (ask?.filedAs === 'dismissed') return { acted: false, line: 'Dismissed from the notes run without filing: changing it still matters' };
  if (ask?.filedAs) return { acted: true, line: `Claude already filed a note (${ask.filedAs}) from this answer: changing it won't undo that` };
  const q = String(ask?.text || '');
  const decided = q && (task?.decisions || []).some(d => String(d?.text || '').includes(`"${q}"`));
  if (decided) return { acted: true, line: 'A decision from this answer is recorded on the ticket: changing it will not remove it' };
  return { acted: false, line: 'Nothing acted on this yet: changing it still matters' };
}

/**
 * PRO107: put a dismissed or answered own ask back to open: state open, answer and resolvedAt cleared
 * (`filedAs` too, so a new answer is filed afresh), waitingOn set to Tal again when empty. Restores the
 * question only: the note, decision and follow-up the old answer made stay. Throws when `key` is not a
 * resolved own ask (older `resolvedAsks` entries cannot be reopened) or when the follow-up filed from it has
 * started; `lookup(id)` returns { task, section } for that ticket (omitted: not checked). Mutates `task`.
 * @returns {{ question, key, filedAs }}
 */
export function reopenAsk(task, key, { lookup = () => null } = {}) {
  const k = String(key).trim();
  const tid = task?.id || task?.taskId || 'ticket';
  const ask = (task?.asks || []).find(a => a && String(a.n) === k);
  if (!ask) throw new Error(`${tid} has no own question "${key}" to reopen (older resolved questions cannot be reopened)`);
  if (ask.state === 'open') throw new Error(`${tid} question ${k} is already open`);
  const fid = filedTicketId(ask.filedAs);
  const found = fid ? lookup(fid) : null;
  if (found && found.section !== 'todo') {
    throw new Error(`${fid}, filed from ${tid} question ${k}, has started (${found.section}): too late to reopen`);
  }
  const filedAs = ask.filedAs || '';
  ask.state = 'open';
  delete ask.answer;
  delete ask.answerImages;
  delete ask.answeredVia;
  delete ask.withdrawn;
  delete ask.resolvedAt;
  delete ask.filedAs;
  if (!task.waitingOn) task.waitingOn = `Tal: ${ask.text}`;
  return { question: ask.text, key: k, filedAs };
}

/**
 * Tick the checks an answered / done ask links (PRO90): each `checkRefs` entry { id, text } found through
 * `findTask(id)` (the doc or the dashboard state) and not yet ticked gets checked = true, checkedAt and
 * checkedNote "answered on question <n>: <said>". `resolved` is resolveAsk's result ({ n, checkRefs, said }).
 * Mutates the tickets; returns [{ id, text }] for the checks it ticked.
 */
export function tickLinkedChecks(findTask, resolved, { now = new Date().toISOString() } = {}) {
  const ticked = [];
  for (const ref of resolved?.checkRefs || []) {
    const check = (findTask(ref.id)?.checks || []).find(c => c && c.text === ref.text);
    if (!check || check.checked) continue;
    check.checked = true;
    check.checkedAt = now;
    check.checkedNote = `answered on question ${resolved.n}: ${resolved.said || 'done'}`;
    ticked.push({ id: ref.id, text: ref.text });
  }
  return ticked;
}

const BOARD_IN_TEXT_RE = /https:\/\/claude\.ai\/(?:code\/)?artifact\/[A-Za-z0-9-]+/g;

/** The design board URLs an ask is about: its question (for W, the waitingOn text) and its board media. */
function boardsOf(ask) {
  return [...new Set([...(String(ask.text).match(BOARD_IN_TEXT_RE) || []), ...(ask.media?.board ? [ask.media.board] : [])])];
}

/**
 * AGE329 (one judgement, one card): a pick answered on its card is not asked again by the review check that
 * says "comment your pick" on the same board. `rows` = every ticket as [{ id, task }]; `resolved` is
 * resolveAsk's result ({ n, said, boards }). Mutates; returns [{ id, text }] for the checks it ticked.
 */
export function tickPickChecks(rows, resolved, { now = new Date().toISOString() } = {}) {
  const ticked = [];
  const boards = resolved?.boards || [];
  if (!boards.length) return ticked;
  for (const { id, task } of rows) {
    for (const check of task?.checks || []) {
      if (!check || check.checked || check.handedTo || !isPickCheckText(check.text.replace(/^[A-Za-z]{1,8}\d+:\s*/, ''))) continue;
      const named = [...(String(check.text).match(BOARD_IN_TEXT_RE) || []), check.link?.url];
      if (!boards.some(b => named.includes(b))) continue;
      check.checked = true;
      check.checkedAt = now;
      check.checkedNote = `answered on question ${resolved.n}: ${resolved.said || 'done'}`;
      ticked.push({ id, text: check.text });
    }
  }
  return ticked;
}

/** The reason a ticket with an open ask must not move to done (AGE98), or '' when it may. Names the way out. */
export function openAskBlock(task) {
  const open = taskAsks(task);
  if (!open.length) return '';
  const id = task?.taskId || task?.id || '<id>';
  const keys = open.map(a => a.key).join(', ');
  return `${id} still has an open ask (${keys}): answer it, or drop it with \`ch tasks answer ${id} ${open[0].key} --dismiss\``;
}

/** The decision line a ticket gets when its last answered ask closes it. */
export const ANSWER_CLOSE_LINE = 'closed: its last ask was answered; the notes run files the answer';

/** True when answering an ask leaves `task` (in `section`) with nothing to do: in review, no unticked check, no other open ask. */
export function closesAfterAnswer(task, section) {
  if (section !== 'review') return false;
  if (taskAsks(task).length) return false;
  return !(task.checks || []).some(c => c && !c.checked);
}

/** Move `id` from review to done inside `doc`, with the closing decision. Returns true when it moved. */
function moveToDone(doc, id, now) {
  const from = (doc.sections || []).find(s => (s.tasks || []).some(t => t.id === id));
  const to = (doc.sections || []).find(s => s.id === 'done');
  if (!from || !to || from === to) return false;
  const task = from.tasks.find(t => t.id === id);
  from.tasks = from.tasks.filter(t => t !== task);
  task.checked = true;
  if (!Array.isArray(task.history)) task.history = [];
  task.history.push({ at: now, event: 'moved', from: from.id, to: 'done', note: ANSWER_CLOSE_LINE });
  if (!Array.isArray(task.decisions)) task.decisions = [];
  task.decisions.push({ at: now, text: ANSWER_CLOSE_LINE });
  task.updated = now.slice(0, 10);
  if (!Array.isArray(to.tasks)) to.tasks = [];
  to.tasks.push(task);
  return true;
}

/** Move `id` to backlog inside `doc` (Park). Returns true when it moved. */
function moveToBacklog(doc, id, now) {
  const from = (doc.sections || []).find(s => (s.tasks || []).some(t => t.id === id));
  let to = (doc.sections || []).find(s => s.id === 'backlog');
  if (from && !to) { // older documents lack the section: add it before To do
    to = { id: 'backlog', name: 'Backlog', tasks: [] };
    const at = doc.sections.findIndex(s => s.id === 'todo');
    doc.sections.splice(at < 0 ? 0 : at, 0, to);
  }
  if (!from || from === to) return false;
  const task = from.tasks.find(t => t.id === id);
  from.tasks = from.tasks.filter(t => t !== task);
  if (from.id === 'review') task.checked = false;
  if (!Array.isArray(task.history)) task.history = [];
  task.history.push({ at: now, event: 'moved', from: from.id, to: 'backlog' });
  task.updated = now.slice(0, 10);
  if (!Array.isArray(to.tasks)) to.tasks = [];
  to.tasks.push(task);
  return true;
}

/**
 * Answer ticket `id`'s ask `key` and every ask on the same card (`dismiss`: this ticket's only), inside `doc` (the CLI path; the
 * dashboard does the same on its own state). Parks move to backlog; answers on done tickets are
 * filed as follow-ups through review filing (`newId(project)` allocates ids).
 * An answered / done ask ticks the checks it links (tickLinkedChecks); dismiss and park never do.
 * @returns {{ question, state, resolved: [{ id, key, decision, note }], parked: [ids], closed: [ids] (review tickets whose last ask this answered), filed: [{ handle, id }], unrouted: [handles], ticked: [{ id, text }] }}
 */
export function answerAsk(doc, id, key, { action, reply = '', newId, now = new Date().toISOString(), by = 'Tal', isLive, via } = {}) {
  const card = askCardOf(doc, id, key);
  // FRO2650: dismiss withdraws this ticket's copy only. Dismissing the whole card killed the
  // identical question just re-filed on another ticket; an answer still settles every twin.
  const members = action === 'dismiss' ? card.members.filter(m => m.id === id) : card.members;
  const { options } = card;
  const out = { question: '', state: '', resolved: [], parked: [], filed: [], unrouted: [], ticked: [], closed: [], closedByChecks: [], unpinned: [] };
  const toFile = [];
  let filedTo = ''; // the one note this answer became (twins share it)
  for (const m of members) {
    const row = flat(doc).find(r => r.task.id === m.id);
    if (!row) throw new Error(`task ${m.id} not found`);
    const r = resolveAsk(row.task, m.key, { action, reply, now, by, section: row.section, options, isLive, filedTo, via });
    if (r.note && !filedTo) filedTo = `${m.id}#${r.note.n}`;
    row.task.updated = now.slice(0, 10);
    if (action === 'answer' || action === 'done') {
      for (const t of tickLinkedChecks(id => flat(doc).find(x => x.task.id === id)?.task, r, { now })) out.ticked.push(t);
      out.ticked.push(...tickPickChecks(flat(doc).map(x => ({ id: x.task.id, task: x.task })), r, { now }));
    }
    if (!out.question) { out.question = r.question; out.state = r.state; }
    out.resolved.push({ id: m.id, key: m.key, decision: r.decision, note: r.note });
    if (r.park && moveToBacklog(doc, m.id, now)) out.parked.push(m.id);
    if ((action === 'answer' || action === 'done') && closesAfterAnswer(row.task, row.section) && moveToDone(doc, m.id, now)) {
      out.closed.push(m.id);
      out.unpinned.push(...unpinFromPlan(doc, epicsToUnpin(doc, row.task))); // a closed epic leaves the day plan
    }
    if (r.file) toFile.push(m.id);
  }
  // PRO138: ticking a linked check can finish a review (FRO2043, FRO2090 sat in review with every check ticked).
  for (const id of new Set(out.ticked.map(t => t.id))) {
    const closed = closeIfReviewComplete(doc, flat(doc).find(r => r.task.id === id)?.task, { now, note: 'every check ticked' });
    if (!closed) continue;
    out.closed.push(id);
    out.unpinned.push(...closed.unpinned);
    out.closedByChecks.push(id);
  }
  for (const tid of toFile) {
    const plan = planFiling(doc, { ticket: tid });
    if (newId) out.filed.push(...applyFiling(doc, plan, { newId, now }).filed);
    out.unrouted.push(...plan.unrouted.map(u => u.handle));
  }
  return out;
}

/**
 * Close every open merge ask on `task` whose PR has merged: its own `mergePr` asks and a legacy
 * "Merge it" line whose ticket links a PR. `prState(url)` returns { state } (e.g. 'MERGED') or
 * { error }; errors leave the ask open. Returns the rows closed.
 */
export function closeMergedAsks(task, prState, { now = new Date().toISOString() } = {}) {
  const closed = [];
  for (const row of taskAsks(task)) {
    if (row.kind !== 'merge' || !row.mergePr) continue;
    const s = prState(row.mergePr) || {};
    if (String(s.state || '').toUpperCase() !== 'MERGED') continue;
    resolveAsk(task, row.key, { action: 'done', reply: `PR merged (${row.mergePr})`, now, by: 'Auto' });
    closed.push(row);
  }
  return closed;
}

/** When the daily review-notes job starts (local time; scripts/autorun dispatcher, AGE54). */
export const NOTES_RUN_TIME = '07:50';

/**
 * PRO103: the one plain line under an ask card saying what happens to the answer. It follows the same
 * rules as resolveAsk / pendingAnswers, so it never promises what the code does not do:
 *   - a merge ask: nothing merges the PR for you; Merged closes the card, and it closes itself once the PR merges
 *   - a ticket in done / archive: any answer becomes a review note, which the daily notes run files as a ticket
 *   - a ticket in review: an own ask's answer is filed by the daily notes run (PRO104); older Left / waiting rows only get a decision
 *   - a finished open ticket (ticked, or no live run): a typed answer becomes a note, an option pick is a decision
 *   - otherwise a decision on the ticket that the run on it reads
 * `card` is a row or a card (kind, legacy, options, mergePr); `task` the ticket (checked); `section` its section;
 * `isLive(task)` as for resolveAsk (omitted: whether a run is live is unknown).
 * kind 'interpretation' (PRO96) is the interpretation card's own line.
 */
export function nextStep(card, { task, section = '', isLive } = {}) {
  if (card?.kind === 'interpretation') {
    return `OK changes nothing. Not this saves your correction as the newest note on the ticket, the next run on it builds to that, and the daily notes run (from ${NOTES_RUN_TIME}) files it.`;
  }
  const note = `becomes a ticket at the next daily notes run (from ${NOTES_RUN_TIME})`;
  const decision = 'saved on the ticket as a decision';
  const hasOptions = (card?.options || []).length > 0;
  const lead = card?.kind === 'merge'
    ? `Nothing merges the PR for you: merge it yourself, then press Merged${card.mergePr ? '; the card also closes by itself once the PR merges' : ''}. `
    : '';
  const closed = CLOSED_SECTIONS.includes(section);
  let tail;
  if (closed) {
    tail = `Your answer ${note}: the ticket is closed, so nobody would read it otherwise.`;
  } else if (section === 'review') {
    tail = !card?.legacy
      ? `Your answer is ${decision} and ${note}.`
      : `Your answer is ${decision}.`;
  } else if (card?.readBy) {
    tail = `The ${card.readBy} job reads your answer: go, or any change you type, starts it; skip moves it back.`;
  } else if (isFinished(task, section, isLive)) {
    tail = hasOptions
      ? `Picking an option is ${decision}; a typed answer ${note}, because no run is working on this ticket.`
      : `Your answer ${note}, because no run is working on this ticket.`;
  } else if (typeof isLive === 'function') {
    tail = `Your answer is ${decision}; the live run on it reads it before its PR.`;
  } else {
    tail = `Your answer is ${decision}; the next run on it reads it.`;
  }
  return card?.kind === 'merge' && !hasOptions ? lead.trim() : lead + tail;
}

/** Plain lines for a ticket's own asks, shown with its result: "Ask: <q>" (+ how it ended). `skip`: keys of open asks drawn as cards instead (AGE431). */
export function askLines(task, { skip } = {}) {
  return (task?.asks || []).filter(a => a && !(a.state === 'open' && skip?.has(String(a.n)))).map((a) => {
    const by = a.by ? ` (by ${a.by})` : '';
    const pr = a.mergePr ? ` [${a.mergePr}]` : '';
    const opts = a.options?.length ? ` [${a.options.map(o => `${o.key}: ${o.text}`).join(' | ')}]` : '';
    if (a.state === 'open') return `Ask: ${a.text}${opts}${by}${pr}`;
    const how = a.state === 'dismissed' ? 'dismissed' : a.answer ? `${a.state}: ${a.answer}` : a.state;
    return `Ask: ${a.text}${pr} (${how})`;
  });
}

/** Schema errors for one stored ask's PRO86 fields (options, recommend, details, media, sameAs). */
function askExtraErrors(a, r) {
  const errors = [];
  if (a.options !== undefined) {
    if (!Array.isArray(a.options) || a.options.some(o => !o || !/^[A-Z]$/.test(o.key) || typeof o.text !== 'string' || !o.text)) {
      errors.push(`${r}.options must be an array of { key: one capital letter, text }`);
    }
  }
  if (a.recommend !== undefined && !(Array.isArray(a.options) ? a.options : []).some(o => o && o.key === a.recommend)) errors.push(`${r}.recommend must name an option key`);
  if (a.buildApp !== undefined && (typeof a.buildApp !== 'string' || !a.buildApp)) errors.push(`${r}.buildApp must be a non-empty string (the branch build's .app path)`);
  if (a.answerImages !== undefined && (!Array.isArray(a.answerImages) || a.answerImages.some(i => typeof i !== 'string' || !i))) errors.push(`${r}.answerImages must be an array of attachment paths`);
  if (a.details !== undefined && typeof a.details !== 'string') errors.push(`${r}.details must be a string`);
  if (a.media !== undefined) {
    if (!a.media || typeof a.media !== 'object' || Array.isArray(a.media)) errors.push(`${r}.media must be an object`);
    else for (const [k, v] of Object.entries(a.media)) { const e = k === 'clips' ? clipsError(v, 'clips') : mediaPathError(k, v); if (e) errors.push(`${r}.media.${e}`); }
  }
  if (a.evalRun !== undefined) { const e = evalRunError(a.evalRun, 'evalRun'); if (e) errors.push(`${r}.${e}`); }
  if (a.sameAs !== undefined && !ID_RE.test(String(a.sameAs))) errors.push(`${r}.sameAs must be a ticket id`);
  if (a.readBy !== undefined && !READ_BY_RE.test(String(a.readBy))) errors.push(`${r}.readBy must be a short slug`);
  if (a.checkRefs !== undefined) {
    if (!Array.isArray(a.checkRefs) || a.checkRefs.some(x => !x || typeof x !== 'object' || !ID_RE.test(String(x.id)) || typeof x.text !== 'string' || !x.text.trim())) {
      errors.push(`${r}.checkRefs must be an array of { id: ticket id, text: non-empty string }`);
    }
  }
  if (a.tag !== undefined && tagError(a.tag)) errors.push(`${r}.tag: ${tagError(a.tag)}`);
  if (a.notSame !== undefined && typeof a.notSame !== 'string') errors.push(`${r}.notSame must be a string`);
  if (a.filedAs !== undefined && (typeof a.filedAs !== 'string' || !a.filedAs.trim())) errors.push(`${r}.filedAs must be a non-empty string`);
  return errors;
}

/** Schema errors for a ticket's `asks` and `resolvedAsks` (empty when valid). */
export function askErrors(task, ref) {
  const errors = [];
  if (task.asks !== undefined && task.asks !== null) {
    if (!Array.isArray(task.asks)) errors.push(`${ref}.asks must be an array`);
    else {
      const seen = new Set();
      task.asks.forEach((a, i) => {
        const r = `${ref}.asks[${i}]`;
        if (!a || typeof a !== 'object') { errors.push(`${r} must be an object`); return; }
        if (!Number.isInteger(a.n) || a.n < 1) errors.push(`${r}.n must be a positive integer`);
        else if (seen.has(a.n)) errors.push(`${r}.n ${a.n} is used twice`);
        seen.add(a.n);
        if (askTextError(a.text)) errors.push(`${r}.text: ${askTextError(a.text)}`);
        if (typeof a.at !== 'string') errors.push(`${r}.at must be an ISO string`);
        if (!ASK_STATES.includes(a.state)) errors.push(`${r}.state must be one of ${ASK_STATES.join(', ')}`);
        if (a.by !== undefined && askByError(a.by)) errors.push(`${r}.by must be a date YYYY-MM-DD`);
        if (a.mergePr !== undefined && mergePrError(a.mergePr)) errors.push(`${r}.mergePr must be a GitHub pull request URL`);
        errors.push(...askExtraErrors(a, r));
      });
    }
  }
  if (task.resolvedAsks !== undefined && task.resolvedAsks !== null) {
    if (!Array.isArray(task.resolvedAsks)) errors.push(`${ref}.resolvedAsks must be an array`);
    else task.resolvedAsks.forEach((x, i) => {
      const r = `${ref}.resolvedAsks[${i}]`;
      if (!x || typeof x !== 'object') { errors.push(`${r} must be an object`); return; }
      if (!RESOLVED_KINDS.includes(x.kind)) errors.push(`${r}.kind must be left, needs-tal or interpretation`);
      if (typeof x.text !== 'string' || !x.text) errors.push(`${r}.text must be a non-empty string`);
      if (!RESOLVED_STATES.includes(x.state)) errors.push(`${r}.state must be one of ${RESOLVED_STATES.join(', ')}`);
    });
  }
  return errors;
}

/** Keep well-formed asks / resolvedAsks only (the dashboard loader); returns { asks, resolvedAsks }. */
export function cleanAsks(task) {
  const asks = Array.isArray(task?.asks)
    ? task.asks.filter(a => a && typeof a === 'object' && Number.isInteger(a.n) && a.n > 0 && !askTextError(a.text)
      && typeof a.at === 'string' && ASK_STATES.includes(a.state)).map((a) => {
      const e = { n: a.n, at: a.at, text: a.text, state: a.state };
      for (const k of ['by', 'mergePr', 'answer', 'resolvedAt', 'recommend', 'details', 'sameAs', 'notSame', 'filedAs', 'tag', 'readBy', 'noMedia', 'buildApp', 'mergeHead', 'answeredVia', 'withdrawn']) if (typeof a[k] === 'string' && a[k]) e[k] = a[k];
      if (a.autoMerge === true) e.autoMerge = true;
      if (Array.isArray(a.answerImages)) {
        const imgs = a.answerImages.filter(i => typeof i === 'string' && i);
        if (imgs.length) e.answerImages = imgs;
      }
      if (Array.isArray(a.checkRefs)) {
        const refs = a.checkRefs.filter(x => x && ID_RE.test(String(x.id)) && typeof x.text === 'string' && x.text.trim()).map(x => ({ id: x.id, text: x.text }));
        if (refs.length) e.checkRefs = refs;
      }
      if (Array.isArray(a.options)) {
        const opts = a.options.filter(o => o && typeof o.key === 'string' && typeof o.text === 'string' && o.text).map(o => ({ key: o.key, text: o.text }));
        if (opts.length) e.options = opts;
      }
      if (a.media && typeof a.media === 'object' && !Array.isArray(a.media)) {
        const m = {};
        for (const k of MEDIA_KINDS) if (typeof a.media[k] === 'string' && !mediaPathError(k, a.media[k])) m[k] = a.media[k];
        if (m.audio && a.media.clips !== undefined && !clipsError(a.media.clips)) m.clips = a.media.clips.map(c => ({ label: c.label, audio: c.audio }));
        if (Object.keys(m).length) e.media = m;
      }
      if (a.evalRun && !evalRunError(a.evalRun)) e.evalRun = { label: a.evalRun.label.trim(), url: a.evalRun.url.trim() };
      return e;
    })
    : [];
  const resolvedAsks = Array.isArray(task?.resolvedAsks)
    ? task.resolvedAsks.filter(x => x && RESOLVED_KINDS.includes(x.kind) && typeof x.text === 'string' && x.text
      && RESOLVED_STATES.includes(x.state)).map(x => ({ kind: x.kind, text: x.text, state: x.state, at: String(x.at || '') }))
    : [];
  return { asks, resolvedAsks };
}
