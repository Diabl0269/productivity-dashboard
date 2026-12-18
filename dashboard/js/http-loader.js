// http-loader.js - HTTP fetch fallback for loading tasks and memory when FileSystem API is unavailable

import { loadTasksJson } from './tasks-json.js';
import { parseMemoryMarkdown } from './memory-parser.js';

// Base path from dashboard/ to project root
const BASE = '..';

let httpWatchInterval = null;
let lastTaskContent = null;
let lastTaskEtag = null; // validator of the last full body, so an unchanged poll is a 304 with no body

let lastTaskRev = null;  // the server's change counter our copy matches (PRO167); null: not known, poll the whole doc
let changesUnsupported = false; // an older server answered 404: stay on the whole-document poll

/** The change counter our copy matches (PRO167: a clean per-ticket save moves it to the server's new counter). */
export function getLastTaskRev() {
  return lastTaskRev;
}

export function setLastTaskRev(rev) {
  lastTaskRev = Number.isInteger(rev) ? rev : null;
}

function revOf(res) {
  const raw = res.headers?.get?.('x-tasks-rev');
  return raw !== null && raw !== undefined && /^\d+$/.test(raw) ? Number(raw) : null;
}

// PRO197: the save base is kept per ticket (tasks-ticket-io.js) and moves on with every save, fill and feed
// without rebuilding the document text. `lastTaskContent` is the text of the last whole load; the base's
// owner hands out its current text on demand (only a backup restore still needs it whole).
let baseTextSource = null;
let baseSeq = 0; // bumped whenever the base moves: a poll that started before it drops its answer

/** tasks-ticket-io.js registers `fn(loadedText)`: the base's current text, or null while it is the loaded text. */
export function setBaseTextSource(fn) {
  baseTextSource = fn;
}

/** The base moved (a save, a fill, a feed): polls in flight are stale. */
export function noteBaseChanged() {
  baseSeq++;
}

/** The text of the last whole load (or the last setLastTaskContent), not the moved-on base. */
export function getLoadedTaskContent() {
  return lastTaskContent;
}

/** The document the dashboard's copy matches now. */
export function getLastTaskContent() {
  return (baseTextSource && lastTaskContent !== null && baseTextSource(lastTaskContent)) || lastTaskContent;
}

export function setLastTaskContent(content) {
  lastTaskContent = content;
  baseSeq++;
}

/** The ETag of the last full body (PRO166: a clean per-ticket save moves it to the store's new tag). */
export function getLastTaskEtag() {
  return lastTaskEtag;
}

export function setLastTaskEtag(etag) {
  lastTaskEtag = etag;
}

/**
 * PRO168: the server's tag for the same change in the representation we hold: serverTag's hash with
 * currentEtag's suffix ('-live', '-gz', '-live-gz' or none).
 */
export function retag(currentEtag, serverTag) {
  const hash = /^"?([0-9a-f]+)/.exec(String(serverTag || ''));
  if (!hash) return serverTag;
  const suffix = /^"?[0-9a-f]+((?:-live)?(?:-gz)?)"?$/.exec(String(currentEtag || ''));
  return '"' + hash[1] + (suffix ? suffix[1] : '') + '"';
}

/**
 * Load tasks.json via HTTP fetch (the live slice: archive tickets are stubs, PRO168)
 */
export async function loadTasksViaHttp() {
  try {
    const res = await fetch(`${BASE}/tasks.json?scope=live`, { cache: 'no-store' });
    if (!res.ok) return null;
    const content = await res.text();
    setLastTaskContent(content);
    lastTaskEtag = res.headers?.get?.('etag') || null;
    lastTaskRev = revOf(res);
    return { content, parsed: loadTasksJson(content) };
  } catch (e) {
    console.log('HTTP task load failed:', e.message);
    return null;
  }
}

/**
 * Start polling tasks.json for changes via HTTP.
 * `onUpdate(parsed)` gets a whole reloaded document; `fullIds()` lists the tickets held in full (PRO200: the
 * feed sends those in full, the others as summaries unless hot); `onChanges(feed)` gets a change-feed answer
 * ({ changed, removed, index? }) to apply ticket by ticket (PRO197: ticket-store.js applyFeed). Without
 * onChanges only whole reloads run. Ignores in-flight responses that race with a local save (the base
 * moved meanwhile), and never applies while shouldSkip() is true.
 */
