/**
 * `alerts` of home.config.json (pure): sources of things that wait for the owner, shown on the Overview's Alerts
 * card (shared/home-alerts.js builds the rows). Problems come back as plain-words lines in `errors`; a bad or
 * duplicate entry is skipped, a bad optional key is left out.
 *
 * Each source: { id, type, ... }; TYPES below is the table. "sync-check": see normSyncCheck. "reply-file"
 * (messages waiting for a reply): { id, type, path, maxAgeMin, draft }
 *   path       .json file another program writes: "~/...", absolute, or relative to the config file
 *   maxAgeMin  optional: say so when the file's last check is older than this many minutes
 *   draft      optional { label, prompt }: a button on each row that opens a Claude session with the prompt
 *   waitsOn    optional { <source key in the file>: <ticket id> }: named on the line while that place is not read
 */

import { isPlainObject, shown, str, id as checkId, unknownKeys, objList, problem } from './home-config-check.js';

const DRAFT_KEYS = ['label', 'prompt'];
export const DEFAULT_DRAFT_LABEL = 'Draft with Claude';
export const MAX_DRAFT_LABEL = 40;
export const MAX_DRAFT_PROMPT = 4000;

const goodPath = p => typeof p === 'string' && !!p.trim() && !p.includes('\0') && /\.json$/i.test(p) && !/^~(?![/\\])/.test(p);

function normDraft(a, where, errors) {
  const v = a.draft;
  if (v === undefined || v === null) return null;
  if (!isPlainObject(v)) { problem(errors, where, 'draft', 'should be an object with "prompt"', v); return null; }
  unknownKeys(v, DRAFT_KEYS, `${where} > draft`, errors);
  const prompt = str(v, 'prompt', `${where} > draft`, errors).trim();
  if (!prompt) { errors.push(`${where}: "draft" needs a "prompt", so there is no draft button.`); return null; }
  if (prompt.length > MAX_DRAFT_PROMPT) errors.push(`${where}: the draft "prompt" is longer than ${MAX_DRAFT_PROMPT} characters; the rest is cut off.`);
  const label = str(v, 'label', `${where} > draft`, errors).trim();
  return { label: label.slice(0, MAX_DRAFT_LABEL) || DEFAULT_DRAFT_LABEL, prompt: prompt.slice(0, MAX_DRAFT_PROMPT) };
}

const TICKET = /^[A-Z][A-Z0-9]{0,5}\d+$/;

/** PRO255: { <source key in the file>: <ticket that will make it readable> }, or null. */
function normWaitsOn(a, where, errors) {
  const v = a.waitsOn;
  if (v === undefined || v === null) return null;
  if (!isPlainObject(v)) { problem(errors, where, 'waitsOn', 'should be an object like { "youtube": "ABC12" }; it is ignored', v); return null; }
  const out = {};
  for (const [key, ticket] of Object.entries(v)) {
    if (typeof ticket === 'string' && TICKET.test(ticket)) out[key] = ticket;
    else problem(errors, `${where} > waitsOn`, key, 'should be a ticket id like "ABC12"; it is ignored', ticket);
  }
  return Object.keys(out).length ? out : null;
}

function normReplyFile(a, where, errors) {
  if (!goodPath(a.path)) {
    errors.push(`${where}: "path" should be a .json file ("~/...", absolute, or relative to this file), got ${shown(a.path)}; skipped.`);
    return null;
  }
  let maxAgeMin = null;
  if (a.maxAgeMin !== undefined && a.maxAgeMin !== null) {
    if (typeof a.maxAgeMin === 'number' && Number.isFinite(a.maxAgeMin) && a.maxAgeMin > 0) maxAgeMin = a.maxAgeMin;
    else problem(errors, where, 'maxAgeMin', 'should be a number of minutes above 0; it is ignored', a.maxAgeMin);
  }
  const waitsOn = normWaitsOn(a, where, errors);
  return { path: a.path, maxAgeMin, draft: normDraft(a, where, errors), ...(waitsOn ? { waitsOn } : {}) };
}

export const MAX_COMMAND = 500;
export const MAX_SYNC_LABEL = 60;

const goodScript = p => typeof p === 'string' && !!p.trim() && !p.includes('\0') && /\.py$/i.test(p) && !/^~(?![/\\])/.test(p);
// One visible line: a pasted newline would run whatever follows it.
const oneCommand = c => typeof c === 'string' && !!c.trim() && c.trim().length <= MAX_COMMAND && !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(c.trim());

/**
 * BAC334: something installed that can fall out of step with its source. The server runs `python3 -I <script>
 * --check --json` (server/home/sync-check.js), which only reads and prints { "inSync": bool, "problems": [string] }.
 *   script   .py file: "~/...", absolute, or relative to the config file
 *   command  what the owner types to fix it, shown with a Copy button; the server never runs it
 *   label    what is out of sync, in the plural ("Hooks")
 * The script is a program this file chooses, like a queue's `check.command`: no HTTP route writes `alerts`.
 */
function normSyncCheck(a, where, errors) {
  if (!goodScript(a.script)) {
    errors.push(`${where}: "script" should be a .py file ("~/...", absolute, or relative to this file), got ${shown(a.script)}; skipped.`);
    return null;
  }
  if (!oneCommand(a.command)) {
    errors.push(`${where}: "command" should be one line of at most ${MAX_COMMAND} characters, got ${shown(a.command)}; skipped.`);
    return null;
  }
  const label = str(a, 'label', where, errors).trim();
  if (!label) { errors.push(`${where}: "label" should say what is out of sync, like "Hooks"; skipped.`); return null; }
  return { script: a.script, command: a.command.trim(), label: label.slice(0, MAX_SYNC_LABEL) };
}

/** type -> { keys beyond id and type, norm(raw, where, errors) -> the source's own fields, or null to skip }. */
const TYPES = {
  'reply-file': { keys: ['path', 'maxAgeMin', 'draft', 'waitsOn'], norm: normReplyFile },
  'sync-check': { keys: ['script', 'command', 'label'], norm: normSyncCheck },
};

/** @returns {object[]} the usable alert sources */
export function normAlerts(raw, errors) {
  const seen = new Set();
  return objList(raw, 'alerts', '', errors).map((a, i) => {
    const at = `alerts[${i}]`;
    if (!isPlainObject(a)) { errors.push(`${at}: should be an object with "id", "type" and the keys of that type, got ${shown(a)}; skipped.`); return null; }
    const aid = checkId(a, at, errors);
    if (aid === null) return null;
    const where = `alert source "${aid}"`;
    if (seen.has(aid)) { errors.push(`${where}: the id is used twice; the second one is skipped.`); return null; }
    if (!Object.prototype.hasOwnProperty.call(TYPES, a.type)) {
      errors.push(`${where}: "type" should be one of ${Object.keys(TYPES).join(', ')}, got ${shown(a.type)}; skipped.`);
      return null;
    }
    const type = TYPES[a.type];
    unknownKeys(a, ['id', 'type', ...type.keys], where, errors);
    const own = type.norm(a, where, errors);
    if (!own) return null;
    seen.add(aid);
    return { id: aid, type: a.type, ...own };
  }).filter(Boolean);
}
