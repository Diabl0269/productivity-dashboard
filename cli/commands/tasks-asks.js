/**
 * cli/commands/tasks-asks.js
 * Decisions a session leaves for Tal, shown in the Plan page's "For you" list (PRO73, PRO86):
 *   ask <id> "<question>" [--option "A: ..."]... [--recommend A] --details "<at least 60 chars>"
 *       [--video|--image|--project <path>] [--audio [<label>=]<path>]... (one per recording, each named; never joined) [--board <claude.ai artifact url>] [--link <url>] [--same-as <id>] [--ask-by YYYY-MM-DD] [--merge-pr URL [--no-media "<why>"] [--build-app <path to the branch's .app>]]
 *       [--same-judgement | --not-same "<why>"] [--link-check <ticket>:<n>]... [--tag <area>] [--read-by <job-slug>] [--json]
 *   ask-eval <id> <n> (--eval-run <url> [--eval-run-label L] | --no-eval "<why>")   add the eval run (or 'no eval ran') to an open ask (AGE244)
 *   answer <id> [<key>] <A|B|"reply"> [--done | --dismiss | --park ["reason"]] [--json]
 *   answer <id> <key> --reopen [--json]   put a dismissed / answered question back to open (PRO107)
 *   asks [--ticket ID] [--tag <area>] [--refresh] [--json]   (AGE220: area = merge, reply, account, unblocks, marketing, design or taste)
 * Keys come from `ch tasks asks`: the ask's number, L<i> for an older Left question, W for a
 * ticket whose waitingOn names Tal. Rules and shapes: shared/asks.js.
 */

import path from 'node:path';
import { answeredBefore, answeredBeforeMessage } from '../../shared/answered-before.js';
import { parse } from '../lib/args.js';
import { print, jsonOut, ok, die, printErr } from '../lib/output.js';
import { load, save, findTask, todayStr, nextId } from '../lib/tasks-store.js';
import {
  addAsk, setAskEvalRun, reopenAsk, reopenHint, openAsks, groupAsks, answerAsk, liveOwnerOf, closeMergedAsks, asksNotice, countAsks, taskAsks, onlyAskKey, MEDIA_KINDS,
} from '../../shared/asks.js';
import { ghPrState } from '../lib/open-pr-gate.js';
import { stampLinkedPr } from '../lib/late-held-pr.js';
import { clearMergedHeldPrs } from '../../shared/held-pr.js';
import { overlapsForAsk } from '../../shared/ask-check-overlap.js';
import { checkEntries, askOverlapMessage, askRepeatMessage, ticketAndEpic } from '../lib/ask-overlap.js';
import { tagError, tagText } from '../../shared/ask-tags.js';
import { toEvidenceRel, resolveEvidence, resolveBuildApp, registerReviewApp } from '../lib/evidence.js';
import { dataRoot } from '../lib/io.js';
import { wavFileRmsDb, clipLevelProblem } from '../lib/wav-level.js';
import { splitLabelledAudio } from '../../shared/review.js';
import { autoMergeProblem, cleanSha } from '../../shared/ask-auto-merge.js';
import { liveEpicsNow } from '../lib/next-start-inputs.js';

/** The ticket's labels plus its epic's (a ui / audio ticket's questions need media). */
function labelsOf(doc, task) {
  return ticketAndEpic(doc, task).flatMap(t => t.labels || []);
}

function ticketOrDie(doc, id) {
  const found = findTask(doc, id);
  if (!found) die(`task ${id} not found. Try: ch tasks list`);
  return found.task;
}

/** A media path as stored on the ask (relative to $CH_HOME/evidence); dies when bad or missing. */
function mediaRelOrDie(value, kind) {
  const home = dataRoot();
  let rel;
  try { rel = toEvidenceRel(home, value, kind); } catch (e) { die(`--${kind}: ${e.message}`); }
  try { resolveEvidence(home, rel, kind); } catch {
    die(`--${kind}: not found or outside the evidence folder: ${value} (looked in ${path.join(home, 'evidence', rel)})`);
  }
  return rel;
}

