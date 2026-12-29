// serve.js - Lightweight dev server with static files + dynamic memory manifest
// Usage: node serve.js [port]

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { loadToken, tokenPath, refusal, withToken, savablePath } = require('./server/local-auth.js');

const PORT = process.env.PORT || process.argv[2] || 3000;
const ROOT = __dirname;

// Personal data (tasks.json or tasks.d/, config.json) normally lives alongside the app,
// but CH_HOME lets it live anywhere on disk instead — same env var the ch
// CLI already honors (cli/lib/io.js). Only tasks.json/config.json are
// touched by the backup job, so only they follow CH_HOME; everything else
// (nicknames.json, CLAUDE.md, TASKS.md, memory/) always lives in the repo root.
const DATA_ROOT = process.env.CH_HOME ? path.resolve(process.env.CH_HOME) : ROOT;
const BACKUP_DATA_PATHS = ['tasks.json', 'config.json'];
const PROJECT_DATA_PATHS = ['nicknames.json', 'CLAUDE.md', 'TASKS.md', 'memory/'];
function rootFor(relPath) {
  if (BACKUP_DATA_PATHS.some(p => relPath === p || relPath.startsWith(p))) return DATA_ROOT;
  if (PROJECT_DATA_PATHS.some(p => relPath === p || relPath.startsWith(p))) return ROOT;
  return ROOT;
}

/** Resolve memory/projects paths, falling back to memory.example/projects for demos. */
function resolveMemoryRel(relPath) {
  const norm = relPath.replace(/\\/g, '/');
  const primary = path.join(ROOT, norm);
  if (fs.existsSync(primary)) return { abs: primary, rel: norm };
  if (norm.startsWith('memory/')) {
    const altRel = norm.replace(/^memory\//, 'memory.example/');
    const altAbs = path.join(ROOT, altRel);
    if (fs.existsSync(altAbs)) return { abs: altAbs, rel: norm };
  }
  return { abs: primary, rel: norm };
}

function memoryExists(relPath) {
  return fs.existsSync(resolveMemoryRel(relPath).abs);
}

function memoryProjectDir(memSlug) {
  const relBase = `memory/projects/${memSlug}`;
  const primary = path.join(ROOT, 'memory', 'projects', memSlug);
  if (fs.existsSync(primary) && fs.statSync(primary).isDirectory()) {
    return { abs: primary, relBase, source: 'memory' };
  }
  const example = path.join(ROOT, 'memory.example', 'projects', memSlug);
  if (fs.existsSync(example) && fs.statSync(example).isDirectory()) {
    return { abs: example, relBase, source: 'memory-example' };
  }
  return null;
}

/** @type {Promise<typeof import('./shared/project-docs.js')> | null} */
let projectDocsLibPromise = null;
function loadProjectDocsLib() {
  if (!projectDocsLibPromise) {
    projectDocsLibPromise = import('./shared/project-docs.js');
  }
  return projectDocsLibPromise;
}

/** @type {Promise<typeof import('./shared/tasks-files.js')> | null} */
let tasksFilesLibPromise = null;
function loadTasksFilesLib() {
  if (!tasksFilesLibPromise) tasksFilesLibPromise = import('./shared/tasks-files.js');
  return tasksFilesLibPromise;
}

// PRO73: PR states for merge asks, asked of `gh` without blocking the server; 5-minute cache.
const PR_STATE_TTL_MS = 5 * 60 * 1000;
const prStateCache = new Map();
function prStateCached(prUrl) {
  const hit = prStateCache.get(prUrl);
  if (hit && Date.now() - hit.at < PR_STATE_TTL_MS) return hit.promise;
  const promise = new Promise((resolve) => {
    require('child_process').execFile('gh', ['pr', 'view', prUrl, '--json', 'state,headRefName'], { timeout: 15000 }, (err, stdout) => {
      if (err) { resolve({ state: null, error: err.code === 'ENOENT' ? 'gh not installed' : 'gh failed' }); return; }
      try { const j = JSON.parse(stdout); resolve({ state: String(j.state || '').toUpperCase() || null, branch: String(j.headRefName || '') }); } catch { resolve({ state: null, error: 'gh returned unreadable output' }); }
    });
  });
  prStateCache.set(prUrl, { at: Date.now(), promise });
  return promise;
}

// PRO165: the gzipped compact tasks document, one entry per representation (full, live slice) so one
// representation's bytes are never served under the other's tag. The promise is cached so concurrent
// requests share one compression, which runs off the event loop.
const gzTasksCache = new Map(); // scope ('full' | 'live') -> { hash, promise }
function gzippedTasks(hash, text, scope = 'full') {
  const hit = gzTasksCache.get(scope);
  if (hit && hit.hash === hash) return hit.promise;
  const zlib = require('zlib');
  const promise = new Promise((resolve, reject) => {
    let compact;
    try { compact = JSON.stringify(JSON.parse(text)); } catch (e) { reject(e); return; }
    zlib.gzip(compact, { level: 6 }, (err, buf) => (err ? reject(err) : resolve(buf)));
  });
  gzTasksCache.set(scope, { hash, promise });
  promise.catch(() => { const cur = gzTasksCache.get(scope); if (cur && cur.promise === promise) gzTasksCache.delete(scope); });
  return promise;
}

/** Same document, ignoring formatting: what a save conflict check should compare. */
function sameTasksDoc(a, b) {
  if (a === b) return true; // the usual case; skips parsing two 10 MB documents
  try {
    return JSON.stringify(JSON.parse(a)) === JSON.stringify(JSON.parse(b));
  } catch {
    return false;
  }
}

function resolveFsDocRef(ref, allowedRoots) {
  if (!ref || !ref.startsWith('fs:')) return null;
  const abs = path.resolve(ref.slice(3));
  for (const root of allowedRoots) {
    const rootResolved = path.resolve(root);
    if (abs === rootResolved || abs.startsWith(rootResolved + path.sep)) {
      if (fs.existsSync(abs) && fs.statSync(abs).isFile()) return abs;
      return null;
    }
  }
  return null;
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'application/javascript',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.md': 'text/markdown', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
};

function scanDir(dir, base = '') {
  const result = { files: [], dirs: {} };
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const rel = base ? `${base}/${entry.name}` : entry.name;
    if (entry.isFile() && entry.name.endsWith('.md')) {
      result.files.push(rel);
    } else if (entry.isDirectory()) {
      const sub = scanDir(path.join(dir, entry.name), rel);
      result.dirs[entry.name] = sub.files;
      Object.assign(result.dirs, sub.dirs);
    }
  }
  return result;
}

