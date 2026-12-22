/**
 * shared/tasks-files.js — where the tasks document lives on disk.
 *
 * Two layouts, same in-memory document ({ version, ticketTypes, meta, sections }):
 *
 *   single  <root>/tasks.json                    one file (the original layout; fixtures,
 *                                                demos and fresh clones still use it)
 *   split   <root>/tasks.d/index.json            the document with each section's `tasks`
 *                                                replaced by an ordered list of ticket ids
 *           <root>/tasks.d/tickets/<ID>.json     one file per ticket
 *
 * When tasks.d/index.json exists the split layout wins. Readers get the assembled
 * document either way, so the CLI, the dashboard server and backups don't care which
 * layout is on disk. `ch tasks split` migrates single -> split.
 *
 * Split writes touch only tickets whose text changed, write the index last, then remove
 * ticket files the index no longer lists. A reader that runs mid-save sees the previous
 * index and ignores unlisted files, so it always gets a consistent document.
 *
 * Node-only (fs); shared by cli/ (ESM) and serve.js (dynamic import).
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { liveSlice } from './tasks-slice.js';
import { summaryOf, holdsFull, underReviewIds, underOpenEpicIds } from './ticket-summary.js';

export const SINGLE_FILE = 'tasks.json';
export const SPLIT_DIR = 'tasks.d';
export const INDEX_FILE = 'index.json';
export const TICKETS_DIR = 'tickets';

const TICKET_ID = /^[A-Z][A-Z0-9]{0,5}\d+$/;

export function singlePath(root) { return path.join(root, SINGLE_FILE); }
export function splitDir(root) { return path.join(root, SPLIT_DIR); }
export function indexPath(root) { return path.join(root, SPLIT_DIR, INDEX_FILE); }
export function ticketsDir(root) { return path.join(root, SPLIT_DIR, TICKETS_DIR); }
export function ticketPath(root, id) { return path.join(ticketsDir(root), `${id}.json`); }

/** 'split' | 'single' | 'none' */
export function tasksLayout(root) {
  if (fs.existsSync(indexPath(root))) return 'split';
  if (fs.existsSync(singlePath(root))) return 'single';
  return 'none';
}

/** The text every writer produces: 2-space JSON plus a trailing newline. */
export function stringifyDoc(value) {
  return JSON.stringify(value, null, 2) + '\n';
}

/**
 * Split a document into its index and per-ticket objects. Throws when a ticket has no
 * valid id or an id repeats, since either would lose a ticket on disk.
 * @returns {{ index: object, tickets: Map<string, object> }}
 */
export function splitDoc(doc) {
  if (!doc || !Array.isArray(doc.sections)) throw new Error('tasks document has no sections array');
  const tickets = new Map();
  const index = { ...doc };
  index.sections = doc.sections.map((section) => {
    const ids = (section.tasks || []).map((task) => {
      const id = task && task.id;
      if (typeof id !== 'string' || !TICKET_ID.test(id)) {
        throw new Error(`cannot store ticket without a valid id in section "${section.id}": ${JSON.stringify(id)}`);
      }
      if (tickets.has(id)) throw new Error(`duplicate ticket id ${id}; fix it before saving`);
      tickets.set(id, task);
      return id;
    });
    return { ...section, tasks: ids };
  });
  return { index, tickets };
}

/**
 * Rebuild the document from an index and a ticket lookup. Key order follows the index,
 * so assembling a freshly split document reproduces it exactly.
 */
export function assembleDoc(index, getTicket) {
  const doc = { ...index };
  doc.sections = (index.sections || []).map((section) => ({
    ...section,
    tasks: (section.tasks || []).map((id) => {
      const task = getTicket(id);
      if (!task) throw new Error(`tasks.d/index.json lists ${id} but tasks.d/tickets/${id}.json is missing`);
      return task;
    }),
  }));
  return doc;
}

function readJsonFile(abs) {
  return parseJson(abs, fs.readFileSync(abs, 'utf8'));
}

function parseJson(abs, text) {
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error(`invalid JSON in ${abs}: ${e.message}`);
  }
}

// ---- read cache ---------------------------------------------------------------------------
// The dashboard polls the whole document every few seconds and every save re-reads it for the
// conflict check. Re-opening ~3,000 ticket files each time blocked the server's event loop for
// seconds, so a save request waited behind polls and never came back. Files are now re-read only
// when their (mtime, size) changed, and the assembled text is reused while nothing changed.
const fileCache = new Map(); // abs path -> { sig, value, text }
let textCache = null;        // { root, sig, text }