const checkHasMedia = c => !!(c?.clips?.length || c?.audio || c?.video || c?.image || c?.project);

const ASK_EVAL_USAGE = 'usage: ch tasks ask-eval <id> <ask n> (--eval-run <viewer run url> [--eval-run-label "<what it tested>"] | --no-eval "<why no eval ran>")';
const ASK_USAGE = 'usage: ch tasks ask <id> "<question, max 140 chars>" [--option "A: ..."]... [--recommend A] --details "<at least 60 chars: which screen or card, what to try, why it matters>" [--video|--image|--project <path>] [--audio [<label>=]<path>]... [--board <claude.ai artifact url>] [--eval-run <viewer run url> [--eval-run-label "<what it tested>"]] [--same-as <id>] [--ask-by YYYY-MM-DD] [--merge-pr URL [--no-media "<why>"] [--build-app <path.app>] [--merge-head <sha>]] [--same-judgement | --not-same "<why>"] [--link-check <ticket>:<n>]... [--tag marketing|design|merge|taste|account|unblocks] [--read-by <job-slug>] [--start-card] [--json]';

/** The `buildApp` a linked check holds for the same PR, or undefined. */
function lentBuildApp(refs, mergePr) {
  const key = u => String(u ?? '').trim().replace(/\/+$/, '').toLowerCase();
  return refs.map(r => r.check.heldPr).find(h => h?.buildApp && key(h.pr) === key(mergePr))?.buildApp;
}

/** `--audio [<label>=]<path>` values: { audio } for one bare clip, { audio, clips } when named (several must be). */
function audioMedia(list) {
  const clips = (list || []).map((raw) => {
    const clip = splitLabelledAudio(raw);
    return { ...clip, audio: mediaRelOrDie(clip.audio, 'audio') };
  });
  if (!clips.length) return {};
  if (clips.length > 1 && clips.some(c => !c.label)) die('ask: several --audio clips, so name each one: --audio <label>=<path>');
  if (clips.length === 1 && !clips[0].label) return { audio: clips[0].audio };
  const home = dataRoot();
  const level = clipLevelProblem(clips.map(c => ({ label: c.label, db: wavFileRmsDb(resolveEvidence(home, c.audio, 'audio')) })), 'the ask');
  if (level) die(level.replace(' (--allow-check-owner overrides.)', '')); // ask has no override flag
  return { audio: clips[0].audio, clips };
}

