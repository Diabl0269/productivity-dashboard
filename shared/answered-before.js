/**
 * shared/answered-before.js — PRO209: before `ch tasks ask` or `ch tasks interpret` posts, list what Tal already
 * answered, decided or dismissed on the ticket, its epic and its lane that shares key words with the new text.
 * The command refuses until the caller has read it and passes `--not-same "<why this is a new question>"` (the same
 * escape hatch as a duplicate check, PRO90). A prose rule did not stop "I think I already said" twice on 2026-12-16.
 *
 * Pure (no fs, no DOM); used by the CLI.
 */

const STOP = new Set([
  'the', 'and', 'for', 'does', 'did', 'was', 'are', 'with', 'that', 'this', 'than', 'from', 'into', 'its', 'you', 'your', 'have', 'has',
  'should', 'would', 'could', 'which', 'what', 'when', 'where', 'then', 'there', 'their', 'them', 'will', 'can', 'not', 'but', 'use', 'used',
  'ticket', 'tickets', 'now', 'still', 'also', 'ask', 'asks', 'new', 'old', 'one', 'all',
]);

const words = (text) => new Set(String(text ?? '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/)
  .filter(w => w.length >= 4 && !STOP.has(w)));

/** Share enough key words (3 or more, and half of the smaller text's words) to be the same question. */
export function shareKeyWords(a, b) {
  const x = words(a);
  const y = words(b);
  if (x.size < 2 || y.size < 2) return false;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared++;
  return shared >= Math.min(3, x.size, y.size) && shared / Math.min(x.size, y.size) >= 0.5;
}

/** The ticket's topmost ancestor and everything under it (the epic and all its tickets). */
export function epicFamily(doc, task) {
  const all = (doc.sections || []).flatMap(sec => sec.tasks || []);
  const byId = new Map(all.map(t => [t.id, t]));
  const rootOf = (t) => { let a = t; for (const seen = new Set(); byId.has(a.parentId) && !seen.has(a.id); a = byId.get(a.parentId)) seen.add(a.id); return a.id; };
  const root = rootOf(task);
  return all.filter(t => rootOf(t) === root);
}

/** Tickets whose history counts for `task`: itself, its ancestors, their other descendants (the epic) and its lane. */
function scopeOf(doc, task) {
  const all = [];
  for (const sec of doc.sections || []) for (const t of sec.tasks || []) all.push(t);
  const byId = new Map(all.map(t => [t.id, t]));
  const chain = [];
  for (let t = task, seen = new Set(); t && !seen.has(t.id); t = byId.get(t.parentId)) { seen.add(t.id); chain.push(t); }
  const inScope = new Set(chain.map(t => t.id));
  const root = chain[chain.length - 1];
  const lane = chain.map(t => t.lane).find(Boolean);
  const under = (t) => { for (let a = t, seen = new Set(); a && !seen.has(a.id); a = byId.get(a.parentId)) { seen.add(a.id); if (a.id === root.id) return true; } return false; };
  for (const t of all) if (under(t) || (lane && t.lane === lane)) inScope.add(t.id);
  return all.filter(t => inScope.has(t.id));
}

/**
 * Earlier answers that share key words with `text` (and `details`), newest scope first: asks Tal answered, marked
 * done or dismissed, recorded decisions, and dismissed review notes. An ask a session withdrew from the CLI
 * was never judged, so it does not count; one dismissed on the dashboard does.
 * @returns {Array<{ id: string, kind: 'ask'|'decision'|'note', text: string, answer: string }>}
 */
export function answeredBefore(doc, task, text, details = '') {
  const probe = `${text ?? ''} ${details ?? ''}`;
  const out = [];
  for (const t of scopeOf(doc, task)) {
    for (const a of t.asks || []) {
      if (!a || !['answered', 'done', 'dismissed'].includes(a.state) || a.mergePr || a.withdrawn) continue;
      if (shareKeyWords(probe, `${a.text} ${a.answer || ''}`)) out.push({ id: t.id, kind: 'ask', text: a.text, answer: a.answer || a.state });
    }
    for (const d of t.decisions || []) {
      const dt = typeof d === 'string' ? d : String(d?.text || '');
      if (dt && shareKeyWords(probe, dt)) out.push({ id: t.id, kind: 'decision', text: dt, answer: '' });
    }
    for (const n of t.reviewNotes || []) {
      if (n && n.state === 'dismissed' && shareKeyWords(probe, n.text)) out.push({ id: t.id, kind: 'note', text: n.text, answer: 'dismissed' });
    }
  }
  return out;
}

/** The refusal text: each earlier answer on one line, and the way past. */
export function answeredBeforeMessage(rows) {
  const clip = (s) => { const x = String(s).replace(/\s+/g, ' ').trim(); return x.length > 140 ? `${x.slice(0, 137)}...` : x; };
  const lines = rows.slice(0, 6).map(r => `  ${r.id} ${r.kind}: ${clip(r.text)}${r.answer ? ` -> ${clip(r.answer)}` : ''}`);
  return `Tal may already have answered this (${rows.length}):\n${lines.join('\n')}\nRead it. If it settles the question, do not ask: use the answer. If this is a new question, add --not-same "<why it differs>".`;
}