function fileSig(abs) {
  try {
    const st = fs.statSync(abs);
    return `${st.mtimeMs}:${st.size}`;
  } catch { return null; }
}

function readJsonCached(abs) {
  const sig = fileSig(abs);
  if (sig === null) { fileCache.delete(abs); return null; }
  const hit = fileCache.get(abs);
  if (hit && hit.sig === sig) return hit.value;
  const text = fs.readFileSync(abs, 'utf8');
  const value = parseJson(abs, text);
  fileCache.set(abs, { sig, value, text });
  return value;
}

/** A file's stored text, from the read cache while the file is unchanged; null when it is missing. */
function storedText(abs) {
  const hit = fileCache.get(abs);
  if (hit && hit.sig === fileSig(abs)) return hit.text;
  return readTextOrNull(abs);
}

/** Cheap change marker for the stored document: stats only, no file reads. null when nothing is stored. */
export function tasksSignature(root) {
  const layout = tasksLayout(root);
  if (layout === 'single') return `single|${fileSig(singlePath(root))}`;
  if (layout !== 'split') return null;
  const parts = [`split|${fileSig(indexPath(root))}`];
  let names = [];
  try { names = fs.readdirSync(ticketsDir(root)); } catch { /* no tickets yet */ }
  for (const name of names.sort()) {
    if (name.endsWith('.json')) parts.push(`${name}:${fileSig(path.join(ticketsDir(root), name))}`);
  }
  return parts.join('|');
}

const SPLIT_READ_TRIES = 5;

/**
 * Readers take no lock. A writer replaces the index before it removes a ticket's file, so a reader holding
 * the older index can find a listed file gone; the index read again no longer lists it.
 */
function readSplit(root) {
  for (let attempt = 1; ; attempt++) {
    const text = fs.readFileSync(indexPath(root), 'utf8');
    try {
      return assembleDoc(JSON.parse(text), (id) => readJsonCached(ticketPath(root, id)));
    } catch (e) {
      const moved = fs.readFileSync(indexPath(root), 'utf8') !== text;
      if (!moved || attempt >= SPLIT_READ_TRIES) {
        if (e instanceof SyntaxError) throw new Error(`invalid JSON in ${indexPath(root)}: ${e.message}`);
        throw e;
      }
    }
  }
}

/** Read the assembled document. Throws when neither layout exists. */
export function readTasksDoc(root) {
  const layout = tasksLayout(root);
  if (layout === 'split') return readSplit(root);
  if (layout === 'single') return readJsonFile(singlePath(root));
  throw new Error(`not found: ${singlePath(root)} (and no ${SPLIT_DIR}/${INDEX_FILE})`);
}

/**
 * Read the document as text, for HTTP and backups. A single file is returned verbatim;
 * a split layout is assembled and stringified.
 */
export function readTasksText(root) {
  return readTasksTextWithSignature(root).text;
}

/**
 * The text plus the signature it matches (for an ETag). The signature is taken before the read,
 * so a write that lands in between makes the next call rebuild rather than serve stale text under a new tag.
 */
export function readTasksTextWithSignature(root) {
  const layout = tasksLayout(root);
  if (layout === 'single') return { sig: tasksSignature(root), text: fs.readFileSync(singlePath(root), 'utf8') };
  const sig = tasksSignature(root);
  if (textCache && textCache.root === root && textCache.sig === sig) return textCache;
  const text = stringifyDoc(readTasksDoc(root));
  textCache = { root, sig, text };
  return textCache;
}

let liveCache = null;        // { root, sig, text }: the live slice (PRO168), apart from the full text

/** The live slice (archive as stubs, shared/tasks-slice.js) as compact text, with the signature it matches. */
export function readTasksLiveTextWithSignature(root, { now = Date.now() } = {}) {
  const sig = tasksSignature(root);
  if (liveCache && liveCache.root === root && liveCache.sig === sig) return liveCache;
  const text = JSON.stringify(liveSlice(readTasksDoc(root), { now }));
  liveCache = { root, sig, text };
  return liveCache;
}

/** A temp name of this process's own, so two writers can never fill the same one. */
const tmpName = (abs) => `${abs}.${process.pid}.tmp`;

function writeIfChanged(abs, text) {
  if (storedText(abs) === text) return false;
  const tmp = tmpName(abs);
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, abs);
  return true;
}