/** `ch tasks ask <id> "<question>"`: leave a decision for Tal on the ticket (sets its waitingOn). */
export async function cmdAsk(argv) {
  const { values, positionals } = parse(argv, {
    'ask-by': { type: 'string' },
    'merge-pr': { type: 'string' },
    'build-app': { type: 'string' },
    'merge-head': { type: 'string' },
    option: { type: 'string', multiple: true },
    recommend: { type: 'string' },
    'read-by': { type: 'string' },
    details: { type: 'string' },
    video: { type: 'string' },
    audio: { type: 'string', multiple: true },
    image: { type: 'string' },
    project: { type: 'string' },
    board: { type: 'string' },
    'eval-run': { type: 'string' },
    'eval-run-label': { type: 'string' },
    link: { type: 'string' },
    'same-as': { type: 'string' },
    'same-judgement': { type: 'boolean' },
    'not-same': { type: 'string' },
    'start-card': { type: 'boolean' },
    'no-media': { type: 'string' },
    'link-check': { type: 'string', multiple: true },
    tag: { type: 'string' },
    json: { type: 'boolean', short: 'j' },
  });
  const [id, text] = positionals;
  if (!id || text === undefined) die(ASK_USAGE);
  const doc = load();
  const task = ticketOrDie(doc, id);
  if (values['same-as']) ticketOrDie(doc, values['same-as']);
  if (values.tag !== undefined && tagError(values.tag)) die(`ask: ${tagError(values.tag)}`);
  let buildApp;
  if (values['build-app'] !== undefined) {
    if (!values['merge-pr']) die('ask: --build-app goes with --merge-pr (the build of the unmerged branch)');
    buildApp = resolveBuildApp(values['build-app']);
    if (!buildApp) die(`ask: --build-app must be an existing .app bundle: ${values['build-app'].trim()}`);
  }
  const media = {};
  for (const kind of MEDIA_KINDS) if (kind !== 'audio' && values[kind]) media[kind] = kind === 'board' ? values[kind].trim() : mediaRelOrDie(values[kind], kind);
  Object.assign(media, audioMedia(values.audio));
  // PRO90: one judgement, one card: a question that repeats an unticked check on the ticket or its epic links to it or says it differs.
  if (values['same-judgement'] && values['not-same'] !== undefined) die('ask: pass --same-judgement or --not-same, not both');
  if (values['not-same'] !== undefined && !values['not-same'].trim()) die('ask: --not-same needs a reason: --not-same "<why these are different judgements>"');
  // PRO209: what Tal already answered, decided or dismissed here comes first; a merge ask is about a PR, not a topic.
  if (!values['merge-pr'] && values['not-same'] === undefined) {
    const prior = answeredBefore(doc, task, text, values.details);
    if (prior.length) die(`ask: ${answeredBeforeMessage(prior)}`);
    const sibling = values['same-as'] ? '' : askRepeatMessage(doc, task, { text });
    if (sibling) die(`ask: ${sibling}`);
  }
  const entries = checkEntries(doc, task);
  const overlaps = overlapsForAsk({ text, details: values.details, mergePr: values['merge-pr'] }, entries);
  const linked = (values['link-check'] || []).map((spec) => {
    const m = /^([A-Za-z]{1,8}\d+):(\d+)$/.exec(String(spec).trim());
    if (!m) die(`ask: --link-check needs <ticket>:<n> (n as ch tasks get lists the check), got "${spec}"`);
    const e = entries.find(x => x.id === m[1] && x.n === Number(m[2]));
    if (!e) die(`ask: --link-check ${spec}: no check ${m[2]} on ${m[1]} (only ${task.id}${entries.some(x => x.id !== task.id) ? ' and its epic' : ''} are searched)`);
    if (e.check.checked || e.check.handedTo) die(`ask: --link-check ${spec}: that check is already ticked or handed on`);
    return e;
  });
  if (values['same-judgement'] && !overlaps.length && !linked.length) {
    const open = entries.filter(e => !e.check.checked && !e.check.handedTo).slice(0, 10).map(e => `${e.id} ${e.n}: ${e.check.text}`);
    die(`ask: --same-judgement found no open check that repeats this question; link one by number with --link-check <ticket>:<n> (open checks: ${open.join('; ') || 'none'})`);
  }
  if (overlaps.length && !values['same-judgement'] && !linked.length && values['not-same'] === undefined) die(`ask: ${askOverlapMessage(overlaps)}`);
  const refSet = values['same-judgement'] ? [...overlaps, ...linked] : linked;
  const checkRefs = refSet.length ? [...new Map(refSet.map(o => [`${o.id}\0${o.check.text}`, { id: o.id, text: o.check.text }])).values()] : undefined;
  // Open project on an unmerged desktop PR needs that branch's build; a linked held check may already name it.
  const lent = buildApp || !values['merge-pr'] ? undefined : lentBuildApp(refSet, values['merge-pr']);
  if (!buildApp && !lent && values['merge-pr'] && values.project && task.project === 'frontend' && process.env.CH_NO_CHECK_PROJECT_GATE !== '1') {
    die(`ask: ${task.id}: Open project on an unmerged PR needs a build of its branch. Build the branch's app in its worktree (agentsynth profile slot build) and pass --build-app <path to the .app>.`);
  }
  let ask;
  try {
    ask = addAsk(task, {
      text, by: values['ask-by'], mergePr: values['merge-pr'], options: values.option, recommend: values.recommend,
      details: values.details, link: values.link, media, evalRun: evalRunOf(values), sameAs: values['same-as'], checkRefs, linkedMedia: refSet.some(o => checkHasMedia(o.check)), notSame: values['not-same'], tag: values.tag, readBy: values['read-by'], startCard: values['start-card'] === true, noMedia: values['no-media'], buildApp: buildApp || lent, mergeHead: values['merge-head'] || prHead(values['merge-pr']),
      labels: labelsOf(doc, task),
    });
  } catch (e) { die(`ask: ${e.message}`); }
  if (buildApp) registerReviewApp(dataRoot(), buildApp);
  // After addAsk: a label stamped earlier would make this ask overlap its own checks.
  if (values['merge-pr']) stampLinkedPr(doc, task, ask.mergePr, { buildApp: buildApp || lent, today: todayStr() });
  task.updated = todayStr();
  save(doc);
  if (values.json) { jsonOut({ id: task.id, ask, asksForTal: countAsks(doc) }); return; }
  ok(`ask ${task.id} #${ask.n}: ${ask.text}${ask.mergePr ? ' (closes when the PR merges)' : ''} (waiting on Tal)`);
  if (ask.mergePr) print(autoMergeNote(ask));
  if (ask.checkRefs) print(`linked ${ask.checkRefs.length} check(s): they hide while the question is open and tick when it is answered`);
  print(asksNotice(countAsks(doc)));
}