export function startHttpTaskWatching(onUpdate, { shouldSkip, intervalMs = 5000, onChanges, fullIds } = {}) {
  if (httpWatchInterval) clearInterval(httpWatchInterval);
  let polling = false; // a slow poll (a big tasks file) must not stack another behind it
  httpWatchInterval = setInterval(async () => {
    if (polling) return;
    polling = true;
    try {
      if (shouldSkip && shouldSkip()) return;
      const baseline = lastTaskContent;
      const seq = baseSeq;
      // PRO167: ask what changed since our revision; only a few tickets come back (or nothing).
      if (onChanges && lastTaskRev !== null && !changesUnsupported && baseline) {
        const outcome = await pollChanges(onChanges, shouldSkip, fullIds);
        if (outcome === 'handled') return;
        // 'reload': fall through to the whole-document fetch below.
      }
      const etag = lastTaskEtag;
      const res = await fetch(`${BASE}/tasks.json?scope=live`, { cache: 'no-store', headers: etag ? { 'If-None-Match': etag } : {} });
      if (res.status === 304) return; // nothing changed: no body to read
      if (!res.ok) return;
      // Always read the body: a skipped poll that leaves it unread keeps its connection busy, and a few
      // of those fill the browser's connection pool so the save after an edit never gets through.
      const content = await res.text();
      if (shouldSkip && shouldSkip()) return;
      // A save (or another poll) moved the base while we were fetching: drop the stale response.
      if (baseSeq !== seq && content !== lastTaskContent) return;
      if (content === getLastTaskContent()) return;
      setLastTaskContent(content);
      lastTaskEtag = res.headers?.get?.('etag') || null;
      lastTaskRev = revOf(res);
      onUpdate(loadTasksJson(content));
    } catch (e) { /* silent */ } finally { polling = false; }
  }, intervalMs);
}

/**
 * One change poll. 'handled': nothing to do or the changes were applied. 'reload': the server cannot answer
 * from our revision (too old, single-file layout, an older server), so the caller fetches the whole document.
 */
/** The most ids one poll names in `full=` (the server caps the list the same way). */
export const MAX_FULL_IDS = 500;

/**
 * The change-feed address: `full=` names the tickets held in full, so their changes come back in full (PRO200).
 * More than MAX_FULL_IDS (every ticket was filled, for a backup or a rename) asks for everything in full: `full=*`.
 */
export function changesUrl(since, ids = []) {
  const list = (ids || []).filter(id => /^[A-Z][A-Z0-9]{0,5}\d+$/.test(id));
  const full = list.length > MAX_FULL_IDS ? '*' : list.join(',');
  return `/api/tasks/changes?since=${since}${full ? `&full=${full}` : ''}`;
}

async function pollChanges(onChanges, shouldSkip, fullIds) {
  const seq = baseSeq;
  const res = await fetch(changesUrl(lastTaskRev, fullIds ? fullIds() : []), { cache: 'no-store' });
  if (res.status === 404 || res.status === 405) { changesUnsupported = true; return 'reload'; }
  if (!res.ok) return 'handled'; // a hiccup: try again next tick
  const out = await res.json();
  if (out.reset) { lastTaskRev = null; return 'reload'; }
  if (shouldSkip && shouldSkip()) return 'handled';
  if (baseSeq !== seq) return 'handled'; // a save landed while we asked: ask again next tick
  const changed = out.changed || [];
  const removed = out.removed || [];
  lastTaskRev = out.rev;
  if (!changed.length && !removed.length && !out.index) return 'handled';
  if (out.etag) lastTaskEtag = retag(lastTaskEtag, out.etag);
  // PRO197: ticket by ticket into the store and the save base; the document text is never rebuilt.
  onChanges({ changed, removed, index: out.index });
  return 'handled';
}

/** Stop the tasks.json poll started by startHttpTaskWatching. */
export function stopHttpTaskWatching() {
  if (httpWatchInterval) clearInterval(httpWatchInterval);
  httpWatchInterval = null;
}

/**
 * Load memory directory via dynamic /api/memory-manifest endpoint
 */
