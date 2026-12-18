// home-runs-other-jobs.js (PRO187) — the two row-level pieces of the one Automations page that talk to LaunchAgents:
//   buildOtherJobs(...)   the group "Other jobs on this Mac": every LaunchAgent no config entry points at, one row each with
//                         Run now, Edit, Log and Delete. It folds like its sibling groups (home-folds.js) and joins Collapse all.
//   jobActions(entry,ctx) the extra buttons in the fold of a config row that runs as a LaunchAgent: Job settings, View log, Delete.
// Rows are kept between refreshes (keyed by label) and only their text changes, so focus never jumps.

import { partitionJobs, jobStateWord } from '../../shared/automation-jobs.js';
import { makeFoldable } from './home-folds.js';
import { getRuns, onHealth } from './home-health-data.js';
import { el, jobsState, onJobs, refreshJobs, agentFor, api, askConfirm, logBox, runJob, openJobDialog } from './home-runs-jobs.js';

const GROUP_TITLE = 'Other jobs on this Mac';
const CHIP = { running: 'checking', loaded: 'ok', 'not loaded': 'off', disabled: 'off', unreadable: 'failed' };
const setText = (n, t) => { if (n.textContent !== t) n.textContent = t; };

function scriptWord(a) {
  const prog = (a.arguments || [])[0] || '';
  return [prog, ...(a.arguments || []).slice(1)].join(' ');
}

function makeJobRow(agent, ctx, { onGone }) {
  const li = el('li', 'hr-row hrj-row');
  li.dataset.id = agent.label;
  const inner = el('div', 'hr-row-in');
  const line = el('div', 'hr-row-line hrj-line');
  const chip = el('span', 'rp-chip hr-state');
  const main = el('div', 'hr-row-main');
  const name = el('span', 'hr-row-name', agent.label);
  const what = el('span', 'hr-row-what');
  main.append(name, what);
  const sched = el('span', 'hr-row-trigger');
  const btns = el('div', 'hrj-btns');
  const mk = (text, key, fn) => {
    const b = el('button', 'hr-btn', text);
    b.type = 'button';
    b.dataset.hmKey = `${key}-${agent.label}`;
    b.setAttribute('aria-label', `${text} ${agent.label}`);
    b.addEventListener('click', fn);
    btns.appendChild(b);
    return b;
  };
  let cur = agent;
  const run = mk('Run now', 'job-run', () => runJob(cur, ctx));
  const edit = mk('Edit', 'job-edit', () => openJobDialog(cur, ctx, { trigger: edit }));
  const logBtn = mk('Log', 'job-log', () => toggleLog());
  logBtn.setAttribute('aria-expanded', 'false');
  const del = mk('Delete', 'job-delete', () => {
    btns.hidden = true;
    askConfirm(line, {
      message: `Delete ${cur.label}? This unloads it and removes its plist.`, confirmText: 'Delete job',
      onCancel: () => { btns.hidden = false; del.focus({ preventScroll: true }); },
      onConfirm: async () => {
        try { await api('DELETE', `/${encodeURIComponent(cur.label)}`); ctx.toast?.(`Deleted ${cur.label}.`); onGone(cur.label); await refreshJobs(); }
        catch (e) { ctx.toast?.(`Could not delete: ${e.message}`); btns.hidden = false; }
      },
    });
  });
  line.append(chip, main, sched, btns);

  // the log opens in the same animated fold the rows use
  const body = el('div', 'hr-fold');
  body.dataset.open = 'false';
  body.inert = true;
  const bodyIn = el('div', 'hr-fold-in');
  const log = logBox(agent);
  log.box.hidden = false;
  bodyIn.appendChild(log.box);
  body.appendChild(bodyIn);
  function toggleLog() {
    const on = body.dataset.open !== 'true';
    body.dataset.open = String(on);
    body.inert = !on;
    logBtn.setAttribute('aria-expanded', String(on));
    if (on) log.show('stdout');
  }
  inner.append(line, body);
  li.appendChild(inner);

  function paint(a) {
    cur = a;
    const word = jobStateWord(a);
    chip.className = `rp-chip hr-state hr-state-${CHIP[word] || 'unknown'}`;
    setText(chip, word);
    setText(what, a.error || scriptWord(a));
    setText(sched, a.scheduleText || 'no schedule');
    run.disabled = word === 'running' || !!a.error;
  }
  paint(agent);
  return { li, paint };
}

