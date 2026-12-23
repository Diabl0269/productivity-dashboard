/**
 * Epic readiness: is an epic Ready to run, or Not ready, and why (plain words).
 * Pure module shared by `ch tasks ready`, `ch tasks runplan`, the Plan page and ticket window,
 * and a dispatcher script (the per-child shape below is its contract).
 *
 * An epic is Ready when it is in todo or in-progress, is not a "later"/"future" bucket, has at
 * least one runnable child, is not waiting on an open pick or co-task, and every runnable child
 * says "How to check it". An epic runs by itself only when it is Ready AND has the `auto` label.
 *
 * Input is the tasks.json document shape: { sections: [{ id, tasks: [...] }], meta }.
 */

import { isDesignPick, isPickGate, isGatingCheck } from './pick-gate.js';
import { unfilledSlots } from './notes-skeleton.js';

/** Sections whose tickets are finished: they no longer block anything (an epic in review is waiting on Tal, not on work). */
const FINISHED = new Set(['done', 'review', 'archive']);
/** Labels that hold a ticket back from automatic runs: they need a human go-ahead. */
export const HELD_LABELS = ['deploy', 'money', 'public-post', 'needs-approval'];
export const AUTO_LABEL = 'auto';
/** A real bucket title: "(later)" / "(future)" anywhere, "<name> later:" (last word before the first colon), or "<name>: later ...". Not "later" mid-phrase (AGE352). */
export const LATER_TITLE = /\((later|future)\)|^[^:]*\b(later|future)\s*:|^[^:]*:\s*(later|future)\b/i;
const COMPUTER_USE_TEXT = /computer use|open\/save panel|menu bar|voiceover|another app/i;
// An autorun session that skips a ticket records only a decision saying it waits for a run Tal starts.
const SKIPPED_FOR_TAL_RUN = /waits? for a run Tal starts|left for a run Tal starts/i;
const skippedForTalRun = t => (Array.isArray(t.decisions) ? t.decisions : [])
  .some(d => SKIPPED_FOR_TAL_RUN.test(typeof d === 'string' ? d : String((d && d.text) || '')));
/** A `wait-until:YYYY-MM-DD` label or a future `snoozeUntil` date keeps a ticket out of automatic runs until that day (UTC) starts; returns the (latest) date while it still waits, else null (PRO181). */
export function waitUntilDate(t, nowMs = Date.now()) {
  const dates = [];
  for (const l of labelsOf(t)) {
    const m = /^wait-until:\s*(\d{4}-\d{2}-\d{2})$/.exec(l);
    if (m) dates.push(m[1]);
  }
  if (typeof t?.snoozeUntil === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(t.snoozeUntil)) dates.push(t.snoozeUntil);
  const waiting = dates.filter(d => Date.parse(d) > nowMs).sort();
  return waiting.length ? waiting[waiting.length - 1] : null;
}
/** PRO144: an epic still on File review's stub description (not refined into a real In plain words section). */
export function isStubEpic(task) {
  if (task && task.stub === true) return !!task.summary?.unrefinedEpic; // PRO200: a summary carries the answer
  const d = String((task && task.description) || '');
  return d.includes('Created by File review') && /fixes and design picks noted during reviews land here/i.test(d);
}
const RUNNABLE_SECTIONS = new Set(['todo', 'in-progress']);

/** Auto-queue priorities, first to run first. Stored on the epic as `autoPriority` (the ticket's own `priority` stays low/medium/high). */
export const AUTO_PRIORITIES = ['high', 'normal', 'low'];

/** An epic's queue priority: 'high' | 'normal' | 'low'; missing or unknown = 'normal'. */
export function autoPriorityOf(epic) {
  const p = String(epic?.autoPriority ?? '').trim().toLowerCase();
  return AUTO_PRIORITIES.includes(p) ? p : 'normal';
}

/** An epic's `autoRank` (finite number, lower runs first), or null when it has none. */
export function autoRankOf(epic) {
  const n = epic?.autoRank;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
}

const labelsOf = t => (t?.labels || []).map(l => String(l).trim().toLowerCase());

/** True when the epic carries the `auto` label (Tal switched Auto on for it). */
export function isAuto(task) { return labelsOf(task).includes(AUTO_LABEL); }

/** The tier named by a `model:<tier>` label, when it is one we run; else null. */
function modelTier(task) {
  const label = (task?.labels || []).find(l => /^model:\s*\S/i.test(String(l)));
  if (!label) return null;
  const tier = String(label).replace(/^model:\s*/i, '').trim().toLowerCase();
  return ['opus', 'sonnet', 'haiku'].includes(tier) ? tier : null;
}

