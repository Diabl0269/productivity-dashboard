/**
 * `queues` of home.config.json (pure): lists of items kept in a markdown file that the Overview shows,
 * reorders, edits and drops (shared/md-queue.js has the file format). Problems come back as plain-words
 * lines in `errors`; a bad queue is skipped, a bad optional key falls back to its default.
 *
 * Each queue: { id, title, file, show, dropAs, hiddenStatuses, check, parts, info }
 *   file   .md path relative to the config file; it is only ever reached through the queue id
 *   show   how many items the panel lists (1-50, default 4)
 *   dropAs "skipped" marks a dropped item `- status: skipped`; leave it out to delete the item
 *   hiddenStatuses  status values whose items are not listed (default skipped and made)
 *   check  { command: [argv...], cwd? } run without a shell after every write and on every read;
 *          exit 1 means its output lines are problems to show
 *   parts  one card showing several files: [{ id, label, heading?, file, show?, dropAs?, hiddenStatuses?, check? }]. The card lists
 *          each part's items under a small subheading (`heading`, default `label`; shown only with 2+ parts); a part leaves out what the queue itself sets
 *          (show, dropAs, hiddenStatuses) and uses those. With "parts", the queue has no "file" of its own.
 *          Without "parts" (null) the queue is the single-file form above; partsOf() gives both the same shape.
 *   info   optional text for an info button in the card's head (lines are separated by \n)
 */

import { isPlainObject, shown, str, strList, id as checkId, unknownKeys, objList, problem } from './home-config-check.js';
import { DEFAULT_HIDDEN } from './md-queue.js';

const QUEUE_KEYS = ['id', 'title', 'file', 'show', 'dropAs', 'hiddenStatuses', 'check', 'parts', 'info'];
const PART_KEYS = ['id', 'label', 'heading', 'file', 'show', 'dropAs', 'hiddenStatuses', 'check'];
const CHECK_KEYS = ['command', 'cwd'];
export const DEFAULT_SHOW = 4;
export const MAX_SHOW = 50;

function normCheck(raw, where, errors) {
  const v = raw.check;
  if (v === undefined || v === null) return null;
  if (!isPlainObject(v)) { problem(errors, where, 'check', 'should be an object with "command"', v); return null; }
  unknownKeys(v, CHECK_KEYS, `${where} > check`, errors);
  const cmd = v.command;
  if (!Array.isArray(cmd) || !cmd.length || !cmd.every(x => typeof x === 'string' && x && !x.includes('\0'))) {
    errors.push(`${where}: check "command" should be a list of text, the program first (like ["node", "check.js"]), got ${shown(cmd)}; the check is ignored.`);
    return null;
  }
  let cwd = null;
  if (v.cwd !== undefined && v.cwd !== null) {
    if (typeof v.cwd === 'string' && v.cwd && !v.cwd.includes('\0')) cwd = v.cwd;
    else problem(errors, `${where} > check`, 'cwd', 'should be a folder path relative to this file', v.cwd);
  }
  return { command: cmd.slice(), cwd };
}

const goodFile = f => typeof f === 'string' && f.trim() && !f.includes('\0') && !/^([/\\]|[A-Za-z]:)/.test(f) && /\.md$/i.test(f);

function normShow(q, where, errors, fallback) {
  if (q.show === undefined || q.show === null) return fallback;
  if (Number.isInteger(q.show) && q.show >= 1 && q.show <= MAX_SHOW) return q.show;
  problem(errors, where, 'show', `should be a whole number from 1 to ${MAX_SHOW}; ${fallback} is used`, q.show);
  return fallback;
}

function normDropAs(q, where, errors, fallback) {
  if (q.dropAs === undefined || q.dropAs === null) return fallback;
  if (q.dropAs === 'skipped') return 'skipped';
  problem(errors, where, 'dropAs', 'can only be "skipped" (or left out to delete the item); the item is deleted', q.dropAs);
  return null;
}