function readBody(req, maxBytes = 0) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', c => {
      size += c.length;
      if (maxBytes && size > maxBytes) {
        const err = new Error('request body too large');
        err.status = 413;
        req.destroy();
        reject(err);
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString()));
    req.on('error', reject);
  });
}

// Note images: shared/note-images.js owns the rules (type by magic bytes, 8 MB cap, hash names).
let noteImagesLibPromise = null;
function loadNoteImagesLib() {
  if (!noteImagesLibPromise) noteImagesLibPromise = import('./shared/note-images.js');
  return noteImagesLibPromise;
}
// Review evidence (videos and saved projects under CH_HOME/evidence): cli/lib/evidence.js owns the rules.
let freshnessLibPromise = null;
function loadFreshnessLib() {
  if (!freshnessLibPromise) {
    freshnessLibPromise = import('./cli/lib/build-freshness.js').then((lib) => ({ lib, check: lib.createFreshnessChecker() }));
  }
  return freshnessLibPromise;
}
let evidenceLibPromise = null;
function loadEvidenceLib() {
  if (!evidenceLibPromise) evidenceLibPromise = import('./cli/lib/evidence.js');
  return evidenceLibPromise;
}
const NOTE_IMAGE_BODY_MAX = 12 * 1024 * 1024; // ~8 MB image as base64 plus JSON wrapper

function decodeProjectPath(encoded) {
  // "-Users-jane-Documents-my-project" → "/Users/jane/Documents/my-project"
  return encoded.replace(/^-/, '/').replace(/-/g, '/');
}

function getProjectDisplayName(decodedPath) {
  const segments = decodedPath.split('/').filter(Boolean);
  return segments[segments.length - 1] || decodedPath;
}

// Stall diagnostics (the notes-not-saving incident): a request that takes over 1.5 s, and any gap of over 1.5 s
// where the event loop did not run, are written to the server log with the requests that were in flight.
const inFlight = new Set();
setInterval((() => {
  let last = Date.now();
  return () => {
    const now = Date.now();
    if (now - last > 2000) console.log(`[stall] event loop blocked ~${((now - last - 500) / 1000).toFixed(1)}s; in flight: ${[...inFlight].join(', ') || 'none'}`);
    last = now;
  };
})(), 500).unref();

