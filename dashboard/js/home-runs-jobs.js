// home-runs-jobs.js (PRO187) — what the one Automations page does to a LaunchAgent: the data (GET /api/automations), the
// "job panel" (script, arguments, environment, schedule, log, delete), the Add job dialog and the in-page delete confirm.
// The form itself is automations-editor.js (shared with nothing else); the rows that use this are in home-runs-other-jobs.js
// (LaunchAgents no config entry points at) and home-runs-list.js (config rows, through `jobActions`).

import { buildEditor } from './automations-editor.js';
import { openDialog } from './home-pages-overlay.js';
import { matchAgent } from '../../shared/automation-jobs.js';

export function el(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text != null) n.textContent = text;
  return n;
}

export async function api(method, path = '', body) {
  const r = await fetch(`/api/automations${path}`, {
    method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined, cache: 'no-store',
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
  return data;
}

// ===== data: every LaunchAgent on the Mac, shared by the row groups and the dialogs =====

const store = { agents: null, caps: { harnesses: [] }, error: null, listeners: new Set(), inflight: null };

export const jobsState = () => store;
export function onJobs(fn) { store.listeners.add(fn); return () => store.listeners.delete(fn); }
export const agentFor = entry => matchAgent(entry, store.agents || []);

/** Re-read the LaunchAgents (and, once, what the CLIs offer); tells every listener. */
export function refreshJobs() {
  if (store.inflight) return store.inflight;
  store.inflight = (async () => {
    try {
      const [list, caps] = await Promise.all([
        api('GET'),
        store.caps.harnesses.length ? Promise.resolve(store.caps) : api('GET', '/capabilities').catch(() => ({ harnesses: [] })),
      ]);
      store.agents = list.automations || [];
      store.caps = caps;
      store.error = null;
    } catch (e) { store.error = e.message; if (!store.agents) store.agents = []; }
    store.inflight = null;
    for (const fn of [...store.listeners]) { try { fn(); } catch (e) { console.error('Jobs listener failed:', e); } }
  })();
  return store.inflight;
}

// ===== in-page confirm (no window.confirm): replaces `host` content with a question; Cancel is first and has focus =====

export function askConfirm(host, { message, confirmText, onConfirm, onCancel }) {
  const box = el('div', 'hrj-confirm');
  box.setAttribute('role', 'alertdialog');
  box.setAttribute('aria-label', message);
  const text = el('span', 'hrj-confirm-text', message);
  const cancel = el('button', 'hr-btn', 'Cancel');
  cancel.type = 'button';
  const go = el('button', 'hr-btn hrj-danger', confirmText);
  go.type = 'button';
  box.append(text, cancel, go);
  const done = (fn) => { box.remove(); fn?.(); };
  cancel.addEventListener('click', () => done(onCancel));
  go.addEventListener('click', async () => { go.disabled = cancel.disabled = true; try { await onConfirm(); } finally { box.remove(); } });
  box.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation(); // the dialog around it stays open
    done(onCancel);
  });
  host.appendChild(box);
  cancel.focus({ preventScroll: true });
  return box;
}

// ===== log =====

/** Show the tail of a job's log in `pre`; `which` is 'stdout' or 'stderr'. */
export async function loadLog(label, which, meta, pre) {
  try {
    const out = await api('GET', `/${encodeURIComponent(label)}/log?which=${which}`);
    meta.textContent = out.path ? `${which}: ${out.path}${out.truncated ? ' (last part)' : ''}` : 'No log path configured';
    pre.textContent = out.text || (out.missing ? '(no log file yet)' : '(empty)');
  } catch (e) { meta.textContent = which; pre.textContent = `Could not read log: ${e.message}`; }
}

export function logBox(agent) {
  const box = el('div', 'hrj-log');
  box.hidden = true;
  const meta = el('p', 'hr-fold-meta');
  const pre = el('pre', 'au-log-text');
  pre.tabIndex = 0;
  pre.setAttribute('aria-label', `Log of ${agent.label}`);
  const tabs = el('div', 'hr-fold-actions');
  const split = !!agent.stderrPath && agent.stderrPath !== agent.stdoutPath;
  for (const which of split ? ['stdout', 'stderr'] : ['stdout']) {
    const b = el('button', 'hr-btn', split ? `Show ${which}` : 'Refresh log');
    b.type = 'button';
    b.addEventListener('click', () => loadLog(agent.label, which, meta, pre));
    tabs.appendChild(b);
  }
  box.append(tabs, meta, pre);
  return { box, show: (which = 'stdout') => { box.hidden = false; return loadLog(agent.label, which, meta, pre); }, hide: () => { box.hidden = true; } };
}

// ===== run =====

export async function runJob(agent, ctx) {
  try {
    await api('POST', `/${encodeURIComponent(agent.label)}/run`, {});
    ctx.toast?.(`Running ${agent.label}…`);
  } catch (e) { ctx.toast?.(`Could not start ${agent.label}: ${e.message}`); }
  setTimeout(refreshJobs, 1200);
}

// ===== the job panel: script, arguments, environment, schedule, log, delete =====

/**
 * Build the panel for one LaunchAgent (as GET /api/automations returns it).
 * @param {object} agent
 * @param {{ ctx, onChange?: () => void, onGone?: () => void }} o
 */