/** The "How to check it" text of a ticket's "In plain words" section, or null when it has none. */
export function howToCheckText(task) {
  const desc = String(task?.description || '');
  const start = /^##\s+In plain words\s*$/im.exec(desc);
  if (!start) return null;
  const rest = desc.slice(start.index + start[0].length);
  const next = /^##\s/m.exec(rest);
  const body = next ? rest.slice(0, next.index) : rest;
  const at = body.search(/how to check it/i);
  return at < 0 ? null : body.slice(at);
}

/** PRO200: true when the ticket says "How to check it" (a summary carries the answer). */
export function hasHowToCheck(task) {
  if (task && task.stub === true) return !!task.summary?.hasHowToCheck;
  return howToCheckText(task) !== null;
}

/** True when checking the ticket needs computer use: the label, its How to check it text, or an autorun skip left for Tal. */
export function needsComputerUseOf(task) {
  if (task && task.stub === true) return !!task.summary?.needsComputerUse;
  const check = howToCheckText(task);
  return labelsOf(task).includes('computer-use') || (check !== null && COMPUTER_USE_TEXT.test(check)) || skippedForTalRun(task);
}

function indexDoc(doc) {
  const byId = new Map();
  const sectionOf = new Map();
  for (const sec of doc?.sections || []) {
    for (const t of sec.tasks || []) {
      if (t && t.id && !byId.has(t.id)) { byId.set(t.id, t); sectionOf.set(t.id, sec.id); }
    }
  }
  const childrenOf = new Map();
  for (const t of byId.values()) {
    if (!t.parentId) continue;
    if (!childrenOf.has(t.parentId)) childrenOf.set(t.parentId, []);
    childrenOf.get(t.parentId).push(t.id);
  }
  return { byId, sectionOf, childrenOf };
}

/** Every ticket under `epicId` at any depth, in document order of discovery. */
function descendantIds(epicId, childrenOf) {
  const seen = new Set([epicId]);
  const out = [];
  const stack = [...(childrenOf.get(epicId) || [])].reverse();
  while (stack.length) {
    const id = stack.pop();
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    stack.push(...[...(childrenOf.get(id) || [])].reverse());
  }
  return out;
}

/**
 * PRO133: loops in "what must finish first". A ticket waits on its own open `blockedBy`, on the open
 * `blockedBy` of every ancestor (its epic cannot start before those), and anything with open tickets
 * under it only finishes when they do. A cycle in that graph means nothing in it can ever run
 * (2026-11-18, FRO1750: blocked by FRO2071, which sat in FRO2046, which waited on FRO1594, FRO1750's epic).
 * Returns Map<id, id[]> of waits-on edges between open tickets.
 */
function waitEdges(ix) {
  const { byId, sectionOf, childrenOf } = ix;
  const open = id => byId.has(id) && !FINISHED.has(sectionOf.get(id));
  const edges = new Map();
  for (const t of byId.values()) {
    if (!open(t.id)) continue;
    const out = new Set((t.blockedBy || []).filter(open));
    for (let p = t.parentId, hops = 0; p && byId.has(p) && hops < 50; p = byId.get(p).parentId, hops++) {
      for (const b of byId.get(p).blockedBy || []) if (open(b)) out.add(b);
    }
    for (const d of descendantIds(t.id, childrenOf)) if (open(d)) out.add(d);
    out.delete(t.id);
    edges.set(t.id, [...out]);
  }
  return edges;
}

/** Strongly connected groups of size > 1 (Tarjan), each as a Set of ids. */
function loopGroups(edges) {
  let n = 0;
  const idx = new Map(), low = new Map(), onStack = new Set(), stack = [], groups = [];
  const visit = v => {
    idx.set(v, n); low.set(v, n); n++; stack.push(v); onStack.add(v);
    for (const w of edges.get(v) || []) {
      if (!edges.has(w)) continue;
      if (!idx.has(w)) { visit(w); low.set(v, Math.min(low.get(v), low.get(w))); }
      else if (onStack.has(w)) low.set(v, Math.min(low.get(v), idx.get(w)));
    }
    if (low.get(v) === idx.get(v)) {
      const g = new Set();
      let w;
      do { w = stack.pop(); onStack.delete(w); g.add(w); } while (w !== v);
      if (g.size > 1) groups.push(g);
    }
  };
  for (const v of edges.keys()) if (!idx.has(v)) visit(v);
  return groups;
}

