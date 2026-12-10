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
  const text = fs.readFileSync(abs, 'utf8');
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
const fileCache = new Map(); // abs path -> { sig, value }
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
  const value = readJsonFile(abs);
  fileCache.set(abs, { sig, value });
  return value;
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

function readSplit(root) {
  const index = readJsonFile(indexPath(root));
  return assembleDoc(index, (id) => readJsonCached(ticketPath(root, id)));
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

function writeIfChanged(abs, text) {
  try {
    if (fs.readFileSync(abs, 'utf8') === text) return false;
  } catch { /* missing: write it */ }
  const tmp = `${abs}.tmp`;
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
  for (const [id, task] of tickets) {
    if (writeIfChanged(ticketPath(root, id), stringifyDoc(task))) written++;
  }
  writeIfChanged(indexPath(root), stringifyDoc(index));
  let removed = 0;
  for (const name of fs.readdirSync(ticketsDir(root))) {
    if (!name.endsWith('.json')) continue;
    if (!tickets.has(name.slice(0, -5))) {
      fs.rmSync(path.join(ticketsDir(root), name));
      removed++;
    }
  }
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
  for (const [id, task] of writes) {
    if (writeIfChanged(ticketPath(root, id), stringifyDoc(task))) written++;
  }
  writeIfChanged(indexPath(root), stringifyDoc(index));
  let removed = 0;
  for (const id of deletes) {
    try { fs.rmSync(ticketPath(root, id)); removed++; } catch { /* already gone */ }
  }
  return { written, removed };
}

/** The tasks document's ETag, as GET /tasks.json sends it (the gzip representation has its own). */
export function tasksEtag(root, { gzip = false } = {}) {
  const hash = crypto.createHash('sha1').update(String(tasksSignature(root))).digest('hex');
  return '"' + hash + (gzip ? '-gz' : '') + '"';
}

// ---- write lock (PRO38) ----------------------------------------------------------------
// Two `ch` processes that load, change and save at the same time used to overwrite each other
// (the later save wrote its older copy back). A writer takes <root>/.tasks.lock (created with
// O_EXCL, so only one process can) before it loads and drops it after it saves. A lock older
// than LOCK_STALE_MS belongs to a dead process and is taken over.

export const LOCK_FILE = '.tasks.lock';
export const LOCK_STALE_MS = 10_000;
export const LOCK_WAIT_MS = 15_000;
const held = new Set();

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** Take the lock (re-entrant within this process); waits up to LOCK_WAIT_MS, then throws. */
export function acquireTasksLock(root, { staleMs = LOCK_STALE_MS, waitMs = LOCK_WAIT_MS } = {}) {
  const lock = path.join(root, LOCK_FILE);
  if (held.has(lock)) return;
  fs.mkdirSync(root, { recursive: true });
  const deadline = Date.now() + waitMs;
  for (let delay = 2; ; delay = Math.min(delay * 2, 50)) {
    try {
      const fd = fs.openSync(lock, 'wx');
      fs.writeSync(fd, String(process.pid));
      fs.closeSync(fd);
      held.add(lock);
      return;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
    try {
      if (Date.now() - fs.statSync(lock).mtimeMs > staleMs) { fs.rmSync(lock, { force: true }); continue; }
    } catch { continue; /* released between the two calls */ }
    if (Date.now() > deadline) throw new Error(`tasks are locked by another ch process (${lock}); try again`);
    sleepSync(delay);
  }
}

/** Drop the lock if this process holds it. */
export function releaseTasksLock(root) {
  const lock = path.join(root, LOCK_FILE);
  if (!held.delete(lock)) return;
  fs.rmSync(lock, { force: true });
}

/** Run fn with the lock held (for read-check-write sequences such as the dashboard server's save). */
export function withTasksLock(root, fn) {
  const had = held.has(path.join(root, LOCK_FILE));
  acquireTasksLock(root);
  try { return fn(); } finally { if (!had) releaseTasksLock(root); }
}

process.on('exit', () => { for (const lock of held) fs.rmSync(lock, { force: true }); });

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
