/**
 * PRO241: a line that waits on the owner never drops off a closed ticket (pure: no fs, no DOM). One rule for the
 * review gate (`unaskedLeftLines`, `embeddedNeedsTal`) and the sweep over closed tickets (`waitingLines`, shown on
 * the Home Alerts card and by `ch tasks lint`). The sweep is computed live: no job, no state, no filed tickets.
 *
 * A waiting line is carried, so never flagged, when a question holds it (one question per line) or it names the
 * command of a configured `sync-check` alert, whose Home row holds it.
 */

import { openAsks } from './asks.js';
import { sameJudgement, normalizeJudgement } from './ask-check-overlap.js';
import { isNeedsTalLine } from './proof-gate.js';

/** The sweep reads results written from this day on. */
export const SWEEP_SINCE = '2026-12-19';

const PHRASE_RE = /\b(?:tal (?:runs|pastes|decides)|waiting on tal|needs (?:tal['’]?s?|your|a(?: small)?(?: design)?) (?:call|decision))\b/i;
// "Tal: ..." at the start of a line (after an epic's "ID: ") or of a sentence.
const ADDRESSED_RE = /(?:^\s*(?:[A-Za-z]{1,8}\d+:\s*)?|[.!?]\s+)Tal\s*:/;
const MID_NEEDS_TAL_RE = /[;.,!?]\s*needs-tal\s*:/i;
const ROLLED_RE = /^([A-Za-z]{1,8}\d+):\s*/;
const IDS_RE = /\b[A-Z]{1,8}\d+\b/g;
const CLOSED = ['done', 'archive'];

export function waitsOnUser(line) {
  const s = String(line ?? '');
  return PHRASE_RE.test(s) || ADDRESSED_RE.test(s);
}

/** `tried: ...; needs-tal: ...`: only a line that STARTS with needs-tal: is held or shown, so this one is lost. */
export function embeddedNeedsTal(line) {
  return !isNeedsTalLine(line) && MID_NEEDS_TAL_RE.test(String(line ?? ''));
}

const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Does a line name `command`? The command itself, or its interpreter and script with any path in front of the
 * script's folder and file name, so "python3 scripts/x/install.py" and "python3 /home/a/repo/scripts/x/install.py"
 * are one command.
 */
function namesCommand(line, command) {
  const words = command.split(/\s+/).map(w => w.replace(/^["'`]+|["'`;]+$/g, ''));
  const at = words.findIndex(w => /\.(?:py|sh|mjs|js|rb)$/i.test(w));
  if (at < 0) return line.includes(command);
  const tail = words[at].split('/').filter(p => p && !['.', '..', '~'].includes(p)).slice(-2).join('/');
  const before = words.slice(0, at).filter(w => !w.startsWith('-')).pop()?.split('/').pop();
  const lead = before ? `(?<![\\w.-])${esc(before)}\\s+(?:-\\S+\\s+)*["'\`]?(?:[^\\s"'\`]*/)?` : '(?<![\\w.-])';
  return new RegExp(`${lead}${esc(tail)}(?![\\w/-]|\\.\\w)`).test(line);
}

const commandCarried = (line, commands) => (commands || []).some(c => c && namesCommand(String(line), c));

/** The lines left over once each question has taken one: its own twin first, then any line in order. */
function uncovered(lines, asks) {
  const spare = [...asks];
  const body = line => String(line).replace(ROLLED_RE, '').replace(/^\s*Tal\s*:\s*/, '');
  let left = [...lines];
  // The same words first, so a near twin ("the flour order" / "the yeast order") cannot take another line's question.
  for (const same of [(a, b) => normalizeJudgement(a) === normalizeJudgement(b), sameJudgement]) {
    left = left.filter((line) => {
      const i = spare.findIndex(a => same(a?.text, body(line)));
      if (i < 0) return true;
      spare.splice(i, 1);
      return false;
    });
  }
  return left.slice(spare.length);
}

/**
 * The review gate (PRO216): the `left` lines that wait on the owner with no question to carry them. `asks` are the
 * ticket's open questions plus the ones this call adds; a line naming another ticket in `openAskIds` is carried.
 */
export function unaskedLeftLines(lines, { id = '', asks = [], openAskIds = new Set(), commands = [] } = {}) {
  const waiting = (lines || []).map(String).filter(l => waitsOnUser(l) && !commandCarried(l, commands)
    && !(l.match(IDS_RE) || []).some(x => x !== id && openAskIds.has(x)));
  return uncovered(waiting, asks);
}

const mentions = (ask, id) => new RegExp(`\\b${esc(id)}\\b`).test(`${ask?.text || ''}\n${ask?.details || ''}`);

/**
 * The sweep: every line still waiting on the owner on a closed ticket, with no question that reaches him.
 * A question counts in any state, except an open one no page lists (its ticket and epic are closed).
 * @returns {Array<{ id: string, field: 'left'|'unverified', n: number, line: string }>} `n` is the line's number
 *   for `ch tasks update <id> --resolve-left / --resolve-unverified`
 */
export function waitingLines(doc, { commands = [], since = SWEEP_SINCE } = {}) {
  const rows = [];
  for (const section of doc?.sections || []) for (const task of section.tasks || []) rows.push({ task, section: section.id });
  const byId = new Map(rows.map(r => [r.task.id, r.task]));
  const listed = new Set(openAsks(doc).map(a => `${a.id}:${a.key}`));
  const asks = rows.flatMap(({ task }) => (task.asks || [])
    .filter(a => a && (a.state !== 'open' || listed.has(`${task.id}:${a.n}`)))
    .map(ask => ({ id: task.id, ask })));
  const filed = new Set(rows.filter(r => r.task.reviewOf).map(r => `${r.task.reviewOf}\n${r.task.title}`));
  const out = [];
  for (const { task, section } of rows) {
    const result = task.result;
    if (!CLOSED.includes(section) || !result || String(result.at || '') < since) continue;
    const answered = new Set((task.resolvedAsks || []).filter(r => r?.kind === 'left').map(r => r.text));
    // An epic's "<child>: <line>" copy, while the child still carries the line, is the child's.
    const copy = (field, line) => {
      const m = ROLLED_RE.exec(line);
      return !!m && m[1] !== task.id && (byId.get(m[1])?.result?.[field] || []).includes(line.slice(m[0].length));
    };
    // Named another ticket's question that was still open when the line was written: the gate let it through.
    const askedElsewhere = line => (line.match(IDS_RE) || []).some(x => x !== task.id
      && asks.some(a => a.id === x && (a.ask.state === 'open' || String(a.ask.resolvedAt || '') >= String(result.at))));
    const found = [];
    const take = (field, wanted, title) => (result[field] || []).forEach((raw, i) => {
      const line = String(raw);
      if (!wanted(line) || copy(field, line) || filed.has(`${task.id}\n${title(line)}`)) return;
      if (commandCarried(line, commands) || askedElsewhere(line) || found.some(f => f.line === line)) return;
      found.push({ id: task.id, field, n: i + 1, line });
    });
    take('left', l => !answered.has(l) && (waitsOnUser(l) || isNeedsTalLine(l)), l => l);
    take('unverified', embeddedNeedsTal, l => `Verify: ${l}`);
    if (!found.length) continue;
    const pool = asks.filter(a => a.id === task.id || mentions(a.ask, task.id)).map(a => a.ask);
    const open = uncovered(found.map(f => f.line), pool);
    out.push(...found.filter(f => open.includes(f.line)));
  }
  return out;
}

/**
 * `ch tasks update <id> --resolve-left N`: drop the Nth (1-based) Left line of a ticket's result, and every epic's
 * rolled-up "<id>: " copy of it. Returns the removed text; throws on a bad N.
 */
export function resolveLeft(doc, task, n) {
  const list = task?.result?.left || [];
  if (!Number.isInteger(n) || n < 1 || n > list.length) throw new Error(`--resolve-left N must be between 1 and ${list.length}`);
  const [gone] = list.splice(n - 1, 1);
  if (!list.length) delete task.result.left;
  dropRolledCopies(doc, task.id, 'left', [gone]);
  return gone;
}

/** Drop every epic's rolled-up "<id>: " copy of lines settled on ticket `id`, so the sweep does not show them there. */
export function dropRolledCopies(doc, id, field, lines) {
  const copies = new Set(lines.map(l => `${id}: ${l}`));
  for (const section of doc?.sections || []) {
    for (const t of section.tasks || []) {
      if (t.type !== 'epic' || !t.result?.[field]?.some(l => copies.has(l))) continue;
      t.result[field] = t.result[field].filter(l => !copies.has(l));
      if (!t.result[field].length) delete t.result[field];
    }
  }
}