const loopCache = new WeakMap();
function loopIndex(ix) {
  let li = loopCache.get(ix);
  if (!li) {
    const edges = waitEdges(ix);
    const groupOf = new Map();
    for (const g of loopGroups(edges)) for (const id of g) groupOf.set(id, g);
    li = { edges, groupOf };
    loopCache.set(ix, li);
  }
  return li;
}

/** The shortest wait cycle through `id` as ids ending back at `id` (["A","B","A"]), or null when `id` is in no loop. */
function loopPathFrom(ix, id) {
  const { edges, groupOf } = loopIndex(ix);
  const g = groupOf.get(id);
  if (!g) return null;
  const prev = new Map([[id, null]]);
  const queue = [id];
  while (queue.length) {
    const v = queue.shift();
    for (const w of edges.get(v) || []) {
      if (!g.has(w)) continue;
      if (w === id) {
        const chain = [];
        for (let x = v; x !== null; x = prev.get(x)) chain.unshift(x);
        return [...chain, id];
      }
      if (!prev.has(w)) { prev.set(w, v); queue.push(w); }
    }
  }
  return null;
}

/** Every open ticket that sits in a wait loop: [{ id, path }] with the cycle written from that ticket. Document order. */
export function dependencyLoops(doc) {
  const ix = indexDoc(doc);
  const { groupOf } = loopIndex(ix);
  const out = [];
  for (const id of ix.byId.keys()) {
    if (groupOf.has(id)) out.push({ id, path: loopPathFrom(ix, id) });
  }
  return out;
}

/**
 * PRO133: a follow-up filed for review of `sourceId` under `parentId` (an epic or ticket) can never run when
 * the source is still open and that parent's epic waits, at any depth, on the source's epic (or on the
 * source). Returns { sourceEpic } (the epic to file under instead) or null.
 */
export function reviewFollowUpLoop(doc, sourceId, parentId) {
  const ix = indexDoc(doc);
  const { byId, sectionOf } = ix;
  if (!byId.has(sourceId) || FINISHED.has(sectionOf.get(sourceId)) || !parentId || !byId.has(parentId)) return null;
  const epicOfId = id => {
    for (let t = byId.get(id), hops = 0; t && hops < 50; t = byId.get(t.parentId), hops++) if (t.type === 'epic') return t;
    return null;
  };
  const sourceEpic = epicOfId(sourceId);
  const targetEpic = epicOfId(parentId);
  if (!sourceEpic || !targetEpic || sourceEpic.id === targetEpic.id) return null;
  const open = id => byId.has(id) && !FINISHED.has(sectionOf.get(id));
  const seen = new Set([targetEpic.id]);
  const stack = [targetEpic.id];
  while (stack.length) {
    for (const b of byId.get(stack.pop()).blockedBy || []) {
      if (!open(b) || seen.has(b)) continue;
      if (b === sourceEpic.id || b === sourceId) return { sourceEpic: sourceEpic.id };
      seen.add(b);
      const be = epicOfId(b);
      if (be) stack.push(be.id);
    }
  }
  return null;
}

const softCache = new WeakMap();
/**
 * PRO138: an epic that blocks another is satisfied "softly" when everything open under it waits only on Tal
 * (no runnable ticket, none in progress): the blocked epic may start, the blocker's work needs a human first.
 * Needs at least one open ticket under it. `visiting` holds the epics being evaluated up the chain: a blocker
 * already in it is a dependency cycle and stays a hard blocker.
 */
function isSoftBlocker(ix, blockerId, visiting) {
  const b = ix.byId.get(blockerId);
  if (!b || b.type !== 'epic' || visiting.has(blockerId)) return false;
  // A blocker that itself waits (through other open blockers) on an epic being evaluated is a cycle: hard.
  const seen = new Set();
  for (const stack = [blockerId]; stack.length;) {
    const id = stack.pop();
    if (seen.has(id)) continue;
    seen.add(id);
    for (const x of ix.byId.get(id)?.blockedBy || []) {
      if (visiting.has(x)) return false;
      if (ix.byId.has(x) && !FINISHED.has(ix.sectionOf.get(x))) stack.push(x);
    }
  }
  let memo = softCache.get(ix);
  if (!memo) { memo = new Map(); softCache.set(ix, memo); }
  if (!memo.has(blockerId)) {
    const kids = readinessIn(ix, b, visiting).children;
    // AGE352: a runnable ticket that needs computer use also waits on Tal (autorun never runs it; it files a "Needs you at the Mac" card).
    memo.set(blockerId, kids.length > 0 && kids.every(c => (c.runnable && c.needsComputerUse) || (!c.runnable && c.section !== 'in-progress')));
  }
  return memo.get(blockerId);
}

