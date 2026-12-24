/**
 * cli/lib/ask-overlap.js — PRO90 for the CLI: "one judgement, one card".
 * Collects the unticked checks / open asks on a ticket and its epic, and builds the refusal text
 * `ch tasks ask` and `ch tasks review` die with when a question and a check repeat each other
 * (the matching rules live in shared/ask-check-overlap.js).
 */

import { epicOf } from '../../shared/review.js';
import { taskAsks } from '../../shared/asks.js';
import { overlapsForAsk, overlapsForCheck } from '../../shared/ask-check-overlap.js';
import { epicFamily } from '../../shared/answered-before.js';
import { sameCheck, samePick, summaryCovers } from '../../shared/check-repeats.js';

export const OVERLAP_HINT = 'One judgement shows once: pass --same-judgement to link them (the check row shows the question while it is open and ticks itself when answered), or --not-same "<why>" if they are different judgements.';

/** The ticket and its epic (when it has one). */
export function ticketAndEpic(doc, task) {
  const epic = epicOf(doc, task)?.task;
  return epic ? [task, epic] : [task];
}

/** Every check on the ticket and its epic as [{ id, check, n }] (n = its number in `ch tasks get`). */
export function checkEntries(doc, task) {
  return ticketAndEpic(doc, task).flatMap(t => (t.checks || []).map((check, i) => ({ id: t.id, check, n: i + 1 })));
}

/** Every open ask of the ticket and its epic as [{ id, ask }] (own asks only, not older Left lines). */
export function askEntries(doc, task) {
  return ticketAndEpic(doc, task).flatMap(t => taskAsks(t).filter(r => !r.legacy).map(ask => ({ id: t.id, ask })));
}

/** One line per overlapping check entry: "<ticket> check <n>: <text>" (a check not stored yet has no n). */
export function checkLines(entries) {
  return entries.map(e => (e.n ? `  ${e.id} check ${e.n}: ${e.check.text}` : `  ${e.id} new check: ${e.check.text}`));
}

/** Refusal for a question that repeats checks. */
export function askOverlapMessage(entries) {
  return `this question repeats a check:\n${checkLines(entries).join('\n')}\n${OVERLAP_HINT}`;
}

/** Refusal for a new check that repeats open questions. */
export function checkOverlapMessage(rows) {
  const lines = rows.map(r => `  ${r.id} question ${r.ask.key}: ${r.ask.text}   (for check: ${r.forCheck})`);
  return `a new check repeats an open question:\n${lines.join('\n')}\n${OVERLAP_HINT}`;
}

/**
 * PRO90 for `ch tasks review`: compare this call's new checks with the open asks on the ticket and
 * its epic, and the call's own `--ask` questions with the checks they would sit beside. Where a check
 * lands the epic's copy is "<child id>: <text>" (rollUpIntoEpic), so links use that text.
 * `askTexts` = the --ask questions; `sameJudgement` / `notSame` are the flags (notSame undefined when absent).
 * Mutates nothing: returns { error, links, askRefs } where `links` = [{ owner, key, ref }] to add to
 * existing asks (applyLinks) and `askRefs[i]` = the checkRefs for the i-th --ask.
 */
export function reviewOverlap(doc, task, checkItems, { askTexts = [], sameJudgement = false, notSame } = {}) {
  const epic = epicOf(doc, task)?.task;
  const landing = (text) => (epic ? { id: epic.id, text: `${task.id}: ${text}` } : { id: task.id, text });
  const flagged = sameJudgement || notSame !== undefined;
  const out = { error: null, links: [], askRefs: [] };

  const rows = [];
  for (const item of checkItems) {
    const land = landing(item.text);
    for (const hit of overlapsForCheck({ text: item.text, heldPr: item.heldPr }, askEntries(doc, task))) {
      if ((hit.ask.checkRefs || []).some(r => r.id === land.id && r.text === land.text)) continue; // already linked
      rows.push({ ...hit, forCheck: item.text, land });
    }
  }
  if (rows.length && !flagged) { out.error = checkOverlapMessage(rows); return out; }
  if (sameJudgement) for (const r of rows) out.links.push({ owner: ticketAndEpic(doc, task).find(t => t.id === r.id), key: r.ask.key, ref: r.land });

  const existing = checkEntries(doc, task);
  const fresh = checkItems.map(i => landing(i.text))
    .filter(l => !existing.some(e => e.id === l.id && e.check.text === l.text))
    .map(l => ({ id: l.id, n: 0, check: { text: l.text, heldPr: checkItems.find(i => landing(i.text).text === l.text)?.heldPr } }));
  for (const text of askTexts) {
    const hits = overlapsForAsk({ text }, [...existing, ...fresh]);
    if (hits.length && !flagged) { out.error = askOverlapMessage(hits); return out; }
    out.askRefs.push(sameJudgement && hits.length ? hits.map(h => ({ id: h.id, text: h.check.text })) : undefined);
  }
  return out;
}

const clip = (s) => { const x = String(s ?? '').replace(/\s+/g, ' ').trim(); return x.length > 160 ? `${x.slice(0, 157)}...` : x; };
const NOT_SAME_HINT = 'Post one of them only. If they really are different judgements, add --not-same "<why>".';
/** Every open or answered question on the tickets of the epic, as [{ id, ask }] (dismissed and merged ones left out). */
function familyAsks(doc, task) {
  return epicFamily(doc, task).flatMap(t => (t.asks || []).filter(a => a && (!a.state || ['open', 'answered', 'done'].includes(a.state))).map(ask => ({ id: t.id, ask })));
}

