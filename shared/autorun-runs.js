/**
 * shared/autorun-runs.js (pure): how many automatic runs ended without changing anything (AGE579).
 * A run is `autorun <EPIC> [ids]`. It changed something when any of these holds:
 *   - it opened or touched a pull request, or ran git commit / git push / gh pr create|merge (helpers included)
 *   - during the run one of its tickets went to review, done, archive or backlog, or got a question for you
 *   - during the run a ticket was filed under its epic
 * A short run is not counted for being short: many close a ticket that was already shipped.
 * A decision or a move to in progress alone is not a change: that is what a run that gives up leaves.
 * Spec: docs/metrics.md "Runs that changed nothing".
 */
const MIN = 60000;
const HOUR = 60 * MIN;
/** A run is over when nothing was written for this long (the payload does not know which runs are live). */
export const QUIET_MS = 2 * HOUR;
const AFTER_MS = 5 * MIN; // a ticket write can land just after the last transcript line
const TITLE_RE = /^\W*autorun\s+((?:[A-Z]{1,5}\d+\s*)+)$/i;
const MOVED_ON = new Set(['review', 'done', 'archive', 'backlog']);

/** The ids of an automatic run (epic first), from its title and batch; [] for any other session. */
export function runIds(s) {
  const t = TITLE_RE.exec(String(s?.title || '').trim());
  if (!t) return [];
  return [...new Set([...t[1].trim().split(/\s+/), ...(s.batch || [])].map(x => x.toUpperCase()))];
}

function familyOf(ids, byId, childrenOf) {
  const out = new Set(ids);
  for (const id of out) for (const c of childrenOf.get(id) || []) out.add(c);
  return [...out].map(id => byId.get(id)).filter(Boolean);
}

function changed(s, family, fromMs, toMs) {
  if ((s.prs || []).length || s.repoWrites > 0) return true;
  const during = at => { const t = Date.parse(at); return t >= fromMs && t <= toMs; };
  return family.some(t => (t.history || []).some(e => e && during(e.at)
      && (e.event === 'created' || (e.event === 'moved' && MOVED_ON.has(e.to))))
    || (t.asks || []).some(a => a && during(a.at)));
}

/**
 * @param {{sessions: object[], byId: Map<string, object>, nowMs: number}} args sessions already cut to the window
 * @returns {{n: number, unchanged: number, noTools: number, costUSD: number, repeats: object[], recent: object[]}}
 */
export function autorunBlock({ sessions, byId, nowMs }) {
  const childrenOf = new Map();
  for (const t of byId.values()) if (t.parentId) childrenOf.set(t.parentId, [...(childrenOf.get(t.parentId) || []), t.id]);
  let n = 0;
  const idle = [];
  for (const s of sessions || []) {
    const ids = runIds(s);
    const from = Date.parse(s.start);
    const end = Date.parse(s.end);
    if (!ids.length || !(end + QUIET_MS <= nowMs)) continue;
    n += 1;
    if (changed(s, familyOf(ids, byId, childrenOf), from, end + AFTER_MS)) continue;
    const model = Object.entries(s.byModel || {}).sort((a, b) => (b[1].costUSD || 0) - (a[1].costUSD || 0))[0]?.[0] || null;
    idle.push({ session: s.sessionId, ids, start: s.start, activeMin: s.activeMin ?? null, costUSD: s.costUSD || 0, model, tools: s.toolCallsTotal || 0 });
  }
  idle.sort((a, b) => b.start.localeCompare(a.start));
  const byEpic = new Map();
  for (const r of idle) byEpic.set(r.ids[0], (byEpic.get(r.ids[0]) || 0) + 1);
  return {
    n,
    unchanged: idle.length,
    noTools: idle.filter(r => r.tools === 0).length, // never got going: an expired sign-in or a limit
    costUSD: Math.round(idle.reduce((a, r) => a + r.costUSD, 0) * 100) / 100,
    repeats: [...byEpic].filter(([, k]) => k > 1).map(([epic, runs]) => ({ epic, runs })).sort((a, b) => b.runs - a.runs),
    recent: idle.slice(0, 10),
  };
}
