/**
 * cli/lib/evidence.js
 * Review evidence: the saved projects (.agsproj) and short videos (.mp4) a check can point at,
 * all under $CH_HOME/evidence. Used by `ch tasks review` (validate paths) and serve.js
 * (play a video, open a project). Everything touching the disk takes dataRoot, so tests use a
 * throwaway folder and an injected launcher, and nothing here ever opens an app on its own.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { projectPathError, videoPathError, audioPathError, evidencePathError, tidyEvidencePath } from '../../shared/review.js';
import { imagePathError } from '../../shared/asks.js';
import { appsWithChange } from './review-build.js';

export const EVIDENCE_DIR = 'evidence';

// 'file' (PRO37 `review --evidence`): any saved proof file (screenshot, AX dump, render, run log).
const anyFilePathError = (v, label = 'evidence') => evidencePathError(v, '', label);
// 'image' (PRO86): a screenshot on a decision for Tal (ch tasks ask --image).
const pathErrorFor = (kind) => (kind === 'project' ? projectPathError : kind === 'audio' ? audioPathError : kind === 'image' ? imagePathError
  : kind === 'file' ? anyFilePathError : videoPathError);
const AUDIO_TYPES = { '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg', '.flac': 'audio/flac' };
const IMAGE_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };

function fail(status, message) {
  return Object.assign(new Error(message), { status });
}

const inside = (root, abs) => abs === root || abs.startsWith(root + path.sep);

/**
 * A check path (absolute or relative) as the relative path stored on the check. An absolute path
 * must lie inside <dataRoot>/evidence. Throws Error naming the path otherwise.
 */
export function toEvidenceRel(dataRoot, input, kind) {
  const value = String(input ?? '').trim();
  if (path.isAbsolute(value)) {
    const lexical = path.resolve(dataRoot, EVIDENCE_DIR);
    const roots = [lexical];
    try { roots.push(fs.realpathSync(lexical)); } catch { /* missing folder: lexical only */ }
    const abs = path.resolve(value);
    const root = roots.find(r => inside(r, abs));
    if (!root) throw new Error(`${value} is outside the evidence folder (${lexical})`);
    const rel = path.relative(root, abs).split(path.sep).join('/');
    const err = pathErrorFor(kind)(rel, kind);
    if (err) throw new Error(`${value}: ${err}`);
    return tidyEvidencePath(rel);
  }
  const err = pathErrorFor(kind)(value, kind);
  if (err) throw new Error(err);
  return tidyEvidencePath(value);
}

/**
 * Absolute real path of an existing evidence item. Throws { status: 400 } for a bad path or one
 * that escapes the evidence folder (symlinks included), { status: 404 } when missing.
 */
export function resolveEvidence(dataRoot, relPath, kind) {
  const err = pathErrorFor(kind)(relPath, kind);
  if (err) throw fail(400, err);
  let root;
  try { root = fs.realpathSync(path.join(dataRoot, EVIDENCE_DIR)); } catch { throw fail(404, 'not found'); }
  const lexical = path.join(root, ...tidyEvidencePath(relPath).split('/'));
  if (!inside(root, lexical)) throw fail(400, 'path escapes the evidence folder');
  let real;
  try { real = fs.realpathSync(lexical); } catch { throw fail(404, 'not found'); }
  if (!inside(root, real)) throw fail(400, 'path escapes the evidence folder');
  return real;
}

/** Parse a Range header against a file size: null (none), 'invalid' (416), or { start, end }. */
export function parseRange(header, size) {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header).trim());
  if (!m || (m[1] === '' && m[2] === '')) return 'invalid';
  let start;
  let end;
  if (m[1] === '') {
    const n = Number(m[2]);
    if (n === 0) return 'invalid';
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (start >= size || start > end) return 'invalid';
  return { start, end };
}