function normHidden(q, where, errors, fallback) {
  return q.hiddenStatuses === undefined || q.hiddenStatuses === null ? fallback.slice() : strList(q, 'hiddenStatuses', where, errors);
}

/** The parts of one queue (see "parts" above); a bad part is skipped, none left means the queue is skipped. */
function normParts(q, where, base, errors) {
  const seen = new Set();
  const out = objList(q, 'parts', where, errors).map((raw, i) => {
    const at = `${where} > parts[${i}]`;
    if (!isPlainObject(raw)) { errors.push(`${at}: should be an object with "id", "label" and "file", got ${shown(raw)}; skipped.`); return null; }
    const pid = checkId(raw, at, errors);
    if (pid === null) return null;
    const pw = `${where} > part "${pid}"`;
    if (seen.has(pid)) { errors.push(`${pw}: the id is used twice; the second one is skipped.`); return null; }
    unknownKeys(raw, PART_KEYS, pw, errors);
    if (!goodFile(raw.file)) {
      errors.push(`${pw}: "file" should be a .md path relative to this file (like "docs/next-videos.md"), got ${shown(raw.file)}; skipped.`);
      return null;
    }
    seen.add(pid);
    const label = str(raw, 'label', pw, errors, pid) || pid;
    return {
      id: pid, label, heading: str(raw, 'heading', pw, errors, label) || label, file: raw.file, show: normShow(raw, pw, errors, base.show),
      dropAs: normDropAs(raw, pw, errors, base.dropAs), hiddenStatuses: normHidden(raw, pw, errors, base.hiddenStatuses), check: normCheck(raw, pw, errors),
    };
  }).filter(Boolean);
  return out;
}

/**
 * Every queue as a list of parts of one shape: { id, label, file, show, dropAs, hiddenStatuses, check }. A single-file
 * queue (no "parts") is one part with the queue's own id and no label.
 */
export function partsOf(queue) {
  if (Array.isArray(queue.parts) && queue.parts.length) return queue.parts;
  return [{ id: queue.id, label: null, heading: null, file: queue.file, show: queue.show, dropAs: queue.dropAs, hiddenStatuses: queue.hiddenStatuses, check: queue.check }];
}

/** @returns {object[]} the valid queues (a duplicate id or a bad file skips that queue) */
export function normQueues(raw, errors) {
  const seen = new Set();
  return objList(raw, 'queues', '', errors).map((q, i) => {
    const at = `queues[${i}]`;
    if (!isPlainObject(q)) { errors.push(`${at}: should be an object with "id", "title" and "file", got ${shown(q)}; skipped.`); return null; }
    const qid = checkId(q, at, errors);
    if (qid === null) return null;
    const where = `queue "${qid}"`;
    if (seen.has(qid)) { errors.push(`${where}: the id is used twice; the second one is skipped.`); return null; }
    unknownKeys(q, QUEUE_KEYS, where, errors);
    const hasParts = q.parts !== undefined && q.parts !== null;
    if (!hasParts && !goodFile(q.file)) {
      errors.push(`${where}: "file" should be a .md path relative to this file (like "docs/next-videos.md"), got ${shown(q.file)}; skipped.`);
      return null;
    }
    if (hasParts && q.file !== undefined && q.file !== null) errors.push(`${where}: has "parts", so its own "file" is ignored.`);
    const base = { show: normShow(q, where, errors, DEFAULT_SHOW), dropAs: normDropAs(q, where, errors, null), hiddenStatuses: normHidden(q, where, errors, DEFAULT_HIDDEN) };
    let parts = null;
    if (hasParts) {
      parts = normParts(q, where, base, errors);
      if (!parts.length) { errors.push(`${where}: "parts" has no usable part; skipped.`); return null; }
    }
    seen.add(qid);
    const info = str(q, 'info', where, errors, '').trim() || null;
    return {
      id: qid, title: str(q, 'title', where, errors, qid) || qid, file: hasParts ? null : q.file, ...base,
      check: hasParts ? null : normCheck(q, where, errors), parts, info,
    };
  }).filter(Boolean);
}