/** PRO204: the epic's first open ask tagged `unblocks`: { n, ids } (ids of the open children it holds), or null. */
function askHoldOf(epic, open) {
  const ask = (epic.asks || []).find(a => a && a.state === 'open' && String(a.tag || '').toLowerCase() === 'unblocks');
  if (!ask) return null;
  const text = `${ask.text || ''} ${ask.details || ''}`;
  const named = open.filter(t => new RegExp(`\\b${t.id}\\b`).test(text));
  return { n: ask.n, ids: new Set((named.length ? named : open).map(t => t.id)) };
}

function readinessIn(ix, epic, visiting = new Set()) {
  visiting.add(epic.id);
  try { return readinessCore(ix, epic, visiting); } finally { visiting.delete(epic.id); }
}

function readinessCore(ix, epic, visiting) {
  const { byId, sectionOf, childrenOf } = ix;
  const sectionId = sectionOf.get(epic.id) || null;
  const blockerOpen = id => byId.has(id) && !FINISHED.has(sectionOf.get(id));
  const openBlockers = t => (t.blockedBy || []).filter(blockerOpen);
  // restart-without-progress, FRO1466 2026-12-09/10: a finished blocker B can leave an unticked
  // "B: ... which ... reply with ..." check on an ancestor epic; the ticket then waits on Tal's reply.
  const replyPickWait = t => {
    for (const b of t.blockedBy || []) {
      if (!byId.has(b) || !FINISHED.has(sectionOf.get(b))) continue;
      const seen = new Set([t.id]);
      for (let a = byId.get(t.parentId); a && !seen.has(a.id); a = byId.get(a.parentId)) {
        seen.add(a.id);
        const i = (a.checks || []).findIndex(c => String(c?.text).startsWith(b + ':') && isGatingCheck(c));
        if (i >= 0) return `waits on your reply to ${b}'s check ${i + 1} on ${a.id}`;
      }
    }
    return null;
  };

  // Open non-epic tickets under the epic (sub-epics are containers; their tickets count).
  const open = descendantIds(epic.id, childrenOf)
    .map(id => byId.get(id))
    .filter(t => t.type !== 'epic' && !FINISHED.has(sectionOf.get(t.id)) && !t.checked);
  const openIds = new Set(open.map(t => t.id));

  // Open picks / co-tasks that another open child waits on gate the epic.
  const gatePicks = open.filter(t => isPickGate(t) && open.some(o => o.id !== t.id && (o.blockedBy || []).includes(t.id)));

  // PRO204: an open ask tagged `unblocks` on the epic itself holds the children it names (by id in its text
  // or details), or all of them when it names none; they wake when it is answered.
  const epicAsk = askHoldOf(epic, open);

  const children = open.map(t => {
    const sec = sectionOf.get(t.id);
    const blockedBy = openBlockers(t);
    const held = labelsOf(t).filter(l => HELD_LABELS.includes(l));
    let why = null;
    const loop = loopPathFrom(ix, t.id);
    if (loop && RUNNABLE_SECTIONS.has(sec) && !isPickGate(t)) why = `loop ${loop.join(' -> ')}`;
    else if (isPickGate(t)) why = isDesignPick(t) ? 'your pick' : 'your co-task';
    else if (!RUNNABLE_SECTIONS.has(sec)) why = `in ${sec}`;
    else if (t.blocked) why = 'marked blocked';
    // A filed note whose wording is still empty is nothing to build yet; the next notes run writes it up.
    else if (unfilledSlots(t.description).length) why = 'not written up yet';
    else if (waitUntilDate(t)) why = `waits until ${waitUntilDate(t)}`;
    else if (typeof t.waitingOn === 'string' && t.waitingOn.trim()) why = `waiting on ${t.waitingOn.trim()}`;
    else if (epicAsk && epicAsk.ids.has(t.id)) why = `waits on your answer to ${epic.id} ask ${epicAsk.n}`;
    else if (blockedBy.length) {
      const pick = blockedBy.find(b => openIds.has(b) && isPickGate(byId.get(b)));
      why = pick ? `waits on your ${isDesignPick(byId.get(pick)) ? 'pick' : 'co-task'} ${pick}` : `blocked by ${blockedBy.join(', ')}`;
    } else if ((why = replyPickWait(t))) { /* held on Tal's reply */ }
    else if (held.length) why = `held: ${held.join(', ')}`;
    return {
      id: t.id,
      title: t.title || '',
      section: sec,
      runnable: why === null,
      why,
      model: modelTier(t),
      needsComputerUse: needsComputerUseOf(t),
      blockedBy,
    };
  });

  // An umbrella (an open ticket with open tickets under it) is worked through its subtasks: a run on it takes
  // its next open subtask. So it is runnable only while one of them is, and runs on their top tier. Without
  // this, an umbrella whose subtasks all wait on Tal still reads runnable and autorun restarts it for nothing
  // (2026-11-18, restart-without-progress).
  const childById = new Map(children.map(c => [c.id, c]));
  for (const c of children) {
    const subs = descendantIds(c.id, childrenOf).map(id => childById.get(id)).filter(Boolean);
    if (!subs.length || !c.runnable) continue;
    const free = subs.filter(s => s.runnable);
    if (!free.length) {
      c.runnable = false;
      c.why = `its subtasks wait: ${subs.map(s => `${s.id} ${s.why}`).join('; ')}`;
    } else if (free.some(s => s.model === 'opus')) c.model = 'opus';
    else if (!c.model && free.some(s => s.model === 'sonnet')) c.model = 'sonnet';
  }

  const runnable = children.filter(c => c.runnable);
  // Parked: the only open tickets under the epic sit in backlog (PRO72).
  const parked = children.length > 0 && children.every(c => c.section === 'backlog') ? children.map(c => c.id) : [];
  const reasons = [];
  // PRO85: the same reasons as structured data ({kind, ids, text}); `reasons` keeps the short strings for the CLI and lint.
  const reasonDetails = [];
  const addReason = (kind, ids, str) => {
    reasons.push(str);
    reasonDetails.push({ kind, ids, text: plainReasonText(str, parked) });
  };
  if (!['todo', 'in-progress'].includes(sectionId)) addReason(sectionId === 'backlog' ? 'backlog' : 'section', [], `in ${sectionId === 'backlog' ? 'backlog' : sectionId}`);
  if (LATER_TITLE.test(String(epic.title || ''))) addReason('later-bucket', [], 'a later bucket');
  const allBlockers = openBlockers(epic);
  const softBlockers = allBlockers.filter(b => isSoftBlocker(ix, b, visiting));
  const epicBlockers = allBlockers.filter(b => !softBlockers.includes(b));
  if (epicBlockers.length) addReason('epic-blocker', epicBlockers, `waits on ${epicBlockers.join(', ')}`);
  if (epic.blocked) addReason('blocked', [], 'marked blocked');
  // PRO138: a pick or co-task gates only the tickets that wait on it (they are not runnable already); the epic as
  // a whole waits on it only when nothing else is free to run.
  const waitingPicks = runnable.length ? gatePicks.map(p => p.id) : [];
  for (const p of runnable.length ? [] : gatePicks) {
    const pick = isDesignPick(p);
    addReason(pick ? 'pick' : 'co-task', [p.id], `waits on your ${pick ? 'pick' : 'co-task'} ${p.id}`);
  }
  if (!runnable.length && !reasons.length && parked.length) {
    addReason('parked', parked, `waits on ${parked.join(', ')} in backlog`);
  } else if (!runnable.length && !reasons.length) {
    const held = children.filter(c => /^held:/.test(c.why || ''));
    const looped = children.find(c => /^loop /.test(c.why || ''));
    if (looped) addReason('loop', looped.why.replace(/^loop /, '').split(' -> '), looped.why);
    else if (!children.length) addReason('empty', [], 'nothing open to run');
    else if (held.length === children.length) addReason('held', [], 'every open ticket is held for your go-ahead');
    else addReason('none-free', [], 'no ticket is free to run');
  }
  for (const c of runnable) {
    if (!hasHowToCheck(byId.get(c.id))) addReason('no-check', [c.id], `${c.id} has no How to check it`);
  }
  // Backlog tickets this epic's own "Move to To do" may promote: never a "later" bucket (PRO85).
  const backlogIds = children.filter(c => c.section === 'backlog').map(c => c.id);
  const promotable = !LATER_TITLE.test(String(epic.title || '')) && (parked.length > 0 || sectionId === 'backlog') ? backlogIds : [];

  return {
    id: epic.id,
    title: epic.title || '',
    section: sectionId,
    lane: typeof epic.lane === 'string' && epic.lane.trim() ? epic.lane.trim() : null,
    ready: reasons.length === 0,
    reasons,
    reasonDetails,
    parked,
    promotable,
    softBlockers,
    waitingPicks,
    auto: isAuto(epic),
    priority: autoPriorityOf(epic),
    autoRank: autoRankOf(epic),
    model: runnable.some(c => c.model === 'opus') ? 'opus' : 'sonnet',
    children,
  };
}