/** The PR's head commit for the merge guard, or undefined when gh cannot say (sandbox, offline). */
function prHead(url) {
  return url ? cleanSha(ghPrState(url).head) || undefined : undefined;
}

/** Whether a pick of A can be merged by automation, and what is missing when not. */
function autoMergeNote(ask) {
  if (!ask.autoMerge) return `auto-merge: off, ${autoMergeProblem(ask)}`;
  return ask.mergeHead ? `auto-merge: eligible at ${ask.mergeHead.slice(0, 7)}` : 'auto-merge: off, no head commit (gh could not read the PR): dismiss and ask again with --merge-head "$(git rev-parse HEAD)"';
}

/** AGE244: `--eval-run <url> [--eval-run-label "<what it tested>"]` as { label, url }, or undefined. */
function evalRunOf(values) {
  if (values['eval-run-label'] && !values['eval-run']) die('ask: --eval-run-label needs --eval-run <viewer run url>');
  return values['eval-run'] ? { label: values['eval-run-label'] || 'Eval run', url: values['eval-run'] } : undefined;
}

/** AGE244: `ch tasks ask-eval <id> <n> (--eval-run <url> [--eval-run-label L] | --no-eval "<why>")`: add the eval proof to an open ask. */
export async function cmdAskEval(argv) {
  const { values, positionals } = parse(argv, {
    'eval-run': { type: 'string' }, 'eval-run-label': { type: 'string' }, 'no-eval': { type: 'string' }, json: { type: 'boolean', short: 'j' },
  });
  const [id, n] = positionals;
  if (!id || !/^\d+$/.test(n || '')) die(ASK_EVAL_USAGE);
  const doc = load();
  const task = ticketOrDie(doc, id);
  let ask;
  try { ask = setAskEvalRun(task, Number(n), { evalRun: evalRunOf(values), noEval: values['no-eval'] }); } catch (e) { die(`ask-eval: ${e.message}`); }
  task.updated = todayStr();
  save(doc);
  if (values.json) { jsonOut({ id: task.id, ask }); return; }
  ok(`ask ${task.id} #${ask.n}: ${ask.evalRun ? `eval run linked (${ask.evalRun.label})` : 'says no eval ran'}`);
}

