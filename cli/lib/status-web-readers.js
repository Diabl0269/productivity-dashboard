/**
 * cli/lib/status-web-readers.js: the status readers that fetch a web address (see automation-status.js for the result
 * shape). Read-only GETs with a hard deadline; never a user, token or key.
 *
 *   http         (services) any answer below 400 is ok; no answer or a refused connection is failed
 *   statuspage   (PRO222) <url>/api/v2/status.json of an Atlassian-style status page: its `status.indicator` decides.
 *                A page that cannot be read is not an outage: `unread`, which readStatus answers with the last good reading
 */
import http from 'node:http';
import https from 'node:https';
import { httpUrlProblem } from '../../shared/home-config-runs.js';

// Inside readStatus's 5 s; a service starting from cold can take over 3 s.
const WEB_TIMEOUT_MS = 4500;
const MAX_STATUS_BYTES = 256 * 1024;
const STATUSPAGE_TTL_MS = 3 * 60e3;
const unknown = detail => ({ lastRun: null, ok: null, late: false, detail });

/** GET `url`: { code, ms, body } or { error }. `maxBytes` 0 drops the body; the deadline covers the whole answer. */
function get(url, { timeout, maxBytes = 0 }) {
  const started = Date.now();
  return new Promise(resolve => {
    let u;
    try { u = new URL(url); } catch { resolve({ error: 'not a valid web address' }); return; }
    const lib = u.protocol === 'https:' ? https : http;
    let timer;
    let req;
    const done = answer => { clearTimeout(timer); resolve(answer); req?.destroy(); };
    req = lib.request(u, { method: 'GET', headers: { 'User-Agent': 'task-tracker-status-check', Accept: '*/*' } }, (res) => {
      const code = res.statusCode || 0;
      if (!maxBytes) { res.resume(); done({ code, ms: Date.now() - started }); return; }
      const chunks = [];
      let size = 0;
      res.on('data', c => {
        size += c.length;
        if (size > maxBytes) done({ error: 'the answer is too large' });
        else chunks.push(c);
      });
      res.on('end', () => done({ code, ms: Date.now() - started, body: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', e => done({ error: `the answer broke off (${e.code || e.message})` }));
    });
    req.on('error', e => done({ error: `could not connect (${e.code || e.message})` }));
    timer = setTimeout(() => done({ error: `no answer within ${timeout / 1000} s` }), timeout);
    req.end();
  });
}

const deadline = timeout => Math.min(WEB_TIMEOUT_MS, Math.floor((timeout ?? WEB_TIMEOUT_MS) * 0.9));

export async function readHttp(src, { timeout } = {}) {
  const bad = httpUrlProblem(src.url);
  if (bad) return unknown(`the address ${bad}`);
  const a = await get(src.url, { timeout: deadline(timeout) });
  if (a.error) return { ...unknown(a.error), ok: false };
  return { lastRun: null, checkedAt: new Date().toISOString(), ok: a.code > 0 && a.code < 400, late: false, detail: `answered ${a.code} in ${a.ms} ms` };
}

const INDICATORS = {
  none: { ok: true, note: 'no outage reported', detail: 'provider reports no outage' },
  minor: { ok: true, note: 'minor incident reported', detail: 'provider reports a minor incident' },
  maintenance: { ok: true, note: 'maintenance reported', detail: 'provider reports maintenance' },
  major: { ok: false, detail: 'provider reports a major outage' },
  critical: { ok: false, detail: 'provider reports a critical outage' },
};

const cache = new Map();
export function clearStatuspageCache() { cache.clear(); }

export async function readStatuspage(src, { timeout, ttlMs = STATUSPAGE_TTL_MS } = {}) {
  const bad = httpUrlProblem(src.url);
  if (bad) return unknown(`the address ${bad}`);
  const url = `${src.url.replace(/\/+$/, '')}/api/v2/status.json`;
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < ttlMs) return { ...hit.value };
  const failed = why => ({ ...unknown(`the status page could not be read: ${why}`), unread: true });
  const a = await get(url, { timeout: deadline(timeout), maxBytes: MAX_STATUS_BYTES });
  if (a.error) return failed(a.error);
  if (a.code !== 200) return failed(`it answered ${a.code}`);
  let indicator;
  try { indicator = JSON.parse(a.body)?.status?.indicator; } catch { return failed('its answer is not JSON'); }
  if (!Object.hasOwn(INDICATORS, indicator)) return failed('its answer has no known status indicator');
  // checkedAt is when we asked: a page's own updated_at only moves when the provider edits it.
  const value = { lastRun: null, checkedAt: new Date().toISOString(), late: false, ...INDICATORS[indicator] };
  cache.set(url, { at: Date.now(), value });
  return { ...value };
}