/**
 * GET/HEAD /evidence/<rel>: { status, headers, file?: { abs, start, end }, error? }.
 * `file` is set when a body is to be streamed (never for HEAD).
 */
export function evidenceVideoResponse({ dataRoot, relPath, method = 'GET', range }) {
  let abs;
  const ext = path.extname(String(relPath || '')).toLowerCase();
  const audioType = AUDIO_TYPES[ext];
  const imageType = IMAGE_TYPES[ext];
  try { abs = resolveEvidence(dataRoot, relPath, audioType ? 'audio' : imageType ? 'image' : 'video'); } catch (e) {
    return { status: e.status || 400, headers: {}, error: e.message };
  }
  const st = fs.statSync(abs);
  if (!st.isFile()) return { status: 404, headers: {}, error: 'not found' };
  const base = { 'Content-Type': audioType || imageType || 'video/mp4', 'X-Content-Type-Options': 'nosniff', 'Accept-Ranges': 'bytes' };
  const r = parseRange(range, st.size);
  if (r === 'invalid') return { status: 416, headers: { ...base, 'Content-Range': `bytes */${st.size}` }, error: 'range not satisfiable' };
  const start = r ? r.start : 0;
  const end = r ? r.end : st.size - 1;
  const headers = { ...base, 'Content-Length': String(st.size === 0 ? 0 : end - start + 1) };
  if (r) headers['Content-Range'] = `bytes ${start}-${end}/${st.size}`;
  const file = method === 'HEAD' || st.size === 0 ? undefined : { abs, start, end };
  return { status: r ? 206 : 200, headers, file };
}

/** Same-origin guard: an Origin header, when present, must name this server's own host. */
export function originAllowed(origin, host) {
  if (origin === undefined || origin === null || origin === '') return true;
  try { return new URL(origin).host === host; } catch { return false; }
}

const expandHome = (p) => (p === '~' || String(p).startsWith('~/') ? path.join(os.homedir(), p.slice(1)) : p);

/** config.json `reviewProjectApps`: a list of .app paths (empty when unset or unreadable). */
export function readReviewApps(dataRoot) {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(dataRoot, 'config.json'), 'utf8'));
    return Array.isArray(cfg.reviewProjectApps)
      ? cfg.reviewProjectApps.filter(a => typeof a === 'string' && a.trim()).map(expandHome)
      : [];
  } catch { return []; }
}

/**
 * FRO2246: add a branch build to config.json `reviewProjectApps` (kept once; other config keys untouched),
 * so Open project on a held PR finds it. Returns true when it was added.
 */
export function registerReviewApp(dataRoot, app) {
  const file = path.join(dataRoot, 'config.json');
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { cfg = {}; }
  const list = Array.isArray(cfg.reviewProjectApps) ? cfg.reviewProjectApps : [];
  if (list.map(expandHome).includes(app)) return false;
  cfg.reviewProjectApps = [...list, app];
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n');
  return true;
}

/** `--build-app` as typed (`~/` allowed): the absolute path of an existing .app bundle, or null. */
export function resolveBuildApp(raw) {
  const app = path.resolve(expandHome(String(raw).trim()));
  return /\.app$/i.test(app) && fs.existsSync(app) && fs.statSync(app).isDirectory() ? app : null;
}

/** config.json `scriptRoots`: folders a relative `scripts/...` path in a check or try steps is looked up in (FRO2246). */
export function readScriptRoots(dataRoot) {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(dataRoot, 'config.json'), 'utf8'));
    return Array.isArray(cfg.scriptRoots) ? cfg.scriptRoots.filter(a => typeof a === 'string' && a.trim()).map(expandHome) : [];
  } catch { return []; }
}