export async function loadMemoryViaHttp() {
  try {
    // Try dynamic API first (custom serve.js), fall back to static manifest
    let manifest;
    const apiRes = await fetch(`/api/memory-manifest`);
    if (apiRes.ok) {
      manifest = await apiRes.json();
    } else {
      const staticRes = await fetch(`${BASE}/memory/manifest.json`);
      if (!staticRes.ok) return null;
      manifest = await staticRes.json();
    }

    const data = { claudeMd: null, memoryFiles: [], memoryDirs: {} };

    // Load CLAUDE.md
    if (manifest.claudeMd) {
      try {
        const res = await fetch(`${BASE}/${manifest.claudeMd}`);
        if (res.ok) {
          data.claudeMd = { content: await res.text(), fileHandle: null };
        }
      } catch (e) { /* skip */ }
    }

    // Load root memory files (e.g. memory/glossary.md)
    if (manifest.files) {
      const filePromises = manifest.files.map(async (filePath) => {
        try {
          const res = await fetch(`${BASE}/${filePath}`);
          if (!res.ok) return null;
          const name = filePath.split('/').pop();
          return { name, content: await res.text(), fileHandle: null };
        } catch (e) { return null; }
      });
      data.memoryFiles = (await Promise.all(filePromises)).filter(Boolean);
    }

    // Load subdirectory files (people/, projects/, context/)
    if (manifest.dirs) {
      for (const [dirName, paths] of Object.entries(manifest.dirs)) {
        const dirPromises = paths.map(async (filePath) => {
          try {
            const res = await fetch(`${BASE}/${filePath}`);
            if (!res.ok) return null;
            const name = filePath.split('/').pop();
            const content = await res.text();
            return { name, content, fileHandle: null, dirHandle: null, parsed: parseMemoryMarkdown(content) };
          } catch (e) { return null; }
        });
        data.memoryDirs[dirName] = (await Promise.all(dirPromises)).filter(Boolean);
      }
    }

    return data;
  } catch (e) {
    console.log('HTTP memory load failed:', e.message);
    return null;
  }
}

/**
 * Save a file via HTTP POST
 */
// A save that never answers (a stuck server) must fail so the caller can warn and retry; before this
// the request hung forever, `isSaving` stayed true, and every later edit waited behind it unsaved.
export const SAVE_TIMEOUT_MS = 30000;

export async function httpSave(filePath, content, { baseContent, timeoutMs = SAVE_TIMEOUT_MS } = {}) {
  const body = { path: filePath, content };
  if (baseContent !== undefined) body.baseContent = baseContent;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  let res;
  try {
    res = await fetch('/api/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctl.signal
    });
  } catch (e) {
    if (ctl.signal.aborted) throw new Error(`the server did not answer within ${Math.round(timeoutMs / 1000)}s`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 409) {
    const data = await res.json();
    const err = new Error(data.error || 'conflict');
    err.code = 'conflict';
    err.current = data.current;
    throw err;
  }
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error || 'Save failed');
  }
}

/**
 * PRO166: save only the changed tickets (POST /api/tickets, payload in shared/tasks-ticket-save.js).
 * Throws with `code: 'unsupported'` when the server predates the route (it answers 404/405 until it is
 * restarted), `code: 'conflict'` (with `conflicts`) when something changed elsewhere that only the
 * whole-tracker save can merge, and a plain error otherwise.
 */
export async function httpSaveTickets(payload, { timeoutMs = SAVE_TIMEOUT_MS } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  let res;
  const body = JSON.stringify(payload);
  try {
    res = await fetch('/api/tickets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      // AGE430: a small save started while the page is being left still goes out (browsers cap keepalive bodies at 64 KB).
      keepalive: body.length < 60000,
      signal: ctl.signal
    });
  } catch (e) {
    if (ctl.signal.aborted) throw new Error(`the server did not answer within ${Math.round(timeoutMs / 1000)}s`);
    throw e;
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 404 || res.status === 405) {
    const err = new Error('this server has no per-ticket save yet');
    err.code = 'unsupported';
    throw err;
  }
  const data = await res.json().catch(() => ({ error: res.statusText }));
  if (res.status === 409) {
    const err = new Error('conflict');
    err.code = 'conflict';
    err.conflicts = data.conflicts || [];
    throw err;
  }
  if (!res.ok) throw new Error(data.error || 'Save failed');
  return data;
}