/** Split `answer` positionals into { key, reply } for `task`. */
function keyAndReply(task, rest, flagged) {
  const keys = taskAsks(task).map(a => a.key);
  const isKey = (s) => keys.some(k => k.toUpperCase() === String(s).trim().toUpperCase());
  if (rest.length >= 2) return { key: rest[0], reply: rest[1] };
  if (rest.length === 1 && isKey(rest[0]) && (flagged || keys.length > 1)) return { key: rest[0], reply: '' };
  const only = onlyAskKey(task);
  if (!only) die(`answer: ${task.id} has ${keys.length ? `${keys.length} open asks (${keys.join(', ')}): name one` : 'no open ask'}. Keys: ch tasks asks --ticket ${task.id}`);
  return { key: only, reply: rest[0] ?? '' };
}

/** PRO107: `ch tasks answer <id> <key> --reopen`: a dismissed or answered question goes back to open. */
function reopenCmd(id, rest, values) {
  if (values.done || values.dismiss || values.park) die('answer: --reopen does not go with --done, --dismiss or --park');
  if (rest.length !== 1) die('answer: --reopen takes the ticket and the question number: ch tasks answer <id> <key> --reopen');
  const doc = load();
  const task = ticketOrDie(doc, id);
  const lookup = (tid) => {
    for (const section of doc.sections || []) for (const t of section.tasks || []) if (t.id === tid) return { task: t, section: section.id };
    return null;
  };
  const before = (task.asks || []).find(a => String(a?.n) === String(rest[0]).trim());
  const hint = before ? reopenHint(task, before).line : '';
  let out;
  try { out = reopenAsk(task, rest[0], { lookup }); } catch (e) { die(`answer: ${e.message}`); }
  task.updated = todayStr();
  save(doc);
  if (values.json) { jsonOut({ id: task.id, key: out.key, state: 'open', hint, asksForTal: countAsks(doc) }); return; }
  ok(`${task.id} question ${out.key} reopened: ${out.question}`);
  print(hint);
  print(asksNotice(countAsks(doc)));
}

/** `ch tasks answer <id> [<key>] <A|B|reply>`: resolve an ask (and its same-question twins); the answer drives the work. */
export async function cmdAnswer(argv) {
  const { values, positionals } = parse(argv, {
    done: { type: 'boolean' },
    dismiss: { type: 'boolean' },
    park: { type: 'boolean' },
    reopen: { type: 'boolean' },
    json: { type: 'boolean', short: 'j' },
  });
  const [id, ...rest] = positionals;
  if (!id) die('usage: ch tasks answer <id> [<key>] <A|B|"reply"> [--done | --dismiss | --park ["reason"]] [--json]   (keys: ch tasks asks)\n       ch tasks answer <id> <key> --reopen [--json]   (put a dismissed or answered question back to open)');
  if (values.reopen) { reopenCmd(id, rest, values); return; }
  if ([values.done, values.dismiss, values.park].filter(Boolean).length > 1) die('answer: pass one of --done, --dismiss, --park');
  const doc = load();
  const task = ticketOrDie(doc, id);
  const flagged = !!(values.done || values.dismiss || values.park);
  const { key, reply } = keyAndReply(task, rest, flagged);
  let action = values.dismiss ? 'dismiss' : values.done ? 'done' : values.park ? 'park' : 'answer';
  let text = reply;
  if (action === 'answer' && /^park\b/i.test(text.trim())) { action = 'park'; text = text.trim().replace(/^park\b\s*[:,-]?\s*/i, ''); }
  let out;
  try {
    // PRO102: an answer on a ticket no live run owns would never be read, so it becomes a review note.
    out = answerAsk(doc, task.id, key, { action, reply: text, newId: project => nextId(doc, project), isLive: liveOwnerOf(doc, liveEpicsNow()), via: 'cli' });
  } catch (e) { die(`answer: ${e.message}`); }
  save(doc);
  const left = countAsks(doc);
  if (values.json) { jsonOut({ id: task.id, key, ...out, asksForTal: left }); return; }
  const ids = out.resolved.map(r => r.id).join(', ');
  ok(`${ids} ask ${out.state}${out.resolved.some(r => r.decision) ? ' (decision recorded)' : ''}; no longer waiting on Tal`);
  for (const pid of out.parked) print(`parked ${pid}: moved to backlog`);
  for (const uid of out.unpinned) print(`unpinned ${uid} from the plan`);
  for (const cid of out.closed) print(out.closedByChecks.includes(cid) ? `closed ${cid}: every check ticked` : `closed ${cid}: its last ask was answered; the notes run files the answer`);
  for (const t of out.ticked) print(`ticked ${t.id} check: ${t.text}`);
  for (const f of out.filed) print(`filed follow-up ${f.id} from ${f.handle} (the ticket was done)`);
  if (out.unrouted.length) printErr(`answer: ${out.unrouted.join(', ')} needs an area before it can be filed (Notes on the Checks page, or ch tasks notes send)`);
  if (left) print(asksNotice(left));
}

