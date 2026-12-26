/**
 * BAC334: the live state of a `sync-check` alert source. Runs `python3 -I <script> --check --json` (execFile, no
 * shell, 10 s), where the script only reads and prints { "inSync": bool, "problems": [string] }. The exit code
 * alone says nothing; anything but that JSON is "unknown", never in sync and never out of sync.
 * One run per script at a time, and an answer is reused for 30 s (under the page's 60 s poll).
 */

import path from 'node:path';
import { execFile } from 'node:child_process';

export const SYNC_TIMEOUT_MS = 10000;
export const SYNC_CACHE_MS = 30000;

const cache = new Map(); // script path -> { at, value } | { running }

const unknown = why => ({ state: 'unknown', why });

function read(err, stdout) {
  if (err?.killed || err?.signal) return unknown('the check took too long and was stopped');
  if (err && typeof err.code !== 'number') return unknown(err.code === 'ENOENT' ? 'python3 was not found' : String(err.code || 'it could not be started'));
  let out;
  try { out = JSON.parse(stdout); } catch { return unknown('the check did not print its answer'); }
  if (typeof out?.inSync !== 'boolean' || !Array.isArray(out.problems) || !out.problems.every(p => typeof p === 'string')) {
    return unknown('the check printed an answer that could not be read');
  }
  return { state: out.inSync ? 'in-sync' : 'drift', why: null };
}

function run(script, timeoutMs) {
  return new Promise((resolve) => {
    try {
      execFile('python3', ['-I', script, '--check', '--json'],
        { cwd: path.dirname(script), timeout: timeoutMs, maxBuffer: 256 * 1024, windowsHide: true },
        (err, stdout) => resolve(read(err, stdout)));
    } catch (e) {
      resolve(unknown(e.code || 'it could not be started'));
    }
  });
}

/** @returns {Promise<{ state: 'in-sync'|'drift'|'unknown', why: string|null }>} never rejects */
export function syncState(script, { timeoutMs = SYNC_TIMEOUT_MS, now = Date.now } = {}) {
  const hit = cache.get(script);
  if (hit?.running) return hit.running;
  if (hit && now() - hit.at < SYNC_CACHE_MS) return Promise.resolve(hit.value);
  const running = run(script, timeoutMs).then((value) => {
    cache.set(script, { at: now(), value });
    return value;
  });
  cache.set(script, { running });
  return running;
}

export function clearSyncCache() { cache.clear(); }