/**
 * Write the document in the split layout.
 * @returns {{ written: number, removed: number, tickets: number }}
 */
export function writeSplit(root, doc) {
  const { index, tickets } = splitDoc(doc);
  fs.mkdirSync(ticketsDir(root), { recursive: true });
  let written = 0;
  const changedIds = [];
  for (const [id, task] of tickets) {
    if (writeIfChanged(ticketPath(root, id), stringifyDoc(task))) { written++; changedIds.push(id); }
  }
  const indexChanged = writeIfChanged(indexPath(root), stringifyDoc(index));
  let removed = 0;
  const removedIds = [];
  for (const name of fs.readdirSync(ticketsDir(root))) {
    if (!name.endsWith('.json')) continue;
    if (!tickets.has(name.slice(0, -5))) {
      fs.rmSync(path.join(ticketsDir(root), name));
      removed++;
      removedIds.push(name.slice(0, -5));
    }
  }
  bumpTasksRev(root, { ids: changedIds, removed: removedIds, index: indexChanged });
  return { written, removed, tickets: tickets.size };
}

/**
 * Write the document in whatever layout is on disk (single when none exists yet).
 * `text` may be passed when the caller already has the exact single-file text.
 */
export function writeTasksDoc(root, doc, { text } = {}) {
  if (tasksLayout(root) === 'split') return writeSplit(root, doc);
  fs.mkdirSync(root, { recursive: true });
  writeIfChanged(singlePath(root), text ?? stringifyDoc(doc));
  return { written: 1, removed: 0, tickets: null };
}

// ---- per-ticket save (PRO166) -------------------------------------------------------------
// The dashboard saves only the tickets it changed (shared/tasks-ticket-save.js). These read fresh
// copies (never the read cache's objects, which the GET path shares) and write in writeSplit's order:
// changed ticket files first, then the index, then the files of removed tickets.

/**
 * The stored index plus a ticket lookup, as fresh objects the caller may change.
 * @returns {{ layout: 'split'|'single', index: object, getTicket: (id) => object|null }}
 */