/** `ch tasks asks`: every decision on open work, CLI twin of the Plan page list. --refresh closes merged merge asks first. */
export async function cmdAsks(argv) {
  const { values } = parse(argv, {
    ticket: { type: 'string' },
    tag: { type: 'string' },
    refresh: { type: 'boolean' },
    json: { type: 'boolean', short: 'j' },
  });
  const doc = load();
  const closed = [];
  const cleared = [];
  if (values.refresh) {
    const cache = new Map();
    const state = (url) => {
      if (!cache.has(url)) cache.set(url, ghPrState(url));
      const s = cache.get(url);
      if (s.error) printErr(`asks: could not check ${url} (${s.error}); left open`);
      return s;
    };
    for (const section of doc.sections || []) {
      for (const task of section.tasks || []) {
        const done = closeMergedAsks(task, state);
        if (done.length) { task.updated = todayStr(); closed.push(...done.map(a => ({ id: task.id, key: a.key, mergePr: a.mergePr }))); }
        // PRO92: a check labelled "on branch X" loses the label once its PR has merged.
        const gone = clearMergedHeldPrs(task, state);
        if (gone.length) { task.updated = todayStr(); cleared.push(...gone.map(g => ({ id: task.id, ...g }))); }
      }
    }
  }
  if (closed.length || cleared.length) save(doc);
  let rows = openAsks(doc);
  if (values.tag !== undefined && tagError(values.tag)) die(`asks: ${tagError(values.tag)}`);
  if (values.ticket) rows = rows.filter(r => r.id === values.ticket);
  if (values.tag) rows = rows.filter(r => r.tag?.area === String(values.tag).trim().toLowerCase());
  const cards = groupAsks(rows);
  if (values.json) { jsonOut({ asks: rows, cards: cards.length, closed, cleared }); return; }
  closed.forEach(c => print(`closed ${c.id} ask ${c.key}: ${c.mergePr} merged`));
  cleared.forEach(c => print(`cleared branch label on ${c.id} (${c.pr} merged)`));
  if (!cards.length) { print('No asks for Tal.'); return; }
  print(`Decisions for you (${cards.length})`);
  for (const c of cards) {
    const by = c.by ? ` (by ${c.by})` : '';
    const tag = tagText(c.tag);
    print(`  ${c.members.map(m => `${m.id} ${m.key}`).join(' + ')}  ${tag ? `[${tag}] ` : ''}${c.text}${by}${c.mergePr ? ` [${c.mergePr}]` : ''}`);
    for (const o of c.options || []) print(`        ${o.key}: ${o.text}${c.recommend === o.key ? ' (recommended)' : ''}`);
    for (const [kind, p] of Object.entries(c.media || {})) print(`        ${kind}: ${kind === 'clips' ? p.map(x => `${x.label}=${x.audio}`).join(', ') : p}`);
  }
  print('Answer: ch tasks answer <id> [<key>] <A|B|"reply"> | --done | --dismiss | --park ["reason"]');
}