/** Readiness of one epic: { id, title, section, lane, ready, reasons, auto, priority, autoRank, model, children }. */
export function epicReadiness(doc, epic) {
  return readinessIn(indexDoc(doc), epic);
}

/** True for an open epic (todo or in-progress, not a later bucket) whose only open tickets are in backlog. */
export function isParkedEpic(r) {
  return !!r && (r.parked || []).length > 0 && ['todo', 'in-progress'].includes(r.section) && !LATER_TITLE.test(String(r.title || ''));
}

/** Readiness rows of open epics whose only open tickets are in backlog (they can never start). */
export function parkedEpics(doc) {
  return openEpicReadiness(doc).filter(isParkedEpic);
}

/**
 * PRO114: open "later"/"future" epics (any section but done, review, archive) with no open
 * non-epic ticket under them at any depth. They hold nothing, so they should be closed.
 * Returns [{ id, section }].
 */
export function emptyLaterEpics(doc) {
  const ix = indexDoc(doc);
  const out = [];
  for (const [id, t] of ix.byId) {
    const section = ix.sectionOf.get(id);
    if (t.type !== 'epic' || FINISHED.has(section) || !LATER_TITLE.test(String(t.title || ''))) continue;
    const open = descendantIds(id, ix.childrenOf)
      .map(d => ix.byId.get(d))
      .filter(d => d.type !== 'epic' && !FINISHED.has(ix.sectionOf.get(d.id)) && !d.checked);
    if (!open.length) out.push({ id, section });
  }
  return out;
}