/**
 * PRO224: why these new checks (`items`: { text, audio?, clips? }) repeat something already put to the reviewer, or ''. Compared with
 * the open checks of the ticket and its epic and with each other: a check that says the same (a held twin from the same review is folded in
 * by absorbIntoHeld), a summary over things that have their own check; and with the questions of the whole epic: a pick asked on a sibling ticket.
 * The same text again from the same ticket is a repeated review, not a repeat (addChecks skips it).
 * `linkable`: the caller runs reviewOverlap next, which refuses or links (--same-judgement) a check that repeats an open
 * question of the ticket or its epic, so those are left to it.
 */
export function checkRepeatMessage(doc, task, items, { linkable = false } = {}) {
  const own = (text) => String(text).replace(new RegExp(`^${task.id}:\\s*`), '');
  const list = (items || []).map(i => ({ ...i, text: own(i.text) }));
  const fresh = list.map(i => i.text);
  const stored = checkEntries(doc, task)
    .filter(e => e.check && !e.check.checked && !e.check.handedTo)
    .filter(e => !((e.id === task.id || own(e.check.text) !== e.check.text) && fresh.includes(own(e.check.text))))
    .map(e => ({ where: `${e.id} check ${e.n}`, text: e.check.text, audio: e.check.audio, clips: e.check.clips }));
  const lines = [];
  fresh.forEach((text, i) => {
    const hit = stored.find(s => sameCheck(list[i], s));
    if (hit) lines.push(`"${clip(text)}" repeats ${hit.where}: "${clip(hit.text)}"`);
    const twin = list.slice(0, i).find(o => o.text !== text && sameCheck(list[i], o));
    if (twin) lines.push(`"${clip(text)}" repeats another check of this call: "${clip(twin.text)}"`);
    const linked = linkable ? overlapsForCheck({ text, heldPr: list[i].heldPr }, askEntries(doc, task)).map(r => `${r.id}#${r.ask.key}`) : [];
    const pick = familyAsks(doc, task).find(r => samePick(text, r.ask) && !(r.ask.state === 'open' && linked.includes(`${r.id}#${r.ask.n}`)) && !(r.ask.checkRefs || []).some(c => own(c.text) === text));
    if (pick) lines.push(`"${clip(text)}" asks the pick ${pick.id} already asks${pick.ask.answer ? ` (answered: ${clip(pick.ask.answer)})` : ''}: "${clip(pick.ask.text)}"`);
    const others = [...fresh.filter((_, j) => j !== i), ...stored.map(s => s.text)];
    const covered = summaryCovers(text, others);
    if (covered.length) lines.push(`"${clip(text)}" sums up ${covered.length} things that each have their own check: ${covered.slice(0, 4).map(c => `"${clip(c)}"`).join(', ')}`);
  });
  for (const s of stored) {
    if (!fresh.length) break;
    const covered = summaryCovers(s.text, [...fresh, ...stored.filter(x => x !== s).map(x => x.text)]).filter(c => fresh.includes(c));
    if (covered.length) lines.push(`${covered.map(c => `"${clip(c)}"`).join(', ')} is already covered by the summary ${s.where}: "${clip(s.text)}"`);
  }
  return lines.length ? `asked twice (${lines.length}):\n${lines.map(l => `  - ${l}`).join('\n')}\n${NOT_SAME_HINT}` : '';
}

/** PRO224: why a new question repeats a pick still open on another ticket of the epic, or ''. (Answered ones: answeredBefore.) */
export function askRepeatMessage(doc, task, ask) {
  const hit = familyAsks(doc, task).find(r => r.id !== task.id && r.ask.state === 'open' && samePick(ask.text, r.ask));
  return hit ? `${hit.id} already asks this pick: "${clip(hit.ask.text)}"\nShow both tickets on that one card with --same-as ${hit.id}, or add --not-same "<why>" if it is a different choice.` : '';
}

/** PRO224: the same for a `review --ask` question, which has no --same-as and no answeredBefore: open or answered, or ''. */
export function reviewAskRepeatMessage(doc, task, text) {
  const hit = familyAsks(doc, task).find(r => (r.id !== task.id || r.ask.text !== text) && samePick(text, r.ask));
  if (!hit) return '';
  const answer = hit.ask.answer ? ` (answered: ${clip(hit.ask.answer)})` : '';
  return `--ask "${clip(text)}" asks the pick ${hit.id} already asks${answer}: "${clip(hit.ask.text)}"\n${answer ? 'Use that answer' : `Leave it out, or show both tickets on that card with ch tasks ask --same-as ${hit.id}`}; --not-same "<why>" if it is a different choice.`;
}

/** Add the refs of `links` (from reviewOverlap) to the open asks they name. */
export function applyLinks(links) {
  for (const { owner, key, ref } of links) {
    const ask = (owner?.asks || []).find(a => String(a.n) === String(key));
    if (!ask) continue;
    if (!Array.isArray(ask.checkRefs)) ask.checkRefs = [];
    if (!ask.checkRefs.some(r => r.id === ref.id && r.text === ref.text)) ask.checkRefs.push({ id: ref.id, text: ref.text });
  }
}