/** FRO2437: ports served all the time from main (config.json `alwaysOnPorts`, else env CH_ALWAYS_ON_PORTS comma list, else 3100). */
export function readAlwaysOnPorts(dataRoot) {
  const ok = a => [...new Set(a.map(Number).filter(n => Number.isInteger(n) && n > 0 && n < 65536))];
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(dataRoot, 'config.json'), 'utf8'));
    if (Array.isArray(cfg.alwaysOnPorts) && ok(cfg.alwaysOnPorts).length) return ok(cfg.alwaysOnPorts);
  } catch { /* no config */ }
  const env = ok(String(process.env.CH_ALWAYS_ON_PORTS || '').split(','));
  return env.length ? env : [3100];
}

/** Path spellings a build of `branch` may sit under: the branch, slashes as - or _, and its last segment. */
function branchSlugs(branch) {
  const b = String(branch || '').trim().toLowerCase();
  if (!b) return [];
  return [...new Set([b, b.replace(/\//g, '-'), b.replace(/\//g, '_'), b.split('/').pop()])].filter(Boolean);
}

/**
 * The configured app that exists and was built last (newest mtime under Contents/MacOS), or null.
 * PRO101: with `branch`, only apps whose path names that branch count (a worktree build such as
 * `.../pro95-plan-cards/build/Agent Synth.app`); the result then has `branch`. FRO2246: `buildApp` (the build
 * the review registered for that branch) wins when it is configured and exists. With no build of the branch
 * the result is `{ app: null, branchMissing: <branch> }`: never the newest main build in its place.
 */
export function pickReviewApp(apps, branch, buildApp) {
  const slugs = branchSlugs(branch);
  const own = buildApp && (apps || []).includes(buildApp) ? pickReviewApp([buildApp]) : null;
  if (own) return slugs.length ? { ...own, branch } : own;
  if (slugs.length) {
    const named = (apps || []).filter(a => slugs.some(s => String(a).toLowerCase().includes(s)));
    const hit = pickReviewApp(named);
    if (hit) return { ...hit, branch };
    return { app: null, builtAt: null, branchMissing: branch };
  }
  let best = null;
  for (const app of apps || []) {
    const dir = path.join(app, 'Contents', 'MacOS');
    let mtime = 0;
    try {
      for (const name of fs.readdirSync(dir)) {
        const t = fs.statSync(path.join(dir, name)).mtimeMs;
        if (t > mtime) mtime = t;
      }
    } catch { continue; }
    if (mtime && (!best || mtime > best.mtime)) best = { app, mtime };
  }
  return best ? { app: best.app, builtAt: new Date(best.mtime).toISOString() } : null;
}

export function defaultLaunch(cmd, args) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, (err) => (err ? reject(err) : resolve()));
  });
}

/** FRO2246: the plain refusal when an unmerged branch has no build: it never opens main's build instead. */
export const branchMissingMessage = (branch) => `No build of branch ${branch} yet, so nothing was opened (main's build lacks the change). The review session builds it; ask for it on the card.`;

/** The full paths of running programs (macOS `ps`); [] when they cannot be listed. */
export function defaultListRunning() {
  try { return execFileSync('ps', ['-axo', 'comm='], { encoding: 'utf8' }).split('\n').map(l => l.trim()).filter(Boolean); } catch { return []; }
}

/** PRO256: another copy of `app` (same bundle name, other folder) that is already running, or null. `open` can hand it the project. */
export function otherRunningCopy(app, processes) {
  const name = path.basename(app);
  for (const p of processes) {
    const at = p.indexOf(`/${name}/Contents/MacOS/`);
    if (at < 0) continue;
    const other = `${p.slice(0, at)}/${name}`;
    if (other !== app) return other;
  }
  return null;
}

/**
 * The build Open project would use for a merged check: only builds that have its change (PRO256).
 * { app, builtAt }, { app: null, tooOld } or null when nothing is configured.
 */
export function reviewAppFor(dataRoot, apps, relPath) {
  if (!pickReviewApp(apps)) return null; // nothing built at all: nothing to narrow
  const { apps: good, tooOld } = appsWithChange(dataRoot, relPath && tidyEvidencePath(relPath), apps);
  return tooOld ? { app: null, builtAt: null, tooOld } : pickReviewApp(good);
}