/**
 * Would closing `closingId` leave `epic` with open work only in backlog? Returns those backlog
 * ids (non-empty) when so, else []. Used by `ch tasks review` (PRO72).
 */
export function parkedAfterClosing(doc, epic, closingId) {
  const ix = indexDoc(doc);
  if (!['todo', 'in-progress'].includes(ix.sectionOf.get(epic.id)) || LATER_TITLE.test(String(epic.title || ''))) return [];
  const open = descendantIds(epic.id, ix.childrenOf)
    .map(id => ix.byId.get(id))
    .filter(t => t.id !== closingId && t.type !== 'epic' && !FINISHED.has(ix.sectionOf.get(t.id)) && !t.checked);
  return open.length && open.every(t => ix.sectionOf.get(t.id) === 'backlog') ? open.map(t => t.id) : [];
}

/** Readiness of every open epic (any section but done, review, archive), in document order. */
export function openEpicReadiness(doc) {
  const ix = indexDoc(doc);
  const out = [];
  for (const sec of doc?.sections || []) {
    if (FINISHED.has(sec.id)) continue;
    for (const t of sec.tasks || []) {
      if (t && t.type === 'epic' && ix.byId.get(t.id) === t) out.push(readinessIn(ix, t));
    }
  }
  return out;
}

/** One line for an epic: "Ready", "Ready · Auto" or "Not ready: reason; reason". */
export function readinessLabel(r) {
  if (r.ready) return r.auto ? 'Ready · Auto' : 'Ready';
  return `Not ready: ${r.reasons.join('; ')}${r.auto ? ' (Auto is on)' : ''}`;
}

/**
 * Epics that belong in the run-plan lanes besides the pinned ones: every open epic that is
 * in progress or Ready (pins mean "this week's focus", so lanes must not depend on them).
 */
export function epicIdsForLanes(readiness, doc) {
  const inProgress = new Set();
  for (const sec of doc?.sections || []) {
    if (sec.id === 'in-progress') for (const t of sec.tasks || []) if (t.type === 'epic') inProgress.add(t.id);
  }
  return readiness.filter(r => r.ready || inProgress.has(r.id)).map(r => r.id);
}

/**
 * The order Auto epics start in: priority (high, normal, low), then `autoRank` (lower first; epics
 * without one come after ranked ones), then the order given (plan order). Returns a new array.
 * @param {{priority?: string, autoRank?: number|null}[]} readiness  epicReadiness results, in plan order
 */
export function autoQueueOrder(readiness) {
  const prio = r => AUTO_PRIORITIES.indexOf(AUTO_PRIORITIES.includes(r?.priority) ? r.priority : 'normal');
  const rank = r => (typeof r?.autoRank === 'number' && Number.isFinite(r.autoRank) ? r.autoRank : Infinity);
  return (readiness || []).map((r, i) => ({ r, i }))
    .sort((a, b) => prio(a.r) - prio(b.r)
      || (rank(a.r) === rank(b.r) ? 0 : rank(a.r) < rank(b.r) ? -1 : 1)
      || a.i - b.i)
    .map(x => x.r);
}