/**
 * @param {{ after: HTMLElement, ctx: object, folds: object, onFold: () => void }} o  the group is put right after `after`
 */
export function buildOtherJobs({ after, ctx, folds, onFold }) {
  const g = el('div', 'hr-group hrj-group');
  g.hidden = true;
  const h = el('h4', 'hr-group-title', GROUP_TITLE);
  h.id = 'hrTitle-other-jobs';
  const count = el('span', 'hrj-count');
  h.appendChild(count);
  const ul = el('ul', 'hr-rows');
  ul.setAttribute('aria-labelledby', h.id);
  g.append(h, ul);
  after.after(g);
  makeFoldable(g, { label: GROUP_TITLE.toLowerCase(), set: folds, key: 'group-other-jobs', row: h, onToggle: onFold });
  const rows = new Map();

  function update() {
    const st = jobsState();
    if (!st.agents) return;
    const { others } = partitionJobs(getRuns().automations || [], st.agents);
    const seen = new Set();
    for (const a of others) {
      seen.add(a.label);
      let row = rows.get(a.label);
      if (!row) {
        row = makeJobRow(a, ctx, { onGone: (label) => { rows.get(label)?.li.remove(); rows.delete(label); g.querySelector('.hr-fold-btn')?.focus({ preventScroll: true }); } });
        rows.set(a.label, row);
      }
      row.paint(a);
      ul.appendChild(row.li);
    }
    for (const [label, row] of rows) if (!seen.has(label)) { row.li.remove(); rows.delete(label); }
    g.hidden = !others.length;
    setText(count, others.length ? ` (${others.length})` : '');
  }

  const offs = [onJobs(update), onHealth(update)];
  update();
  refreshJobs();
  return { update, refresh: refreshJobs, dispose() { offs.forEach(off => off()); g.remove(); } };
}

/** The extra actions in the fold of a config row that runs as a LaunchAgent. Returns a row of buttons, or null when it has none. */
export function jobActions(entry, ctx) {
  const row = el('div', 'hr-fold-actions hrj-job-actions');
  let log = null;
  const slot = el('div');
  const mk = (text, key, fn) => {
    const b = el('button', 'hr-btn', text);
    b.type = 'button';
    b.dataset.hmKey = `${key}-${entry.id}`;
    b.setAttribute('aria-label', `${text} of ${entry.name}`);
    b.addEventListener('click', fn);
    row.appendChild(b);
    return b;
  };
  const need = async () => {
    if (!jobsState().agents) await refreshJobs();
    const agent = agentFor(entry);
    if (!agent) ctx.toast?.(`No LaunchAgent file was found for ${entry.name} on this Mac.`);
    return agent;
  };
  const settings = mk('Job settings', 'job-settings', async () => { const a = await need(); if (a) openJobDialog(a, ctx, { trigger: settings }); });
  mk('View log', 'job-log', async () => {
    const a = await need();
    if (!a) return;
    if (!log) { log = logBox(a); slot.appendChild(log.box); }
    await log.show('stdout');
  });
  const del = mk('Delete job', 'job-delete', async () => {
    const a = await need();
    if (!a) return;
    row.hidden = true;
    askConfirm(slot, {
      message: `Delete ${a.label}? This unloads it and removes its plist; ${entry.name} stays in the config.`, confirmText: 'Delete job',
      onCancel: () => { row.hidden = false; del.focus({ preventScroll: true }); },
      onConfirm: async () => {
        try { await api('DELETE', `/${encodeURIComponent(a.label)}`); ctx.toast?.(`Deleted ${a.label}.`); await refreshJobs(); }
        catch (e) { ctx.toast?.(`Could not delete: ${e.message}`); }
        row.hidden = false;
      },
    });
  });
  const wrap = el('div', 'hrj-job-wrap');
  wrap.append(row, slot);
  return wrap;
}
