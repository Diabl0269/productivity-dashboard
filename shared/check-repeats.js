/**
 * shared/check-repeats.js — PRO224 (kind repeated-or-unclear-check): one judgement is asked once.
 *
 * shared/ask-check-overlap.js compares a check with a question on the same card. This module holds the other three
 * shapes that reached the reviewer twice:
 *   - a check that repeats another check (a plain one beside its own "Try on branch X: ..." twin);
 *   - a pick ("A, B or C?") already asked on a sibling ticket of the epic, open or answered;
 *   - a summary ("which of these are close?") over things that each have their own check.
 * Pure (no fs, no DOM); used by the CLI on every path that posts a check or a question.
 */

import { sameJudgement, HELD_LEAD, HELD_TAIL } from './ask-check-overlap.js';
import { shareKeyWords } from './answered-before.js';
import { asksForPick, isPickCheckText } from './review.js';

const ID_RE = /^[A-Za-z]{1,8}\d+:\s*/;
const bare = (text) => String(text ?? '').replace(ID_RE, '').trim();
// The capital that only starts a sentence is dropped, so a capital left in a token marks a name.
const tokens = (text) => bare(text).replace(HELD_LEAD, '').replace(HELD_TAIL, '')
  .replace(/(^|[.!?:]\s+)(\p{Lu})(?=\p{Ll}*\b)/gu, (_, lead, c) => lead + c.toLowerCase()).match(/[\p{L}\p{N}]+/gu) || [];

/** The runs of words that differ between two token lists (longest common subsequence): [{ a: [...], b: [...] }]. */
function hunks(a, b) {
  const eq = (i, j) => a[i].toLowerCase() === b[j].toLowerCase();
  const len = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) len[i][j] = eq(i, j) ? len[i + 1][j + 1] + 1 : Math.max(len[i + 1][j], len[i][j + 1]);
  }
  const out = [];
  let cur = null;
  for (let i = 0, j = 0; i < a.length || j < b.length;) {
    if (i < a.length && j < b.length && eq(i, j)) { cur = null; i++; j++; continue; }
    if (!cur) out.push(cur = { a: [], b: [] });
    if (j >= b.length || (i < a.length && len[i + 1][j] >= len[i][j + 1])) cur.a.push(a[i++]);
    else cur.b.push(b[j++]);
  }
  return out;
}

const isName = (w) => /^\p{Lu}/u.test(w) || /\d/.test(w);

/** Same sentence about two differently named things ("in Theme One ..." / "in Theme Two ...", bar 2 / bar 9)? */
function namesDifferentThings(a, b) {
  return hunks(tokens(a), tokens(b)).some(h => h.a.some(isName) && h.b.some(isName));
}

const audioOf = (c) => (c.clips?.length ? c.clips.map(x => x.audio) : [c.audio]).filter(Boolean);
/** Both have recordings and share none: the same words about another sound ("does ours read as a ...?"). */
function differentClips(a, b) {
  const x = audioOf(a);
  const y = audioOf(b);
  return x.length > 0 && y.length > 0 && !x.some(p => y.includes(p));
}

/** Do two checks ({ text, audio?, clips? }) put the same judgement to the reviewer? The same clips alone never make them one. */
export function sameCheck(a, b) {
  return sameJudgement(a.text, b.text) && !namesDifferentThings(a.text, b.text) && !differentClips(a, b);
}

const versionCodes = (text) => new Set(bare(text).match(/\b(?:[A-Z]{1,2}|v)\d+\b/g) || []);
/** Do the two texts name different rounds ("R6" / "R9", "v12" / "v13")? A later round is a new question. */
function differentRound(a, b) {
  const x = versionCodes(a);
  const y = versionCodes(b);
  return (x.size > 0 || y.size > 0) && ![...x].some(v => y.has(v));
}

const WHICH_RE = /\bwhich\b/i;
const isPick = (text) => isPickCheckText(bare(text)) || (asksForPick(text) && WHICH_RE.test(text)) || (asksForPick(text) && /\bhow (?:should|do|would)\b/i.test(text));

/** Does `text` ask for the pick that `ask` already asks (or asked)? */
export function samePick(text, ask) {
  if (!ask || ask.mergePr || ask.startCard) return false;
  if (!isPick(text) || !(isPick(ask.text) || (ask.options || []).length > 1)) return false;
  return shareKeyWords(bare(text), ask.text) && !differentRound(text, ask.text);
}

// "Which families are close?", "reply with the names": one question over several things.
// Plural only: "which is closest?" chooses between takes of one thing.
const SUMMARY_RE = /\bwhich (?:\w+ ){0,2}(?:are|ones|of (?:them|these|those))\b|\b(?:reply|answer) with the (?:\w+ )?names\b/i;
const LIST_RE = /[^,:.;?]+(?:,[^,:.;?]+)+,?\s+(?:and|or)\s+[^,:.;?]+/i;

/** The checks of `others` that a summary check covers one by one ([] unless it covers two or more). */
export function summaryCovers(text, others) {
  const t = bare(text);
  const list = LIST_RE.exec(t)?.[0];
  if (!list || !SUMMARY_RE.test(t)) return [];
  const listed = new Set((list.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []));
  const sets = others.map(o => new Set((bare(o).toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [])));
  // Only a word that one of them alone uses names its thing: "listen" or "real" is in all of them.
  const hits = others.filter((o, i) => !LIST_RE.test(bare(o).split(/[.:?]/)[0])
    && [...sets[i]].some(w => listed.has(w) && !sets.some((s, j) => j !== i && s.has(w))));
  return hits.length >= 2 ? hits : [];
}

const lastQuestion = (text) => (bare(text).match(/[^.!?]+\?/g) || []).pop()?.trim() || '';

/**
 * One review call with a held PR posts the plain check and its "Try on branch X: ..." twin: keep the held one, with
 * the plain one's question in it. Only the first match is folded, so no second check's evidence is lost: another one is
 * then refused as a repeat. Returns { text, dropped }: the held text to post and the plain check it replaces ([] or one).
 */
export function absorbIntoHeld(heldText, plain) {
  const dropped = (plain || []).filter(p => sameCheck({ text: p.text }, { text: heldText })).slice(0, 1);
  let held = heldText;
  const question = dropped.length ? lastQuestion(dropped[0].text) : '';
  const asked = lastQuestion(held);
  if (question && !(asked && (held.includes(question) || sameJudgement(asked, question)))) {
    const tail = HELD_TAIL.exec(held);
    const body = (tail ? held.slice(0, tail.index) : held).replace(/[\s.]+$/, '');
    held = `${body}${body.endsWith('?') ? '' : '.'} ${question}${tail ? ' Then reply merge or keep held.' : ''}`;
  }
  return { text: held, dropped };
}