/** AGE347: has this epic neither auto nor no-auto, while not a later bucket? */
export function wantsAutoChoice(task) {
  if (LATER_TITLE.test(String(task?.title || ''))) return false;
  return !labelsOf(task).some(l => l === AUTO_LABEL || l === 'no-auto');
}

/** AGE347: a new epic's labels: `auto` added unless it is a later bucket or says no-auto. The dispatcher's readiness check still holds it. */
export function autoByDefault(task) {
  const labels = Array.isArray(task?.labels) ? task.labels : [];
  return wantsAutoChoice(task) ? withAutoLabel(labels, true) : labels;
}

/** A labels array with the `auto` label added (on) or removed (off); other labels untouched. Returns a new array. */
export function withAutoLabel(labels, on) {
  const list = Array.isArray(labels) ? labels : [];
  const rest = list.filter(l => String(l).trim().toLowerCase() !== AUTO_LABEL);
  return on ? [...rest, AUTO_LABEL] : rest;
}

/**
 * What an epic's compact Auto switch shows (Plan page lane cards and Ready rows).
 * @param {{id: string, ready: boolean, auto: boolean}} r  one epicReadiness result
 */
export function autoToggleView(r) {
  const waits = !r.ready;
  return {
    checked: !!r.auto,
    text: waits ? 'Auto (waits until Ready)' : 'Auto',
    title: waits
      ? `Auto is allowed for ${r.id}, but it waits until the epic is Ready`
      : `Run ${r.id} automatically`,
    ariaLabel: `Auto for ${r.id}${waits ? ', waits until Ready' : ''}`,
  };
}

/** Split the Ready list: Ready epics stay visible, Not-ready ones fold. `buttonLabel` is the fold line text. */
export function foldReadiness(readiness) {
  const list = readiness || [];
  const ready = list.filter(r => r.ready);
  const notReady = list.filter(r => !r.ready);
  return { ready, notReady, buttonLabel: `${notReady.length} not ready` };
}

const joinWords = items => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);

/** Plain sentence for ONE reason string (see `readinessIn`); `parked` names the backlog tickets of a parked epic. */
export function plainReasonText(reason, parked = []) {
  reason = String(reason || '').trim();
  let m;
  if (/^in backlog$/.test(reason) || reason === 'a later bucket') return 'Ideas waiting for your go: move one to To do to start';
  if ((m = /^in (\S+)$/.exec(reason))) return `Not started: it sits in ${m[1]}; move it to To do`;
  if ((m = /^waits on (.+) in backlog$/.exec(reason))) {
    const ids = parked && parked.length ? parked : m[1].split(/,\s*/);
    return ids.length === 1
      ? `Not ready: its only ticket, ${ids[0]}, is in backlog; move it to To do`
      : `Not ready: its only tickets, ${joinWords(ids)}, are in backlog; move one to To do`;
  }
  if ((m = /^loop (.+)$/.exec(reason))) return `Never runs: ${m[1]} wait on each other in a loop; file the follow-up under the first ticket's epic`;
  if ((m = /^waits on your pick (\S+)$/.exec(reason))) return `Waits for your design pick on ${m[1]}`;
  if ((m = /^waits on your co-task (\S+)$/.exec(reason))) return `Waits for your co-task ${m[1]}`;
  if ((m = /^waits on (.+)$/.exec(reason))) return `Waits on ${joinWords(m[1].split(/,\s*/))} to finish`;
  if (reason === 'marked blocked') return 'Marked blocked: clear the blocked flag once it can go';
  if (reason === 'nothing open to run') return 'Nothing open to run: add a ticket under it';
  if (reason === 'every open ticket is held for your go-ahead') return 'Every open ticket waits for your go-ahead: approve one to start';
  if (reason === 'no ticket is free to run') return 'No ticket is free to run: each one waits on something else';
  if ((m = /^(\S+) has no How to check it$/.exec(reason))) return `${m[1]} needs a 'How to check it' line (in its In plain words section)`;
  return reason ? `Not ready: ${reason}` : 'Not ready';
}

/**
 * ONE plain sentence for a Not-ready epic: why it cannot start and what would make it ready
 * (PRO82). Uses the most important reason (the first one). Ready rows give ''.
 * @param {{ready?: boolean, reasons?: string[], reasonDetails?: {text: string}[], parked?: string[]}} r  one epicReadiness result
 */