export function buildJobPanel(agent, { ctx, onChange, onGone }) {
  const root = el('section', 'hrj-panel');
  root.dataset.label = agent.label;
  let current = agent;
  const paint = () => {
    root.replaceChildren();
    root.appendChild(el('p', 'hr-fold-meta', current.path));
    if (current.error) { root.appendChild(el('p', 'au-error', current.error)); }
    else {
      const editor = buildEditor(current, store.caps);
      root.appendChild(editor.node);
      const msg = el('p', 'hae-error');
      msg.setAttribute('role', 'alert');
      msg.hidden = true;
      const bar = el('div', 'hae-actions hrj-actions');
      const mk = (text, cls, fn) => { const b = el('button', cls, text); b.type = 'button'; b.addEventListener('click', fn); bar.appendChild(b); return b; };
      const save = mk('Save job', 'hp-dlg-btn hae-save', async () => {
        // Delete waits for the save: the repaint that follows it would drop an open delete confirm (PRO223).
        save.disabled = del.disabled = true; msg.hidden = true;
        try {
          const out = await api('PUT', `/${encodeURIComponent(current.label)}`, editor.collect());
          ctx.toast?.(out.reloadError ? `Saved, but launchd said: ${out.reloadError}` : 'Job saved and reloaded.');
          current = out.automation || current;
          onChange?.();
          paint();
          root.querySelector('.hrj-actions .hae-save')?.focus({ preventScroll: true });
        } catch (e) { msg.textContent = e.message; msg.hidden = false; save.disabled = del.disabled = false; }
      });
      save.setAttribute('aria-label', `Save job ${current.label}`);
      const log = logBox(current);
      mk('View log', 'hp-dlg-btn', () => log.show('stdout'));
      const del = mk('Delete job', 'hp-dlg-btn hrj-danger', () => {
        bar.hidden = true;
        askConfirm(root, {
          message: `Delete ${current.label}? This unloads it and removes its plist.`, confirmText: 'Delete job',
          onCancel: () => { bar.hidden = false; del.focus({ preventScroll: true }); },
          onConfirm: async () => {
            try { await api('DELETE', `/${encodeURIComponent(current.label)}`); ctx.toast?.(`Deleted ${current.label}.`); onChange?.(); onGone?.(); }
            catch (e) { msg.textContent = e.message; msg.hidden = false; bar.hidden = false; }
          },
        });
      });
      root.append(msg, bar, log.box);
    }
  };
  paint();
  return root;
}

/** The "Script, arguments, environment and log" section under a config row's edit dialog (launchd rows only). */
export function appendJobSection(body, entry, ctx) {
  const sec = el('section', 'hrj-section');
  sec.append(el('h3', 'hrj-h3', 'LaunchAgent: script, arguments, environment and log'));
  const note = el('p', 'hae-intro', 'This edits the job file itself and has its own Save. Saving the run settings above rewrites the job file from them.');
  sec.appendChild(note);
  const slot = el('div');
  sec.appendChild(slot);
  body.appendChild(sec);
  const show = () => {
    const agent = agentFor(entry);
    slot.replaceChildren(agent
      ? buildJobPanel(agent, { ctx, onChange: refreshJobs, onGone: () => { slot.replaceChildren(el('p', 'hr-muted', 'This job file is deleted.')); } })
      : el('p', 'hr-muted', store.agents ? 'No LaunchAgent file was found for this job on this Mac.' : 'Reading the LaunchAgents…'));
  };
  show();
  if (!store.agents) refreshJobs().then(() => { if (sec.isConnected) show(); });
  return sec;
}

// ===== Add job =====

const BLANK = () => ({ label: '', tool: '', schedule: { calendar: [], interval: null, runAtLoad: false }, arguments: [''], environment: {}, script: null });

export function openCreateJobDialog(ctx, { trigger, onCreated } = {}) {
  return openDialog({
    title: 'Add job', trigger, className: 'hae-dialog hrj-dialog',
    build(body, close) {
      const form = el('form', 'hr-edit-form hae-form');
      form.appendChild(el('p', 'hae-intro', 'Make a new LaunchAgent on this Mac. Give it a label, a schedule and the command to run (the first argument is the program).'));
      const label = el('input', 'au-input');
      label.type = 'text'; label.required = true; label.placeholder = 'local.example.my-job'; label.autocomplete = 'off'; label.spellcheck = false;
      label.setAttribute('aria-label', 'Job label');
      const labelField = el('div', 'au-field');
      labelField.append(el('label', 'au-label', 'Label'), label);
      const editor = buildEditor(BLANK(), store.caps);
      const error = el('p', 'hae-error');
      error.setAttribute('role', 'alert');
      error.hidden = true;
      const actions = el('div', 'hae-actions');
      const cancel = el('button', 'hp-dlg-btn', 'Cancel');
      cancel.type = 'button';
      cancel.addEventListener('click', () => close());
      const create = el('button', 'hp-dlg-btn hae-save', 'Create job');
      create.type = 'submit';
      actions.append(cancel, create);
      form.append(labelField, editor.node, error, actions);
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        error.hidden = true; create.disabled = true;
        try {
          const out = await api('POST', '', { ...editor.collect(), label: label.value.trim() });
          ctx.toast?.(out.loadError ? `Created ${label.value.trim()}, but launchd said: ${out.loadError}` : `Created ${label.value.trim()}.`);
          await refreshJobs();
          onCreated?.(out.automation);
          close();
        } catch (err) { error.textContent = err.message; error.hidden = false; create.disabled = false; }
      });
      body.appendChild(form);
      label.focus({ preventScroll: true });
      if (!store.caps.harnesses.length) refreshJobs();
    },
  });
}

/** The dialog of one LaunchAgent no config entry points at (and the target of every row's job settings button). */
export function openJobDialog(agent, ctx, { trigger } = {}) {
  let dlg = null;
  dlg = openDialog({
    title: `Edit ${agent.label}`, trigger, className: 'hae-dialog hrj-dialog',
    build(body, close) { body.appendChild(buildJobPanel(agent, { ctx, onChange: refreshJobs, onGone: () => close() })); },
  });
  return dlg;
}
