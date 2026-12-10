/**
 * API credits (pure): the Home Overview "API credits" card (AGE290). Autorun may run tickets on Anthropic Console API
 * credits under a weekly cap and per-account budgets, both in `$CH_HOME/autorun.json` under `apiMode`; the dispatcher
 * keeps a ledger of the runs it started that way (`api-mode.json` in its state folder). This file turns those into the
 * card's model and validates edits of the cap and budgets. No fs, no DOM.
 *
 * The per-run spend rule mirrors apiSpend() in the autorun dispatcher (agentsynth-suite scripts/autorun/api-mode.mjs):
 * the tracker's metrics cost of the run's session, else a reserve (unmatchedReserveUsd, default $5) that autorun counts
 * until the metrics catch up. Keep the two in step.
 */

export const DEFAULT_RESERVE_USD = 5;
export const DEFAULT_MAX_CONCURRENT = 2; // api-mode.mjs API_DEFAULTS.maxConcurrent
export const DEFAULT_WEEKLY_CAP_USD = 150; // api-mode.mjs API_DEFAULTS.apiWeeklyCapUsd
export const RUN_STATES = ['working', 'finished', 'ended']; // the ledger's per-run `status` (AGE292)
export const LIVE_MINUTES = 20; // a transcript written this recently counts as live (shared/running.js uses the same)

/** Money rounded to cents (99.89 + 100 is 199.89000000000001 in floating point). */
export const cents = n => Math.round(Number(n) * 100) / 100;

const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
const num = (v, d) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : d);

/**
 * The cap and budgets as autorun reads them. `present` is false when autorun.json has no `apiMode` (the card hides).
 * Only `accounts` entries with a name are listed (the dispatcher drops entries without a keychain service; the card
 * shows what is in the file so Tal can edit it).
 */
export function creditsConfig(autorunRaw) {
  const api = isObj(autorunRaw) && isObj(autorunRaw.apiMode) ? autorunRaw.apiMode : null;
  if (!api) return { present: false, enabled: false, capUsd: null, accounts: [], sumUsd: 0 };
  const accounts = (Array.isArray(api.accounts) ? api.accounts : [])
    .filter(a => isObj(a) && typeof a.name === 'string' && a.name)
    .map(a => ({ name: a.name, budgetUsd: cents(num(a.budgetUsd, 0)) }));
  return {
    present: true,
    enabled: api.enabled === true,
    capUsd: cents(num(api.apiWeeklyCapUsd, DEFAULT_WEEKLY_CAP_USD)),
    accounts,
    sumUsd: cents(accounts.reduce((n, a) => n + a.budgetUsd, 0)),
    reserveUsd: num(api.unmatchedReserveUsd, DEFAULT_RESERVE_USD),
    maxConcurrent: num(api.maxConcurrent, DEFAULT_MAX_CONCURRENT), // api-mode.mjs API_DEFAULTS.maxConcurrent
    requireApproval: api.requireApproval !== false, // read-only here: it is the safety gate (api-approval.mjs)
  };
}

function money(v, what) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return `${what} must be a number`;
  if (v < 0) return `${what} cannot be below 0`;
  if (v > 100000) return `${what} looks too large (over $100,000)`;
  return null;
}

/**
 * Validate an edit `{ enabled?, capUsd?, reserveUsd?, maxConcurrent?, budgets?: { <account name>: usd } }` against the current config.
 * Returns { ok: true, patch: { capUsd?, budgets } } (values in cents) or { ok: false, error }.
 */
