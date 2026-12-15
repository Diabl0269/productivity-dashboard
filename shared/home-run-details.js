/**
 * AGE208 (pure, no fs, no DOM): what each row of How it runs shows when it opens, and which edit controls fit its type.
 *
 *   runType(kind, entry)           'job' (launchd) | 'automation' (cron, hook, ci, skill, file, inside) | 'skill' | 'service'
 *   runDetails(kind, entry)        [{ label, value }] every config fact of the row, in reading order
 *   runFiles(kind, entry)          [{ label, path }] the files behind the row (status sources, docs, skill, runner, `files`)
 *   editControls(kind, entry)      which fields the edit dialog shows: { description, schedule, runtime, service }
 *   validateServiceEdit(body)      { patch, errors } for PUT /api/home/service
 *
 * A skill has no schedule; a scheduled job (launchd) has schedule and runtime settings; a hook, CI run or other automation edits
 * only its description; a service edits its own facts (console link, account, plan, cost).
 */

export const SERVICE_EDIT_FIELDS = ['description', 'console', 'account', 'plan', 'cost'];
const CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const KIND_WORDS = { launchd: 'scheduled job (launchd)', cron: 'scheduled job (cron)', hook: 'hook', ci: 'CI workflow', skill: 'skill', file: 'file', inside: 'runs inside another job' };

export function runType(kind, entry) {
  if (kind === 'services') return 'service';
  if (entry?.kind === 'launchd') return 'job';
  if (entry?.kind === 'skill') return 'skill';
  return 'automation';
}

export function editControls(kind, entry) {
  const t = runType(kind, entry);
  return {
    type: t,
    description: true,
    schedule: t === 'job',
    runtime: t === 'job',
    service: t === 'service',
  };
}

/** The path-like values of one status source. */
function sourceFiles(s) {
  const out = [];
  const pre = s.name ? `${s.name}: ` : '';
  if (s.type === 'hook-installed') {
    out.push({ label: 'Hook script', path: s.path });
    out.push({ label: 'Settings that register it', path: s.settings || '~/.claude/settings.json' });
    if (s.logPath) out.push({ label: 'Log', path: s.logPath });
  } else if (s.type === 'file-exists') out.push({ label: 'File', path: s.path });
  else if (['json-file', 'log-tail', 'mtime'].includes(s.type)) out.push({ label: s.type === 'log-tail' ? 'Log' : s.type === 'mtime' ? 'Watched' : 'State file', path: s.path });
  return out.filter(f => f.path).map(f => ({ ...f, label: pre + f.label }));
}

export function runFiles(kind, entry) {
  const out = [];
  for (const s of entry?.status || []) out.push(...sourceFiles(s));
  const run = entry?.run;
  if (run?.skill || entry?.kind === 'launchd') out.push({ label: 'Skill', path: `.agents/skills/${run?.skill || entry.id}/SKILL.md` });
  if (run?.runner) out.push({ label: 'Runner', path: run.runner });
  if (entry?.docs && !/^https?:/i.test(entry.docs)) out.push({ label: 'How it works', path: entry.docs });
  if (Array.isArray(entry?.files)) for (const f of entry.files) if (typeof f === 'string' && f) out.push({ label: 'File', path: f });
  const seen = new Set();
  return out.filter(f => (seen.has(f.path) ? false : seen.add(f.path)));
}

/** `names`: box id -> name, to say where the row is used. */
export function runDetails(kind, entry, names = new Map()) {
  const rows = [['Type', kind === 'services' ? 'outside service' : (KIND_WORDS[entry.kind] || 'automation')], ['Id', entry.id]];
  if (kind === 'automations') {
    if (entry.group) rows.push(['Group', entry.group]);
    if (entry.trigger) rows.push(['Runs', entry.trigger]);
  }
  if (entry.usedBy?.length) rows.push(['Used by', entry.usedBy.map(id => names.get(id) || id).join(', ')]);
  if (entry.account) rows.push(['Account', entry.account]);
  if (entry.plan) rows.push(['Plan', entry.plan]);
  if (entry.cost) rows.push(['Cost', entry.cost]);
  for (const s of entry.status || []) {
    const bits = [s.label && `label ${s.label}`, s.repo && s.workflow && `${s.repo} / ${s.workflow}`, s.url, s.maxAgeMin && `late after ${s.maxAgeMin} min`, s.monitored === false && `not monitored: ${s.reason || 'no reason given'}`].filter(Boolean);
    rows.push(['Status source', `${s.name ? `${s.name}: ` : ''}${s.type}${bits.length ? ` (${bits.join(', ')})` : ''}`]);
  }
  return rows.map(([label, value]) => ({ label, value }));
}

function text(v, key, max) {
  if (typeof v !== 'string') return { error: `"${key}" should be text.` };
  const t = v.trim();
  if (t.length > max) return { error: `"${key}" is longer than ${max} characters.` };
  if (CONTROL_RE.test(t) || /[\r\n]/.test(t)) return { error: `"${key}" has characters that are not allowed.` };
  return { value: t };
}

/** Body of PUT /api/home/service (without `id`). An empty text clears console, account, plan or cost. */
export function validateServiceEdit(body) {
  const errors = [];
  const patch = {};
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { patch, errors: ['The request should be a JSON object.'] };
  const extra = Object.keys(body).filter(k => k !== 'id' && !SERVICE_EDIT_FIELDS.includes(k));
  if (extra.length) errors.push(`Unknown fields: ${extra.join(', ')}.`);
  const take = (key, max, check) => {
    if (body[key] === undefined) return;
    const r = text(body[key], key, max);
    if (r.error) { errors.push(r.error); return; }
    const c = check ? check(r.value) : null;
    if (c) errors.push(c); else patch[key] = r.value;
  };
  take('description', 500, v => (v ? null : '"description" should not be empty.'));
  take('console', 500, v => (!v || /^https:\/\/[^\s@]+$/i.test(v) ? null : '"console" should be an https:// web address with no user name in it.'));
  take('account', 120);
  take('plan', 120);
  take('cost', 300);
  if (!Object.keys(patch).length && !errors.length) errors.push('Nothing to change: send at least one field.');
  return { patch, errors };
}