export function readTicketStore(root) {
  const layout = tasksLayout(root);
  if (layout === 'split') {
    return {
      layout,
      index: readJsonFile(indexPath(root)),
      getTicket: (id) => {
        if (!TICKET_ID.test(id)) return null;
        try { return readJsonFile(ticketPath(root, id)); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
      },
    };
  }
  if (layout === 'single') {
    const { index, tickets } = splitDoc(readJsonFile(singlePath(root)));
    return { layout, index, getTicket: (id) => tickets.get(id) || null, tickets };
  }
  throw new Error(`not found: ${singlePath(root)} (and no ${SPLIT_DIR}/${INDEX_FILE})`);
}

/**
 * Write what applyTicketSave decided. Split: each written ticket's file, the index, then removed
 * tickets' files. Single file: the whole document, rebuilt from the store (the old whole-doc write).
 */
export function writeTicketStore(root, store, { index, writes, deletes }) {
  if (store.layout === 'single') {
    const doc = assembleDoc(index, (id) => writes.get(id) || store.tickets.get(id));
    writeIfChanged(singlePath(root), stringifyDoc(doc));
    return { written: writes.size, removed: deletes.length };
  }
  let written = 0;
  const changedIds = [];
  for (const [id, task] of writes) {
    if (writeIfChanged(ticketPath(root, id), stringifyDoc(task))) { written++; changedIds.push(id); }
  }
  const indexChanged = writeIfChanged(indexPath(root), stringifyDoc(index));
  let removed = 0;
  const removedIds = [];
  for (const id of deletes) {
    try { fs.rmSync(ticketPath(root, id)); removed++; removedIds.push(id); } catch { /* already gone */ }
  }
  bumpTasksRev(root, { ids: changedIds, removed: removedIds, index: indexChanged });
  return { written, removed };
}

// ---- change signal (PRO167) ---------------------------------------------------------------
// Every split write records what it changed in <root>/tasks.d/rev.json: a counter and a short log of
// which tickets each bump touched. The dashboard polls GET /api/tasks/changes?since=<rev> and gets only
// those tickets back, instead of re-fetching and re-statting the whole tracker. index.json's mtime is not
// a usable signal (it is rewritten only when a section list or a top-level field changes), so writers
// bump this instead; every writer goes through writeSplit / writeTicketStore, which call it.
//
//   rev.json: { rev: n, at: iso, log: [{ rev, ids: [...], removed: [...], index: bool, all?: true }] }
//
// `all: true` marks a bump too big to list (a restore, a first split); a client behind it reloads.

export const REV_FILE = 'rev.json';
export const REV_LOG_MAX = 300;      // bumps kept; a client further behind reloads everything
export const REV_IDS_MAX = 400;      // more changed tickets than this in one bump: record `all`

export function revPath(root) { return path.join(root, SPLIT_DIR, REV_FILE); }

function readRevFile(root) {
  try {
    const raw = JSON.parse(fs.readFileSync(revPath(root), 'utf8'));
    if (raw && Number.isInteger(raw.rev) && Array.isArray(raw.log)) return raw;
  } catch { /* missing or damaged: start again from 0 */ }
  return { rev: 0, at: null, log: [] };
}

/** The change counter and when it last moved. Split layout only; 0 when nothing was recorded yet. */
export function tasksRev(root) {
  const { rev, at } = readRevFile(root);
  return { rev, at };
}

/** Record a write. A no-op when nothing changed. Returns the new rev (or the current one). */
export function bumpTasksRev(root, { ids = [], removed = [], index = false } = {}) {
  if (!ids.length && !removed.length && !index) return tasksRev(root).rev;
  return withTasksLock(root, () => {
    const cur = readRevFile(root);
    const rev = cur.rev + 1;
    const entry = { rev };
    if (ids.length + removed.length > REV_IDS_MAX) entry.all = true;
    else { entry.ids = ids; entry.removed = removed; }
    entry.index = !!index;
    const next = { rev, at: new Date().toISOString(), log: [...cur.log, entry].slice(-REV_LOG_MAX) };
    const tmp = tmpName(revPath(root));
    fs.writeFileSync(tmp, JSON.stringify(next) + '\n', 'utf8');
    fs.renameSync(tmp, revPath(root));
    return rev;
  });
}

/**
 * What changed after revision `since`, as fresh tickets: in full when the ticket is hot (shared/ticket-summary.js
 * holdsFull) or its id is in `fullIds` (the tickets the page holds in full, PRO200; '*' for all), else as a summary.
 *   { rev, changed: [ticket], removed: [id], index? }   index (the document without ticket bodies) is
 *                                                       included only when a section list or top-level field changed
 *   { reset: true, rev }                                the client must reload: unknown/too-old `since`,
 *                                                       an unlistable bump, or a single-file layout
 */
export function tasksChangesSince(root, since, { fullIds = [], now = Date.now() } = {}) {
  if (tasksLayout(root) !== 'split') return { reset: true, rev: 0 };
  const cur = readRevFile(root);
  if (!Number.isInteger(since) || since < 0 || since > cur.rev) return { reset: true, rev: cur.rev };
  if (since === cur.rev) return { rev: cur.rev, changed: [], removed: [] };
  const entries = cur.log.filter((e) => e.rev > since);
  const oldest = cur.log.length ? cur.log[0].rev : cur.rev + 1;
  if (oldest > since + 1 || entries.some((e) => e.all)) return { reset: true, rev: cur.rev };
  const ids = new Set();
  let indexChanged = false;
  for (const e of entries) {
    for (const id of e.ids || []) ids.add(id);
    for (const id of e.removed || []) ids.add(id);
    if (e.index) indexChanged = true;
  }
  const changed = [];
  const removed = [];
  for (const id of ids) {
    if (!TICKET_ID.test(id)) continue;
    const t = readTicketFile(root, id);
    if (t) changed.push(t); else removed.push(id);
  }
  // PRO200: the index every time (holdsFull needs each ticket's section), parents read for the under-review rule.
  const index = readJsonFile(indexPath(root));
  const sectionOf = new Map();
  for (const s of index.sections || []) for (const id of s.tasks || []) if (!sectionOf.has(id)) sectionOf.set(id, s.id);
  const metas = new Map(changed.map(t => [t.id, { parentId: t.parentId || null, type: t.type }]));
  const metaOf = (id) => {
    if (!metas.has(id)) {
      const t = TICKET_ID.test(id) ? readJsonCached(ticketPath(root, id)) : null;
      metas.set(id, { parentId: t?.parentId || null, type: t?.type });
    }
    return metas.get(id);
  };
  const parentOf = id => metaOf(id).parentId;
  const allFull = fullIds === '*';
  const keepFull = new Set(allFull ? [] : fullIds);
  const changedIds = changed.map(t => t.id);
  const under = underReviewIds(changedIds, { sectionOf: id => sectionOf.get(id), parentOf });
  const epicOpen = underOpenEpicIds(changedIds, { sectionOf: id => sectionOf.get(id), parentOf, typeOf: id => metaOf(id).type });
  const sent = changed.map(t => (allFull || keepFull.has(t.id) || holdsFull(t, sectionOf.get(t.id), { now, underReview: under.has(t.id), epicOpen: epicOpen.has(t.id) }) ? t : summaryOf(t, sectionOf.get(t.id), { now })));
  const out = { rev: cur.rev, changed: sent, removed };
  if (indexChanged) out.index = index;
  return out;
}

/** One stored ticket, read fresh from its own file (split layout); null when it has none. */
export function readTicketFile(root, id) {
  try { return readJsonFile(ticketPath(root, id)); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}

/** The tasks document's ETag, as GET /tasks.json sends it (the gzip representation has its own). */
export function tasksEtag(root, { gzip = false } = {}) {
  const hash = crypto.createHash('sha1').update(String(tasksSignature(root))).digest('hex');
  return '"' + hash + (gzip ? '-gz' : '') + '"';
}

// ---- write lock (PRO38, PRO228) --------------------------------------------------------------
// Two `ch` processes that load, change and save at the same time used to overwrite each other
// (the later save wrote its older copy back). A writer takes <root>/.tasks.lock before it loads and
// drops it after it saves. The file holds "<pid> <token>".
//
// The lock belongs to its holder until the holder drops it or dies. It is never taken for being slow:
// on a busy machine one save can take longer than any limit, and a holder whose lock was taken goes on to
// write its older copy over everything saved since (new tickets deleted, edits undone).
// The CLI's save() calls assertTasksLock before it writes, so a lost lock is an error, never a silent overwrite.

export const LOCK_FILE = '.tasks.lock';
export const TAKEOVER_FILE = '.tasks.lock.takeover';
export const LOCK_WAIT_MS = 15_000;
// A crashed holder's pid can be in use again by an unrelated process. No writer lives this long.
export const LOCK_REUSED_PID_MS = 10 * 60_000;
const held = new Map(); // lock path -> the text we wrote in it

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function readTextOrNull(abs) {
  try { return fs.readFileSync(abs, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}

/** Create `abs` holding `text`, or return false when it exists. Linked in place, so it is never seen empty. */
function createExclusive(abs, text) {
  const tmp = `${abs}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, text, 'utf8');
  try {
    fs.linkSync(tmp, abs);
    return true;
  } catch (e) {
    if (e.code === 'EEXIST') return false;
    throw e;
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

/** True when the process that wrote this lock is gone. EPERM means it runs but we may not signal it (a sandbox). */
function holderIsGone(abs, text) {
  let age;
  try { age = Date.now() - fs.statSync(abs).mtimeMs; } catch { return false; /* released meanwhile */ }
  if (age > LOCK_REUSED_PID_MS) return true;
  const pid = parseInt(text, 10);
  if (!(pid > 0)) return false;
  try { process.kill(pid, 0); return false; } catch (e) { return e.code === 'ESRCH'; }
}

/** Remove a dead holder's lock. One waiter at a time, and only the lock that was judged dead, never a newer one. */
function clearDeadLock(root, lock, deadText) {
  const guard = path.join(root, TAKEOVER_FILE);
  const mine = `${process.pid} ${crypto.randomUUID()}`;
  if (!createExclusive(guard, mine)) {
    const other = readTextOrNull(guard);
    if (other !== null && holderIsGone(guard, other)) fs.rmSync(guard, { force: true });
    return;
  }
  try {
    if (readTextOrNull(lock) === deadText) fs.rmSync(lock, { force: true });
  } finally {
    if (readTextOrNull(guard) === mine) fs.rmSync(guard, { force: true });
  }
}

/** Take the lock (re-entrant within this process); waits up to waitMs for a running holder, then throws. */
export function acquireTasksLock(root, { waitMs = LOCK_WAIT_MS } = {}) {
  const lock = path.join(root, LOCK_FILE);
  if (held.has(lock)) return;
  fs.mkdirSync(root, { recursive: true });
  const mine = `${process.pid} ${crypto.randomUUID()}`;
  const deadline = Date.now() + waitMs;
  for (let delay = 2; ; delay = Math.min(delay * 2, 50)) {
    if (createExclusive(lock, mine)) { held.set(lock, mine); return; }
    const text = readTextOrNull(lock);
    if (text === null) continue; // released between the two calls
    if (holderIsGone(lock, text)) clearDeadLock(root, lock, text);
    if (Date.now() > deadline) throw new Error(`tasks are locked by another ch process (pid ${parseInt(text, 10) || 'unknown'}, ${lock}); nothing was saved, try again`);
    sleepSync(delay);
  }
}

/** Whether this process holds the lock right now, by what the file says. */
export function holdsTasksLock(root) {
  const lock = path.join(root, LOCK_FILE);
  return held.has(lock) && readTextOrNull(lock) === held.get(lock);
}

/** Throw unless this process still holds the lock it loaded under: its copy may be older than the stored one. */
export function assertTasksLock(root) {
  if (!holdsTasksLock(root)) throw new Error('this copy of the tasks was not loaded under the write lock (or the lock was lost); nothing was saved, run the command again');
}

function dropLock(lock) {
  const mine = held.get(lock);
  held.delete(lock);
  if (mine !== undefined && readTextOrNull(lock) === mine) fs.rmSync(lock, { force: true });
}

/** Drop the lock if this process holds it; another process's lock is left alone. */
export function releaseTasksLock(root) {
  dropLock(path.join(root, LOCK_FILE));
}

/** Run fn with the lock held (for read-check-write sequences such as the dashboard server's save). */
export function withTasksLock(root, fn) {
  const had = held.has(path.join(root, LOCK_FILE));
  acquireTasksLock(root);
  try { return fn(); } finally { if (!had) releaseTasksLock(root); }
}

process.on('exit', () => { for (const lock of [...held.keys()]) dropLock(lock); });

/** Problems with the files on disk that don't stop reading (shown by `ch tasks lint`). */
export function layoutWarnings(root) {
  const warnings = [];
  if (tasksLayout(root) === 'split' && fs.existsSync(singlePath(root))) {
    warnings.push(`${SINGLE_FILE} exists next to ${SPLIT_DIR}/ and is ignored; move it out of ${root}`);
  }
  return warnings;
}

function sectionSummary(doc) {
  return doc.sections.map((s) => ({ id: s.id, ids: (s.tasks || []).map((t) => t.id) }));
}

/**
 * Move a single-file document into the split layout. Writes tasks.d/, reads it back and
 * checks per-section counts, ids and the full text match the original; on any mismatch
 * tasks.d/ is removed and tasks.json is left untouched. On success tasks.json is moved
 * to `moveSingleTo` (a backup path) so there is only one source of truth.
 * @returns {{ tickets: number, sections: Array<{ id: string, count: number }>, movedTo: string }}
 */
export function migrateToSplit(root, { moveSingleTo }) {
  const layout = tasksLayout(root);
  if (layout === 'split') throw new Error(`already split: ${splitDir(root)}`);
  if (layout === 'none') throw new Error(`not found: ${singlePath(root)}`);
  if (!moveSingleTo) throw new Error('migrateToSplit needs moveSingleTo (where the original tasks.json goes)');

  const original = fs.readFileSync(singlePath(root), 'utf8');
  const doc = JSON.parse(original);
  try {
    writeSplit(root, doc);
    const back = readSplit(root);
    const want = sectionSummary(doc);
    const got = sectionSummary(back);
    if (JSON.stringify(want) !== JSON.stringify(got)) {
      throw new Error('sections or ticket ids differ after the split');
    }
    if (stringifyDoc(back) !== stringifyDoc(doc)) {
      throw new Error('ticket contents differ after the split');
    }
    // Another writer (a hook, the dashboard) may have saved while we split; don't lose it.
    if (fs.readFileSync(singlePath(root), 'utf8') !== original) {
      throw new Error(`${SINGLE_FILE} changed during the split; run it again`);
    }
  } catch (e) {
    fs.rmSync(splitDir(root), { recursive: true, force: true });
    throw new Error(`split aborted, ${SINGLE_FILE} left as it was: ${e.message}`);
  }

  fs.mkdirSync(path.dirname(moveSingleTo), { recursive: true });
  fs.renameSync(singlePath(root), moveSingleTo);
  return {
    tickets: doc.sections.reduce((n, s) => n + (s.tasks || []).length, 0),
    sections: doc.sections.map((s) => ({ id: s.id, count: (s.tasks || []).length })),
    movedTo: moveSingleTo,
  };
}