export function validateCreditsEdit(body, cfg) {
  if (!isObj(body)) return { ok: false, error: 'Send { capUsd?, budgets? }.' };
  if (!cfg?.present) return { ok: false, error: 'autorun.json has no apiMode section, so there is no API cap to edit.' };
  const patch = { budgets: {} };
  if (body.enabled !== undefined) {
    if (typeof body.enabled !== 'boolean') return { ok: false, error: 'enabled must be true or false.' };
    patch.enabled = body.enabled;
  }
  if (body.reserveUsd !== undefined) {
    const err = money(body.reserveUsd, 'The reserve per run');
    if (err) return { ok: false, error: err };
    patch.reserveUsd = cents(body.reserveUsd);
  }
  if (body.capUsd !== undefined) {
    const err = money(body.capUsd, 'The weekly cap');
    if (err) return { ok: false, error: err };
    patch.capUsd = cents(body.capUsd);
  }
  if (body.budgets !== undefined) {
    if (!isObj(body.budgets)) return { ok: false, error: 'budgets must be { account name: dollars }.' };
    for (const [name, v] of Object.entries(body.budgets)) {
      if (!cfg.accounts.some(a => a.name === name)) return { ok: false, error: `No account named "${String(name).slice(0, 40)}" in autorun.json.` };
      const err = money(v, `The budget of ${name}`);
      if (err) return { ok: false, error: err };
      patch.budgets[name] = cents(v);
    }
  }
  if (body.maxConcurrent !== undefined) {
    if (!Number.isInteger(body.maxConcurrent) || body.maxConcurrent < 1 || body.maxConcurrent > 20) return { ok: false, error: 'API runs at once must be a whole number from 1 to 20.' };
    patch.maxConcurrent = body.maxConcurrent;
  }
  if (patch.capUsd === undefined && patch.enabled === undefined && patch.reserveUsd === undefined && patch.maxConcurrent === undefined && !Object.keys(patch.budgets).length) return { ok: false, error: 'Nothing to change.' };
  return { ok: true, patch };
}

/** New autorun.json contents: `raw` with only the switch, cap, reserve and the named budgets changed; every other key kept as it was. */
export function applyCreditsEdit(raw, patch) {
  const api = { ...raw.apiMode };
  if (patch.enabled !== undefined) api.enabled = patch.enabled;
  if (patch.reserveUsd !== undefined) api.unmatchedReserveUsd = patch.reserveUsd;
  if (patch.maxConcurrent !== undefined) api.maxConcurrent = patch.maxConcurrent;
  if (patch.capUsd !== undefined) api.apiWeeklyCapUsd = patch.capUsd;
  if (Array.isArray(api.accounts) && Object.keys(patch.budgets || {}).length) {
    api.accounts = api.accounts.map(a => (isObj(a) && Object.prototype.hasOwnProperty.call(patch.budgets, a.name) ? { ...a, budgetUsd: patch.budgets[a.name] } : a));
  }
  return { ...raw, apiMode: api };
}

/**
 * One row per run the ledger lists, newest first. A run's `state` is the ledger's `status` when it has one (working, finished,
 * ended; `live` is true only for working); an older entry without it falls back to the epic record, else the transcript's age.
 * @param {object} p
 * @param {object} p.ledger    api-mode.json: { runs: [{ id, epic, account?, name?, startedAt, sessionId?, status?: working|finished|ended, statusAt? }], ... }
 * @param {object} p.records   epic-runs.json: { <epic>: { id, sessionId, children, endedAt? } } (the dispatcher's own run records)
 * @param {object} p.batches   runs.json: { <run id>: [child ticket ids] }
 * @param {Map<string, number>} p.costs  sessionId -> costUSD from the tracker's metrics
 * @param {Map<string, number>} p.transcriptAt  sessionId -> transcript mtime (ms), for runs the records no longer hold
 */