/**
 * Open a saved project: `open -a <newest build> <bundle>`, or plain `open <bundle>` when no app is
 * configured or found. `launch(cmd, args)` is injectable. Throws { status } on a bad path.
 * AGE162: with a `branch` and no relPath, opens that branch's build alone (404 when no app is configured).
 * FRO2246: with a `branch` whose build is missing, opens nothing (409, `branchMissing`).
 * @returns {Promise<{ ok: true, app: string|null, builtAt: string|null }>}
 */
export async function openProject({ dataRoot, relPath, apps = [], branch, buildApp, launch = defaultLaunch, listRunning = launch === defaultLaunch ? defaultListRunning : () => [] }) {
  // AGE162: a held check with no saved project opens just the branch's build (no bundle).
  if (!relPath && !branch) throw Object.assign(new Error('path is required'), { status: 400 });
  const bundle = relPath ? resolveEvidence(dataRoot, relPath, 'project') : null;
  if (branch && !(apps || []).length && !bundle) throw Object.assign(new Error('no app build is configured (reviewProjectApps in config.json)'), { status: 404 });
  const picked = branch ? pickReviewApp(apps, branch, buildApp) : (apps || []).length ? reviewAppFor(dataRoot, apps, relPath) : null;
  if (picked?.branchMissing) throw Object.assign(new Error(branchMissingMessage(branch)), { status: 409, branchMissing: branch });
  if (picked?.tooOld) throw Object.assign(new Error(picked.tooOld), { status: 409 });
  if (!bundle && !picked) throw Object.assign(new Error('no app build is configured (reviewProjectApps in config.json)'), { status: 404 });
  const running = picked ? otherRunningCopy(picked.app, listRunning()) : null;
  await launch('open', picked ? (bundle ? ['-a', picked.app, bundle] : ['-a', picked.app]) : [bundle]);
  const out = { ok: true, app: picked ? picked.app : null, builtAt: picked ? picked.builtAt : null };
  if (picked?.branch) out.branch = picked.branch;
  if (running) out.running = running;
  return out;
}

/**
 * POST /api/open-project: { status, json } from the request's headers and raw body text.
 * Refuses a foreign Origin (403), because this launches an app.
 */
export async function handleOpenProject({ origin, host, bodyText, dataRoot, apps, launch, branchOf, listRunning }) {
  if (!originAllowed(origin, host)) return { status: 403, json: { error: 'cross-origin request refused' } };
  let body;
  try { body = JSON.parse(bodyText || '{}'); } catch { return { status: 400, json: { error: 'invalid JSON' } }; }
  const hasBranch = !!body && ((typeof body.branch === 'string' && body.branch.trim()) || (typeof body.pr === 'string' && body.pr));
  if (!body || (typeof body.path !== 'string' && !hasBranch)) return { status: 400, json: { error: 'path is required' } };
  try {
    // PRO101: an unmerged PR's branch ({ branch }, or { pr } resolved by `branchOf`) picks that branch's build.
    let branch = typeof body.branch === 'string' ? body.branch.trim() : '';
    if (!branch && typeof body.pr === 'string' && body.pr && branchOf) branch = String((await branchOf(body.pr)) || '').trim();
    // FRO2246: `buildApp` (stored on the held check) counts only when config.json lists it (pickReviewApp checks).
    const buildApp = typeof body.buildApp === 'string' ? body.buildApp : undefined;
    const out = await openProject({ dataRoot, relPath: typeof body.path === 'string' ? body.path : undefined, apps: apps ?? readReviewApps(dataRoot), branch, buildApp, launch, listRunning });
    return { status: 200, json: out };
  } catch (e) {
    return { status: e.status || 500, json: { error: e.message, ...(e.branchMissing ? { branchMissing: e.branchMissing } : {}) } };
  }
}