const LOCAL_TOKEN = loadToken(tokenPath({ dataRoot: DATA_ROOT, root: ROOT }));

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const label = `${req.method} ${url.pathname}`;
  const startedAt = Date.now();
  inFlight.add(label);
  res.on('close', () => {
    inFlight.delete(label);
    const ms = Date.now() - startedAt;
    if (ms > 1500) console.log(`[slow] ${label} took ${(ms / 1000).toFixed(1)}s`);
  });

  // No Access-Control-Allow-* headers anywhere: only this server's own pages may read or change things
  // (server/local-auth.js). The empty object keeps the route modules' signature.
  const corsHeaders = {};
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');

  const refused = refusal(req, LOCAL_TOKEN);
  if (refused) {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: refused }));
    return;
  }

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  // Dynamic memory manifest endpoint
  if (url.pathname === '/api/memory-manifest') {
    const memoryDir = path.join(ROOT, 'memory');
    const claudeMdExists = fs.existsSync(path.join(ROOT, 'CLAUDE.md'));
    const scan = fs.existsSync(memoryDir) ? scanDir(memoryDir, 'memory') : { files: [], dirs: {} };
    const manifest = {
      claudeMd: claudeMdExists ? 'CLAUDE.md' : null,
      files: scan.files,
      dirs: scan.dirs,
    };
    res.writeHead(200, { ...corsHeaders, 'Content-Type': 'application/json' });
    res.end(JSON.stringify(manifest));
    return;
  }

  // The tasks document: tasks.json, or assembled from tasks.d/ (shared/tasks-files.js).
  if (req.method === 'GET' && url.pathname === '/tasks.json') {
    try {
      const tf = await loadTasksFilesLib();
      if (tf.tasksLayout(DATA_ROOT) === 'none') {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      // The ETag is a hash of the file stamps, so an unchanged poll costs stats plus a 304, not a 10 MB body.
      // PRO167: the change counter is read before the text, so the body is at least as new as the counter the
      // client then polls /api/tasks/changes from (a repeat of a change is harmless, a missed one is not).
      const rev = tf.tasksLayout(DATA_ROOT) === 'split' ? tf.tasksRev(DATA_ROOT).rev : null;
      // PRO168: ?scope=live is the live slice (archive as stubs); it has its own text, tags and gzip entry.
      const live = url.searchParams.get('scope') === 'live';
      const { sig, text } = live ? tf.readTasksLiveTextWithSignature(DATA_ROOT) : tf.readTasksTextWithSignature(DATA_ROOT);
      const revHeader = rev !== null ? { 'X-Tasks-Rev': String(rev) } : {};
      const hash = require('crypto').createHash('sha1').update(String(sig)).digest('hex');
      // PRO165: a client that accepts gzip gets the compact document compressed (19 MB -> ~5 MB).
      // It is a different representation, so it has its own ETag; the buffer is built once per change.
      const gzip = /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''));
      const etag = '"' + hash + (live ? '-live' : '') + (gzip ? '-gz' : '') + '"';
      const vary = { Vary: 'Accept-Encoding', ...revHeader };
      if (req.headers['if-none-match'] === etag) {
        res.writeHead(304, { ...corsHeaders, ...vary, ETag: etag, 'Cache-Control': 'no-store' });
        res.end();
        return;
      }
      if (gzip) {
        const body = await gzippedTasks(hash, text, live ? 'live' : 'full');
        res.writeHead(200, { ...corsHeaders, ...vary, 'Content-Type': 'application/json', 'Content-Encoding': 'gzip', 'Cache-Control': 'no-store', ETag: etag });
        res.end(body);
        return;
      }
      res.writeHead(200, { ...corsHeaders, ...vary, 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ETag: etag });
      res.end(text);
    } catch (e) {
      res.writeHead(500, { ...corsHeaders, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e.message }));
    }
    return;
  }

  // PRO167: what changed after revision `since`, so a poll costs a few tickets, not the whole tracker.
  if (req.method === 'GET' && url.pathname === '/api/tasks/changes') {
    try {
      const tf = await loadTasksFilesLib();
      if (tf.tasksLayout(DATA_ROOT) === 'none') {
        res.writeHead(404, { ...corsHeaders, 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'tasks.json not found' }));
        return;
      }
      const raw = url.searchParams.get('since');
      const since = raw !== null && /^\d+$/.test(raw) ? Number(raw) : NaN;
      // Tags first, then the tickets: the tags may be older than the tickets, never newer.
      const etag = tf.tasksEtag(DATA_ROOT);
      const etagGz = tf.tasksEtag(DATA_ROOT, { gzip: true });
      // PRO200: `full=A,B` names the tickets the page holds in full (opened ones): those come back in full, the rest
      // as summaries unless they are hot. Ids are checked and the list capped like GET /api/tickets?ids=.
      // `full=*`: the page holds everything in full (it filled every summary).
      const fullParam = String(url.searchParams.get('full') || '');
      const fullIds = fullParam === '*' ? '*' : fullParam.split(',').filter(id => /^[A-Z][A-Z0-9]{0,5}\d+$/.test(id)).slice(0, 500);
      const out = tf.tasksChangesSince(DATA_ROOT, since, { fullIds });
      if (!out.reset && (out.changed.length || out.removed.length || out.index)) Object.assign(out, { etag, etagGz });
      res.writeHead(200, { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(out));
    } catch (e) {
      res.writeHead(500, { ...corsHeaders, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e.message }));
    }
    return;
  }

  // PRO201: search the stored tickets (the archive too) without sending them to the page.
  if (req.method === 'GET' && url.pathname === '/api/tickets/search') {
    const { handleTicketsSearch } = await import('./server/tickets-search-route.js');
    await handleTicketsSearch(req, res, { dataRoot: DATA_ROOT, corsHeaders, url });
    return;
  }

  // PRO168: full tickets by id, or a whole section, for the archive stubs of the live slice.
  if (req.method === 'GET' && url.pathname === '/api/tickets') {
    const { handleTicketsGet } = await import('./server/tickets-route.js');
    await handleTicketsGet(req, res, { dataRoot: DATA_ROOT, corsHeaders, url });
    return;
  }

  // PRO166: save only the tickets that changed (server/tickets-route.js, shared/tasks-ticket-save.js).
  if (req.method === 'POST' && url.pathname === '/api/tickets') {
    const { handleTicketsSave } = await import('./server/tickets-route.js');
    await handleTicketsSave(req, res, { dataRoot: DATA_ROOT, corsHeaders, readBody });
    return;
  }

  // Save file endpoint
  if (req.method === 'POST' && url.pathname === '/api/save') {
    try {
      const body = JSON.parse(await readBody(req));
      const relPath = body.path;
      if (!savablePath(relPath)) {
        res.writeHead(403, { ...corsHeaders, 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Only tasks.json, CLAUDE.md and memory/*.md can be saved' }));
        return;
      }
      if (relPath === 'tasks.json') {
        const tf = await loadTasksFilesLib();
        const doc = JSON.parse(body.content);
        // PRO166: an archive stub (PRO168) holds only a ticket's one-line entry; saving it whole would erase the rest.
        const { hasStubTicket } = await import('./shared/tasks-ticket-save.js');
        if (hasStubTicket(doc)) {
          res.writeHead(400, { ...corsHeaders, 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'the tracker holds archive tickets that are not fully loaded; refusing to save it whole' }));
          return;
        }
        // The conflict check and the write happen under the same lock `ch` takes, so a `ch`
        // save cannot slip in between them.
        const conflict = tf.withTasksLock(DATA_ROOT, () => {
          if (body.baseContent !== undefined && tf.tasksLayout(DATA_ROOT) !== 'none') {
            const current = tf.readTasksText(DATA_ROOT);
            if (!sameTasksDoc(current, body.baseContent)) return current;
          }
          tf.writeTasksDoc(DATA_ROOT, doc, { text: body.content });
          return null;
        });
        if (conflict !== null) {
          res.writeHead(409, { ...corsHeaders, 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'conflict', current: conflict }));
          return;
        }
        res.writeHead(200, { ...corsHeaders, 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      const absPath = path.resolve(rootFor(relPath), relPath);
      const dir = path.dirname(absPath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      if (body.baseContent !== undefined && fs.existsSync(absPath)) {
        const current = fs.readFileSync(absPath, 'utf8');
        if (current !== body.baseContent) {
          res.writeHead(409, { ...corsHeaders, 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'conflict', current }));
          return;
        }
      }
      fs.writeFileSync(absPath, body.content, 'utf8');
      res.writeHead(200, { ...corsHeaders, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch (e) {
      res.writeHead(500, { ...corsHeaders, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e.message }));
    }
    return;
  }

  // Tasks backup endpoints
  const BACKUP_TASKS_DIR = path.join(DATA_ROOT, '.backup', 'tasks');

  function backupTimestamp(d = new Date()) {
    return d.toISOString().replace(/:/g, '-').replace(/\.\d{3}Z$/, 'Z');
  }

  function ensureTasksBackupDir() {
    if (!fs.existsSync(BACKUP_TASKS_DIR)) fs.mkdirSync(BACKUP_TASKS_DIR, { recursive: true });
    return BACKUP_TASKS_DIR;
  }

  if (url.pathname === '/api/tasks-backups' && req.method === 'GET') {
    try {
      const dir = ensureTasksBackupDir();
      const backups = fs.readdirSync(dir)
        .filter(f => f.startsWith('tasks-') && f.endsWith('.json'))
        .map(name => {
          const full = path.join(dir, name);
          const stat = fs.statSync(full);
          return { name, size: stat.size, mtime: stat.mtime.toISOString() };
        })
        .sort((a, b) => b.mtime.localeCompare(a.mtime));
      res.writeHead(200, { ...corsHeaders, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ backups }));
    } catch (e) {
      res.writeHead(500, { ...corsHeaders, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e.message }));
    }
    return;
  }

  if (url.pathname === '/api/tasks-backup' && req.method === 'POST') {
    try {
      const tf = await loadTasksFilesLib();
      if (tf.tasksLayout(DATA_ROOT) === 'none') {
        res.writeHead(404, { ...corsHeaders, 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'tasks.json not found' }));
        return;
      }
      const createdAt = new Date().toISOString();
      const name = `tasks-${backupTimestamp(new Date(createdAt))}.json`;
      const dir = ensureTasksBackupDir();
      const dest = path.join(dir, name);
      fs.writeFileSync(dest, tf.readTasksText(DATA_ROOT), 'utf8');
      res.writeHead(200, { ...corsHeaders, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ name, createdAt, size: fs.statSync(dest).size }));
    } catch (e) {
      res.writeHead(500, { ...corsHeaders, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e.message }));
    }
    return;
  }

  if (url.pathname === '/api/tasks-restore' && req.method === 'POST') {
    try {
      const body = JSON.parse(await readBody(req));
      const name = path.basename(body.name || '');
      if (!name.startsWith('tasks-') || !name.endsWith('.json')) {
        res.writeHead(400, { ...corsHeaders, 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid backup name' }));
        return;
      }
      const src = path.join(BACKUP_TASKS_DIR, name);
      if (!fs.existsSync(src)) {
        res.writeHead(404, { ...corsHeaders, 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'backup not found' }));
        return;
      }
      const content = fs.readFileSync(src, 'utf8');
      const tf = await loadTasksFilesLib();
      tf.withTasksLock(DATA_ROOT, () => tf.writeTasksDoc(DATA_ROOT, JSON.parse(content), { text: content }));
      res.writeHead(200, { ...corsHeaders, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, name, content }));
    } catch (e) {
      res.writeHead(500, { ...corsHeaders, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e.message }));
    }
    return;
  }

  // Project documentation manifest
  if (url.pathname === '/api/project-docs') {
    try {
      const pd = await loadProjectDocsLib();
      const slug = url.searchParams.get('slug') || '';
      const memorySlug = url.searchParams.get('memorySlug') || slug;
      const extraDocs = (url.searchParams.get('docs') || '')
        .split(',')
        .map(s => s.trim())
        .filter(Boolean);
      const docDirs = (url.searchParams.get('docDirs') || '')
        .split('|')
        .map(s => decodeURIComponent(s.trim()))
        .filter(Boolean);
      const showAll = url.searchParams.get('showAll') === '1';
      const filterPatterns = pd.parseDocFilterPatterns(
        url.searchParams.get('filters') || ''
      );

      const entries = [];
      const seen = new Set();
      const add = (entry) => {
        const id = (entry.id || entry.path || '').replace(/\\/g, '/');
        if (!id || seen.has(id)) return;
        seen.add(id);
        entries.push({
          id,
          path: id,
          treePath: entry.treePath || id,
          name: entry.name || id.split('/').pop(),
          kind: entry.kind || 'doc',
          source: entry.source || 'repo',
          rootLabel: entry.rootLabel || null,
          previewable: entry.previewable !== false,
        });
      };

      const walkRepoDir = (absDir, relBase, source) => {
        if (!fs.existsSync(absDir)) return;
        for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
          if (entry.name.startsWith('.')) continue;
          const rel = `${relBase}/${entry.name}`;
          const abs = path.join(absDir, entry.name);
          if (entry.isFile() && /\.(md|txt|json)$/i.test(entry.name)) {
            const treeRel = rel.replace(/^memory\/projects\/[^/]+\/?/, '');
            add({
              id: rel,
              treePath: treeRel || entry.name.replace(/\.(md|txt|json)$/i, ''),
              name: entry.name.replace(/\.(md|txt|json)$/i, ''),
              kind: 'doc',
              source,
            });
          } else if (entry.isDirectory()) {
            walkRepoDir(abs, rel, source);
          }
        }
      };

      const useExampleFallback = docDirs.length === 0;
      const projectMemoryExists = (relPath) => {
        const norm = relPath.replace(/\\/g, '/');
        const primary = path.join(ROOT, norm);
        if (fs.existsSync(primary)) return true;
        if (useExampleFallback && norm.startsWith('memory/')) {
          const alt = path.join(ROOT, norm.replace(/^memory\//, 'memory.example/'));
          return fs.existsSync(alt);
        }
        return false;
      };
      const projectMemoryFileSource = (relPath) => {
        const norm = relPath.replace(/\\/g, '/');
        const primary = path.join(ROOT, norm);
        if (fs.existsSync(primary)) return 'memory';
        if (useExampleFallback && norm.startsWith('memory/')) {
          const alt = path.join(ROOT, norm.replace(/^memory\//, 'memory.example/'));
          if (fs.existsSync(alt)) return 'memory-example';
        }
        return 'memory';
      };
      const projectMemoryDir = (memSlug) => {
        const relBase = `memory/projects/${memSlug}`;
        const primary = path.join(ROOT, 'memory', 'projects', memSlug);
        if (fs.existsSync(primary) && fs.statSync(primary).isDirectory()) {
          return { abs: primary, relBase, source: 'memory' };
        }
        if (useExampleFallback) {
          const example = path.join(ROOT, 'memory.example', 'projects', memSlug);
          if (fs.existsSync(example) && fs.statSync(example).isDirectory()) {
            return { abs: example, relBase, source: 'memory-example' };
          }
        }
        return null;
      };

      const memSlug = memorySlug || slug;
      if (memSlug) {
        const mainMd = `memory/projects/${memSlug}.md`;
        if (projectMemoryExists(mainMd)) {
          add({
            id: mainMd,
            treePath: 'Overview.md',
            name: 'Overview',
            kind: 'overview',
            source: projectMemoryFileSource(mainMd),
          });
        }
        const dir = projectMemoryDir(memSlug);
        if (dir?.abs && fs.existsSync(dir.abs)) walkRepoDir(dir.abs, dir.relBase, dir.source);
      }

      for (const rel of extraDocs) {
        if (rel.includes('..')) continue;
        if (projectMemoryExists(rel)) {
          add({
            id: rel,
            treePath: rel,
            name: rel.split('/').pop().replace(/\.(md|txt|json)$/i, ''),
            kind: 'link',
            source: 'repo',
          });
        }
      }

      for (const absDir of docDirs) {
        const resolved = path.resolve(absDir);
        if (!fs.existsSync(resolved)) continue;
        const label = pd.docDirLabel(resolved);
        const scanned = pd.scanAbsoluteDocDir(resolved, {
          fs,
          rootLabel: label,
          showAll: true,
        });
        for (const entry of scanned) add(entry);
      }

      const filtered = pd.filterDocEntries(entries, { showAll, patterns: filterPatterns });
      const resolvedDirs = docDirs.filter(d => fs.existsSync(path.resolve(d)));

      res.writeHead(200, { ...corsHeaders, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        slug,
        entries: filtered,
        total: entries.length,
        showAll,
        missingDirs: docDirs.filter(d => !fs.existsSync(path.resolve(d))),
        sources: {
          memoryExample: entries.some(e => e.source === 'memory-example'),
          memoryRepo: entries.some(e => e.source === 'memory'),
          directories: resolvedDirs,
        },
      }));
    } catch (e) {
      res.writeHead(500, { ...corsHeaders, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e.message }));
    }
    return;
  }

  // Read a project doc file (repo-relative or fs: absolute ref)
  if (url.pathname === '/api/project-doc-content') {
    try {
      const ref = url.searchParams.get('ref') || '';
      const docDirs = (url.searchParams.get('allowedRoots') || '')
        .split('|')
        .map(s => decodeURIComponent(s.trim()))
        .filter(Boolean);
      const allowedRoots = [
        ROOT,
        path.join(ROOT, 'memory.example'),
        ...docDirs.map(d => path.resolve(d)),
      ];

      if (ref.startsWith('fs:')) {
        const abs = resolveFsDocRef(ref, allowedRoots);
        if (!abs) {
          res.writeHead(403, { ...corsHeaders, 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Path not allowed' }));
          return;
        }
        const content = fs.readFileSync(abs, 'utf8');
        res.writeHead(200, { ...corsHeaders, 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(content);
        return;
      }

      const rel = ref.replace(/\\/g, '/');
      if (rel.includes('..')) {
        res.writeHead(400, { ...corsHeaders, 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid path' }));
        return;
      }
      const resolved = resolveMemoryRel(rel);
      if (!fs.existsSync(resolved.abs) || !fs.statSync(resolved.abs).isFile()) {
        res.writeHead(404, { ...corsHeaders, 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Not found' }));
        return;
      }
      const content = fs.readFileSync(resolved.abs, 'utf8');
      res.writeHead(200, { ...corsHeaders, 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(content);
    } catch (e) {
      res.writeHead(500, { ...corsHeaders, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e.message }));
    }
    return;
  }

  // Global memory endpoint
  if (url.pathname === '/api/global-memory') {
    const claudeDir = path.join(os.homedir(), '.claude');
    const projectsDir = path.join(claudeDir, 'projects');

    // Read global CLAUDE.md
    let globalClaudeMd = null;
    const globalClaudeMdPath = path.join(claudeDir, 'CLAUDE.md');
    if (fs.existsSync(globalClaudeMdPath)) {
      globalClaudeMd = fs.readFileSync(globalClaudeMdPath, 'utf8');
    }

    // Scan all project memory directories and collect raw entries
    const rawEntries = [];
    if (fs.existsSync(projectsDir)) {
      for (const entry of fs.readdirSync(projectsDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const memDir = path.join(projectsDir, entry.name, 'memory');
        if (!fs.existsSync(memDir)) continue;

        const scan = scanDir(memDir, 'memory');
        const allFiles = [...scan.files];
        for (const [, dirFiles] of Object.entries(scan.dirs)) {
          allFiles.push(...dirFiles);
        }

        const files = [];
        for (const relPath of allFiles) {
          const absPath = path.join(projectsDir, entry.name, relPath);
          if (fs.existsSync(absPath)) {
            files.push({
              name: path.basename(relPath),
              path: relPath,
              projectDir: entry.name,
              content: fs.readFileSync(absPath, 'utf8')
            });
          }
        }
        if (files.length > 0) {
          rawEntries.push({ encodedName: entry.name, files });
        }
      }
    }

    // Group related projects (worktrees/bare clones) under the base project.
    // Sort by name length so base projects come first, then variants.
    rawEntries.sort((a, b) => a.encodedName.length - b.encodedName.length);
    const groups = new Map(); // baseEncoded -> { encodedName, files[] }
    for (const entry of rawEntries) {
      let baseKey = null;
      for (const key of groups.keys()) {
        // A variant's encoded name starts with the base name + '-' or '--'
        if (entry.encodedName.startsWith(key + '-')) {
          baseKey = key;
          break;
        }
      }
      if (baseKey) {
        // Merge files into existing group, skip duplicates by content
        const group = groups.get(baseKey);
        for (const file of entry.files) {
          const isDuplicate = group.files.some(f => f.name === file.name && f.content === file.content);
          if (!isDuplicate) group.files.push(file);
        }
      } else {
        groups.set(entry.encodedName, { encodedName: entry.encodedName, files: [...entry.files] });
      }
    }

    // Build final projects array
    const projects = [];
    for (const group of groups.values()) {
      const decodedPath = decodeProjectPath(group.encodedName);
      projects.push({
        encodedName: group.encodedName,
        decodedPath,
        displayName: getProjectDisplayName(decodedPath),
        files: group.files
      });
    }
    projects.sort((a, b) => a.displayName.localeCompare(b.displayName));

    res.writeHead(200, { ...corsHeaders, 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ globalClaudeMd, projects }));
    return;
  }

  // Global save endpoint
  if (req.method === 'POST' && url.pathname === '/api/global-save') {
    try {
      const claudeDir = path.join(os.homedir(), '.claude');
      const body = JSON.parse(await readBody(req));
      const relPath = body.path;
      if (!relPath || !relPath.endsWith('.md')) {
        res.writeHead(400, { ...corsHeaders, 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Only .md files allowed' }));
        return;
      }
      const absPath = path.resolve(claudeDir, relPath);
      if (!absPath.startsWith(claudeDir)) {
        res.writeHead(403, { ...corsHeaders, 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Path outside .claude directory' }));
        return;
      }
      fs.writeFileSync(absPath, body.content, 'utf8');
      res.writeHead(200, { ...corsHeaders, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    } catch (e) {
      res.writeHead(500, { ...corsHeaders, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e.message }));
    }
    return;
  }

  // Note images: upload (JSON {ticketId, filename?, dataBase64}) -> {path}
  if (url.pathname === '/api/note-image' && req.method === 'POST') {
    try {
      const lib = await loadNoteImagesLib();
      const body = JSON.parse(await readBody(req, NOTE_IMAGE_BODY_MAX));
      if (typeof body.dataBase64 !== 'string' || !body.dataBase64) throw Object.assign(new Error('dataBase64 is required'), { status: 400 });
      const buf = Buffer.from(body.dataBase64, 'base64');
      let rel;
      try { rel = lib.storeImage(DATA_ROOT, body.ticketId, buf); } catch (e) { e.status = 400; throw e; }
      res.writeHead(200, { ...corsHeaders, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, path: rel }));
    } catch (e) {
      res.writeHead(e.status || (e instanceof SyntaxError ? 400 : 500), { ...corsHeaders, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e.message }));
    }
    return;
  }

  // Note images: serve /attachments/<ticketId>/<file> from CH_HOME (image types only, no traversal)
  if (url.pathname.startsWith('/attachments/') && (req.method === 'GET' || req.method === 'HEAD')) {
    try {
      const lib = await loadNoteImagesLib();
      const rel = decodeURIComponent(url.pathname.slice('/attachments/'.length));
      let abs;
      try { abs = lib.attachmentAbsPath(DATA_ROOT, rel); } catch {
        res.writeHead(400, { ...corsHeaders, 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid attachment path' }));
        return;
      }
      if (!fs.existsSync(abs)) {
        res.writeHead(404, { ...corsHeaders, 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'not found' }));
        return;
      }
      const ext = path.extname(abs).slice(1).toLowerCase();
      res.writeHead(200, {
        ...corsHeaders,
        'Content-Type': lib.IMAGE_MIME[ext] || 'application/octet-stream',
        'Cache-Control': 'public, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
      });
      if (req.method === 'HEAD') res.end(); else fs.createReadStream(abs).pipe(res);
    } catch (e) {
      res.writeHead(400, { ...corsHeaders, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e.message }));
    }
    return;
  }

  // Review evidence: GET/HEAD /evidence/<rel> for a video, sound or (PRO86) screenshot (Range supported so the player can seek)
  if (url.pathname.startsWith('/evidence/') && (req.method === 'GET' || req.method === 'HEAD')) {
    try {
      const lib = await loadEvidenceLib();
      let rel;
      try { rel = decodeURIComponent(url.pathname.slice('/evidence/'.length)); } catch { rel = ''; }
      const out = lib.evidenceVideoResponse({ dataRoot: DATA_ROOT, relPath: rel, method: req.method, range: req.headers.range });
      if (!out.file) {
        const json = out.error ? { 'Content-Type': 'application/json' } : {};
        res.writeHead(out.status, { ...corsHeaders, ...out.headers, ...json });
        res.end(out.error ? JSON.stringify({ error: out.error }) : undefined);
        return;
      }
      res.writeHead(out.status, { ...corsHeaders, ...out.headers });
      fs.createReadStream(out.file.abs, { start: out.file.start, end: out.file.end }).pipe(res);
    } catch (e) {
      res.writeHead(500, { ...corsHeaders, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e.message }));
    }
    return;
  }

  // Asks strip (PRO73): GET /api/pr-state?url=<GitHub PR URL> -> { state } ('OPEN', 'MERGED', 'CLOSED') or
  // { state: null, error } when gh is missing or fails. Read-only: the page closes a merged merge ask through
  // its own save. Only github.com pull URLs reach gh (as one argument, no shell).
  if (url.pathname === '/api/pr-state' && req.method === 'GET') {
    const prUrl = url.searchParams.get('url') || '';
    const { mergePrError } = await import('./shared/asks.js');
    if (mergePrError(prUrl)) {
      res.writeHead(400, { ...corsHeaders, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'url must be a GitHub pull request URL' }));
      return;
    }
    const result = await prStateCached(prUrl);
    res.writeHead(200, { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(result));
    return;
  }

  // Review cards: GET /api/build-freshness?url=<PR link> -> { state, mergedAt?, buildAt?, updateCommand? }, or
  // { state: null } when no config.json buildFreshness rule matches the link (local git only, no network).
  if (url.pathname === '/api/build-freshness' && req.method === 'GET') {
    try {
      const { lib, check } = await loadFreshnessLib();
      const rules = lib.readFreshnessRules(DATA_ROOT);
      const result = rules.length ? check(rules, url.searchParams.get('url') || '') : null;
      res.writeHead(200, { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(result || { state: null }));
    } catch (e) {
      res.writeHead(500, { ...corsHeaders, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e.message }));
    }
    return;
  }

  // Home > Overview "Autorun" card: GET /api/autorun -> { settings (defaults filled), off } and
  // POST /api/autorun { maxRuns?, maxTotal?, paceStop?, reviewCap?, maxStarts?, finishedIdleMin?, off? } -> same shape.
  // Merge-writes DATA_ROOT/autorun.json (unknown keys kept, tmp + rename); off creates/removes autorun.off.
  if (url.pathname === '/api/autorun' && (req.method === 'GET' || req.method === 'POST')) {
    try {
      const lib = await import('./shared/autorun-settings.js');
      const file = path.join(DATA_ROOT, 'autorun.json');
      const offFile = path.join(DATA_ROOT, 'autorun.off');
      let stored = null;
      try { stored = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* missing or unreadable: defaults */ }
      if (req.method === 'POST') {
        const body = JSON.parse(await readBody(req));
        try { stored = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { stored = null; } // read again right before writing: the API credits route writes the same file
        const checked = lib.validateSettings(body);
        if (!checked.ok) throw Object.assign(new Error(checked.error), { status: 400 });
        if (body.off !== undefined && typeof body.off !== 'boolean') throw Object.assign(new Error('off must be true or false'), { status: 400 });
        if (Object.keys(checked.values).length) {
          const tmp = `${file}.${process.pid}.tmp`;
          fs.writeFileSync(tmp, JSON.stringify(lib.mergeSettings(stored, checked.values), null, 2) + '\n', 'utf8');
          fs.renameSync(tmp, file);
          stored = JSON.parse(fs.readFileSync(file, 'utf8'));
        }
        if (body.off === true && !fs.existsSync(offFile)) fs.writeFileSync(offFile, 'Paused from the dashboard Autorun card.\n', 'utf8');
        if (body.off === false) fs.rmSync(offFile, { force: true });
      }
      res.writeHead(200, { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ settings: lib.normalizeSettings(stored), off: fs.existsSync(offFile) }));
    } catch (e) {
      res.writeHead(e.status || (e instanceof SyntaxError ? 400 : 500), { ...corsHeaders, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e.message }));
    }
    return;
  }

  // Dashboard answers (PRO102): GET /api/live-epics -> { liveEpics } (epics with a live automatic run; none when the dispatcher is stale).
  if (url.pathname === '/api/live-epics' && req.method === 'GET') {
    try {
      const lib = await import('./cli/lib/next-start-inputs.js');
      res.writeHead(200, { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ liveEpics: lib.liveEpicsNow() }));
    } catch (e) {
      res.writeHead(e.status || 500, { ...corsHeaders, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e.message }));
    }
    return;
  }

  // Plan page "Next start" line: GET /api/next-start -> { next, reason, line } (shared/next-start.js; read-only).
  if (url.pathname === '/api/next-start' && req.method === 'GET') {
    try {
      const lib = await import('./cli/lib/next-start-inputs.js');
      // Each call reads the whole tasks doc and a week of metrics (~1 s, blocking): the Plan page asks on
      // every render, which starved saves. One answer is shared for 15 s.
      if (!globalThis.__nextStartCache || Date.now() - globalThis.__nextStartCache.at > 15000) {
        globalThis.__nextStartCache = { at: Date.now(), out: await lib.nextStartNow() };
      }
      const out = globalThis.__nextStartCache.out;
      res.writeHead(200, { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(out));
    } catch (e) {
      res.writeHead(e.status || 500, { ...corsHeaders, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e.message }));
    }
    return;
  }

  // Metrics tab: GET /api/metrics?since=30d&project=P -> payload (shared/metrics-payload.js);
  // POST /api/metrics/collect -> run every collector once -> { ok, summary, lines } (409 while one runs).
  if (url.pathname === '/api/metrics' || url.pathname === '/api/metrics/collect') {
    const post = url.pathname.endsWith('/collect');
    if (post !== (req.method === 'POST') || (!post && req.method !== 'GET')) {
      res.writeHead(405, { ...corsHeaders, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'method not allowed' }));
      return;
    }
    try {
      const lib = await import('./cli/lib/metrics-api.js');
      const out = post ? await lib.collectExclusive() : lib.metricsPayload(url.searchParams);
      res.writeHead(200, { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(out));
    } catch (e) {
      res.writeHead(e.status || 500, { ...corsHeaders, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: e.message }));
    }
    return;
  }

  // GET /api/metrics/ticket-cost?id=X -> { state, cost, estimate }; GET /api/metrics/estimates?ids=A,B -> { A: estimate|null }
  // (shared/cost-estimate.js; read-only, no data -> nulls).
  if (url.pathname === '/api/metrics/ticket-cost' || url.pathname === '/api/metrics/estimates') {
    if (req.method !== 'GET') {
      res.writeHead(405, { ...corsHeaders, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'method not allowed' }));
      return;
    }
    try {
      const lib = await import('./cli/lib/metrics-api.js');
      const out = url.pathname.endsWith('/estimates') ? lib.ticketEstimates(url.searchParams) : lib.ticketCost(url.searchParams);
      res.writeHead(200, { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(out));
    } catch (e) {
      res.writeHead(e.status || 500, { ...corsHeaders, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e.message }));
    }
    return;
  }

  // PRO100: GET /api/review-app -> { app, builtAt } (the newest configured reviewProjectApps build), or { app: null }.
  if (url.pathname === '/api/review-app' && req.method === 'GET') {
    try {
      const lib = await loadEvidenceLib();
      // FRO2246: ?branch=X[&buildApp=Y] asks for that branch's build ({ app: null, branchMissing } when there is none).
      // Read-only, and buildApp only counts when config.json lists it.
      const branch = url.searchParams.get('branch') || undefined;
      // PRO256: ?project=<path> names the build Open project would use for that check, so the chip never says another.
      const apps = lib.readReviewApps(DATA_ROOT);
      const project = url.searchParams.get('project');
      const picked = !branch && project ? lib.reviewAppFor(DATA_ROOT, apps, project) : lib.pickReviewApp(apps, branch, url.searchParams.get('buildApp') || undefined);
      res.writeHead(200, { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(picked || { app: null }));
    } catch (e) {
      res.writeHead(500, { ...corsHeaders, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e.message }));
    }
    return;
  }

  // WEB49: "Run site and open" for a held website branch (config.json branchSites)
  if (url.pathname.startsWith('/api/branch-site')) {
    try {
      const bs = await import('./server/branch-site.js');
      let out;
      if (url.pathname === '/api/branch-site/ready' && req.method === 'GET') out = await bs.handleBranchSiteReady({ url: url.searchParams.get('url') || '' });
      else if (url.pathname === '/api/branch-site' && req.method === 'GET') out = bs.handleBranchSiteInfo({ dataRoot: DATA_ROOT, project: url.searchParams.get('project') || '' });
      else if (url.pathname === '/api/branch-site' && req.method === 'POST') out = await bs.handleStartBranchSite({ origin: req.headers.origin, host: req.headers.host, bodyText: await readBody(req, 64 * 1024), dataRoot: DATA_ROOT });
      if (out) { res.writeHead(out.status, { ...corsHeaders, 'Content-Type': 'application/json' }); res.end(JSON.stringify(out.json)); return; }
    } catch (e) {
      res.writeHead(e.status || 500, { ...corsHeaders, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e.message }));
      return;
    }
  }

  // Review projects: POST /api/open-project {path} launches the newest configured build on a saved project
  if (url.pathname === '/api/open-project' && req.method === 'POST') {
    try {
      const lib = await loadEvidenceLib();
      const out = await lib.handleOpenProject({
        origin: req.headers.origin, host: req.headers.host, bodyText: await readBody(req, 64 * 1024), dataRoot: DATA_ROOT,
        branchOf: async (pr) => (await prStateCached(pr)).branch,
      });
      res.writeHead(out.status, { ...corsHeaders, 'Content-Type': 'application/json' });
      res.end(JSON.stringify(out.json));
    } catch (e) {
      res.writeHead(e.status || 500, { ...corsHeaders, 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: e.message }));
    }
    return;
  }

  // Automations (LaunchAgents manager): /api/automations* lives in server/automations-routes.js.
  if (url.pathname === '/api/automations' || url.pathname.startsWith('/api/automations/')) {
    const { handleAutomationsRoute } = await import('./server/automations-routes.js');
    if (handleAutomationsRoute(req, res, url, { dataRoot: DATA_ROOT, root: ROOT, corsHeaders, readBody: r => readBody(r, 2 * 1024 * 1024) })) return;
  }

  // Home tab API: /api/home* routes live in server/home-routes.js (a route table, one file per route).
  if (url.pathname === '/api/home' || url.pathname.startsWith('/api/home/')) {
    const { handleHomeRoute } = await import('./server/home-routes.js');
    if (handleHomeRoute(req, res, url, { dataRoot: DATA_ROOT, root: ROOT, corsHeaders, readBody })) return;
  }

  // Redirect root to dashboard
  if (url.pathname === '/') {
    res.writeHead(302, { ...corsHeaders, 'Location': '/dashboard/' });
    res.end();
    return;
  }

  // Static file serving
  let relPath;
  try {
    relPath = decodeURIComponent(url.pathname).replace(/^\/+/, '');
  } catch {
    res.writeHead(400);
    res.end('Bad request');
    return;
  }
  // Nothing hidden is served (.git, .claude, the local token), and no ".." survives percent-decoding.
  if (relPath.split(/[\\/]/).some((seg) => seg.startsWith('.'))) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  const serveRoot = rootFor(relPath);
  let filePath = path.join(serveRoot, relPath);
  if (filePath.endsWith('/')) filePath = path.join(filePath, 'index.html');

  // Prevent directory traversal
  if (!filePath.startsWith(serveRoot)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  if (!fs.existsSync(filePath) && relPath.startsWith('memory/')) {
    const fallback = resolveMemoryRel(relPath);
    if (fs.existsSync(fallback.abs)) filePath = fallback.abs;
  }

  fs.stat(filePath, (err, stats) => {
    if (err || !stats.isFile()) {
      const ext = path.extname(url.pathname);
      const isAssetRequest = ext && ext !== '.html';
      if (!isAssetRequest && url.pathname.startsWith('/dashboard/')) {
        const spaIndex = path.join(ROOT, 'dashboard', 'index.html');
        if (fs.existsSync(spaIndex)) {
          // PRO127: the <base> goes into the HTML itself so nested routes load ./styles and ./js from /dashboard/
          import('./server/spa-index.js').then(({ withBase }) => {
            res.writeHead(200, { ...corsHeaders, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
            res.end(withToken(withBase(fs.readFileSync(spaIndex, 'utf8'), url.pathname), LOCAL_TOKEN));
          });
          return;
        }
      }
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(filePath);
    const mime = MIME_TYPES[ext] || 'application/octet-stream';
    const noCache = ['.html', '.js', '.css', '.json'].includes(ext);
    res.writeHead(200, { ...corsHeaders, 'Content-Type': mime, ...(noCache && { 'Cache-Control': 'no-store' }) });
    if (filePath === path.join(ROOT, 'dashboard', 'index.html')) {
      res.end(withToken(fs.readFileSync(filePath, 'utf8'), LOCAL_TOKEN));
      return;
    }
    fs.createReadStream(filePath).pipe(res);
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Dashboard: http://127.0.0.1:${PORT}/dashboard/`);
  if (process.env.DASHBOARD_AUTORELOAD === '1') import('./server/autoreload.js').then(m => m.watchForCodeChanges({ root: ROOT, server }));
});