export function plainReasonLine(r) {
  if (!r || r.ready) return '';
  if (r.reasonDetails && r.reasonDetails.length) return r.reasonDetails[0].text;
  return plainReasonText((r.reasons || [])[0], r.parked);
}

/** The epic a ticket belongs to: itself when it is an epic, else its nearest epic ancestor, or null. */
function epicOwning(ix, id) {
  for (let t = ix.byId.get(id), hops = 0; t && hops < 50; t = ix.byId.get(t.parentId), hops++) if (t.type === 'epic') return t;
  return null;
}

/**
 * PRO151: will epic `id`, which something else waits on, ever start and finish by itself? Pure and transitive.
 * It will when work under it is already underway (the epic or an open ticket in In progress), or it is Ready with
 * Auto on, or it is Auto and waits only on epics that will themselves run. Otherwise it sits still until Tal moves it.
 * `docOrIx` is a tasks document. Returns { runs, reason, promoteIds }: `reason` completes "it is ..." in plain
 * words; `promoteIds` are the backlog tickets its "Move to To do" button moves (same list as the Not-ready card).
 */
export function blockerWillRun(docOrIx, id, seen = new Set()) {
  const ix = docOrIx && docOrIx.byId ? docOrIx : indexDoc(docOrIx);
  const yes = { runs: true, reason: '', promoteIds: [] };
  const epic = ix.byId.get(id);
  if (!epic || seen.has(id)) return yes; // unknown ids and cycles are not this predicate's call (PRO133 owns loops)
  const section = ix.sectionOf.get(id);
  if (FINISHED.has(section)) return yes;
  seen = new Set(seen).add(id);
  const underway = section === 'in-progress'
    || descendantIds(id, ix.childrenOf).some(d => ix.sectionOf.get(d) === 'in-progress' && !ix.byId.get(d).checked);
  if (underway) return yes;
  const r = readinessIn(ix, epic);
  const no = reason => ({ runs: false, reason, promoteIds: r.promotable });
  if (r.ready) return r.auto ? yes : no('Ready but Auto is off');
  const kinds = r.reasonDetails.map(d => d.kind);
  if (kinds.includes('later-bucket')) return no('in a later phase');
  if (kinds.includes('backlog')) return no('in backlog');
  if (kinds.includes('section')) return no(`in ${section}`);
  const gate = r.reasonDetails.find(d => d.kind === 'pick' || d.kind === 'co-task');
  if (gate) return no(`waiting on your ${gate.kind} ${gate.ids[0]}`);
  if (kinds.every(k => k === 'epic-blocker')) {
    if (!r.auto) return no(`waiting on ${r.reasonDetails[0].ids.join(', ')} with Auto off`);
    for (const b of r.reasonDetails[0].ids) {
      const owner = epicOwning(ix, b);
      if (!owner || owner.id === id) continue;
      const inner = blockerWillRun(ix, owner.id, seen);
      if (!inner.runs) return { runs: false, reason: `waiting on ${owner.id}, which is ${inner.reason}`, promoteIds: inner.promoteIds };
    }
    return yes;
  }
  return no(`not Ready (${r.reasons[0] || 'it cannot start'})`);
}

/**
 * PRO151: the epics that `epicId` waits on (its own open blockers, and those of its open tickets) that will not
 * start by themselves. [{ id, reason, promoteIds }]; empty when every one of them will run.
 */
export function unrunnableBlockers(doc, epicId) {
  const ix = indexDoc(doc);
  const epic = ix.byId.get(epicId);
  if (!epic) return [];
  const open = b => ix.byId.has(b) && !FINISHED.has(ix.sectionOf.get(b)) && !ix.byId.get(b).checked;
  const owners = new Map();
  for (const t of [epic, ...descendantIds(epicId, ix.childrenOf).map(d => ix.byId.get(d))]) {
    if (t !== epic && (FINISHED.has(ix.sectionOf.get(t.id)) || t.checked)) continue;
    for (const b of (t.blockedBy || []).filter(open)) {
      const owner = epicOwning(ix, b);
      if (owner && owner.id !== epicId) owners.set(owner.id, owner);
    }
  }
  const out = [];
  for (const owner of owners.values()) {
    const w = blockerWillRun(ix, owner.id);
    if (!w.runs) out.push({ id: owner.id, reason: w.reason, promoteIds: w.promoteIds });
  }
  return out;
}

/** "BAC114 will not start by itself (it is in a later phase)" for each unrunnable blocker, joined in plain words. */
export function blockerWarningText(bad) {
  const parts = bad.map(b => `${b.id} will not start by itself (it is ${b.reason})`);
  return parts.length <= 1 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}