export function creditRuns({ ledger, records = {}, batches = {}, costs = new Map(), transcriptAt = new Map(), reserveUsd = DEFAULT_RESERVE_USD, now = Date.now(), defaultAccount = null }) {
  const runs = Array.isArray(ledger?.runs) ? ledger.runs.filter(e => isObj(e) && typeof e.id === 'string') : [];
  return runs.map((e) => {
    const rec = isObj(records) && isObj(records[e.epic]) && records[e.epic].id === e.id ? records[e.epic] : null;
    const sessionId = e.sessionId || rec?.sessionId || null;
    const children = Array.isArray(batches?.[e.id]) ? batches[e.id] : Array.isArray(rec?.children) ? rec.children : [];
    const tickets = [...new Set([e.epic, ...children].filter(t => typeof t === 'string' && t))];
    let live; let endedAt = null; let liveFrom; let state;
    if (RUN_STATES.includes(e.status)) {
      // AGE292: the dispatcher writes what `claude agents --json` says each tick: busy = working, idle = finished, not listed = ended.
      state = e.status;
      live = state === 'working';
      liveFrom = 'ledger status';
      if (state === 'ended') endedAt = rec?.endedAt || (Number.isFinite(Date.parse(e.statusAt)) ? Date.parse(e.statusAt) : null);
    } else if (rec) {
      live = !rec.endedAt;
      endedAt = rec.endedAt || null;
      liveFrom = 'autorun record';
    } else {
      const at = sessionId ? transcriptAt.get(sessionId) : undefined;
      live = Number.isFinite(at) && now - at <= LIVE_MINUTES * 60e3;
      if (!live && Number.isFinite(at)) endedAt = at;
      liveFrom = Number.isFinite(at) ? 'transcript' : 'none';
    }
    if (!state) state = live ? 'working' : 'ended'; // an older ledger without status: the record / transcript rule
    const cost = sessionId ? costs.get(sessionId) : undefined;
    const counted = Number.isFinite(cost);
    return {
      id: e.id,
      epic: e.epic || null,
      tickets,
      account: e.account || defaultAccount,
      name: e.name || null,
      startedAt: Number.isFinite(e.startedAt) ? e.startedAt : null,
      sessionId,
      live,
      state,
      endedAt,
      liveFrom,
      spentUsd: cents(counted ? cost : reserveUsd),
      counted,
      attach: `claude attach ${e.id}`,
    };
  }).sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
}

/**
 * The card's whole model. `ledger` also carries what autorun last read (`weeklyCapUsd`, `at`) and the per-account
 * balance rows (`accounts: [{ name, budgetUsd, spentUsd, leftUsd, dry? }]`), written on every tick.
 */
export function creditsModel({ autorunRaw, ledger, records, batches, costs, transcriptAt, now = Date.now() }) {
  const cfg = creditsConfig(autorunRaw);
  const bal = isObj(ledger) ? ledger : {};
  const balRows = Array.isArray(bal.accounts) ? bal.accounts : [];
  const accounts = cfg.accounts.map((a) => {
    const b = balRows.find(r => isObj(r) && r.name === a.name) || {};
    return { name: a.name, budgetUsd: a.budgetUsd, spentUsd: cents(num(b.spentUsd, 0)), leftUsd: cents(num(b.leftUsd, a.budgetUsd)), dry: b.dry === true };
  });
  const runs = creditRuns({ ledger: bal, records, batches, costs, transcriptAt, reserveUsd: cfg.reserveUsd ?? DEFAULT_RESERVE_USD, now, defaultAccount: cfg.accounts.length === 1 ? cfg.accounts[0].name : null });
  const readCap = Number.isFinite(bal.weeklyCapUsd) ? cents(bal.weeklyCapUsd) : null;
  return {
    present: cfg.present,
    enabled: cfg.enabled,
    capUsd: cfg.capUsd,
    reserveUsd: cfg.reserveUsd ?? DEFAULT_RESERVE_USD,
    maxConcurrent: cfg.maxConcurrent ?? DEFAULT_MAX_CONCURRENT,
    requireApproval: cfg.requireApproval !== false,
    sumUsd: cfg.sumUsd,
    capMatchesBudgets: cfg.present && cfg.capUsd === cfg.sumUsd,
    accounts,
    spentWeekUsd: cents(num(bal.spentWeekUsd, 0)),
    weekLeftUsd: Number.isFinite(bal.weekLeftUsd) ? cents(bal.weekLeftUsd) : null,
    autorunRead: readCap === null ? null : { capUsd: readCap, at: typeof bal.at === 'string' ? bal.at : null, current: readCap === cfg.capUsd },
    runs,
    live: runs.filter(r => r.live).length,
  };
}
