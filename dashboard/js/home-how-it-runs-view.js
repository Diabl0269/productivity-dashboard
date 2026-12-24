// home-how-it-runs-view.js (PRO122, PRO123) — the Home "Automations" view, id how-it-runs (key 5): the life of a note as a flow
// with live counts (home-lifecycle.js), then every automation and outside service with its state
// (home-runs-list.js, data from home-health-data.js), plus the lower strip's "health" item.
//
// Two modules other tickets write are loaded here if they exist, each behind one function with a fallback:
//   home-where.js         selectedEpicIds(ctx) -> Set of epic ids inside the selected place, or null
//   home-running-data.js  getRunning() / onRunning(fn) -> the live running answer (shared/running.js)

import { registerHomeView, registerStripItem, setView } from './home-state.js';
import { boxOfWhere } from '../../shared/home-config.js';
import { buildFlow } from './home-lifecycle.js';
import { buildAiPath } from './home-ai-path.js';
import { buildRuns } from './home-runs-list.js';
import { createAutomationEditor } from './home-automation-editor.js';
import { buildOtherJobs, jobActions } from './home-runs-other-jobs.js';
import { openCreateJobDialog } from './home-runs-jobs.js';
import { createFoldSet, makeFoldable } from './home-folds.js';
import { syncTicketButtons } from './ticket-id-button.js';
import { loadRuns, getRuns, onHealth, getHealth, healthLine, askProblems, takeProblemsAsk } from './home-health-data.js';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

// ===== optional modules from sibling tickets =====

let whereMod; // undefined: not tried yet; null: not in this build
let runningMod;
const optionalReady = Promise.all([
  import('./home-where.js').then(m => { whereMod = m; }, () => { whereMod = null; }),
  import('./home-running-data.js').then(m => { runningMod = m; }, () => { runningMod = null; }),
]);

/** Epic ids inside the selected place (Set), or null for everything / when the place helper is missing. */
function selectedEpicIds(ctx) {
  try { return whereMod?.selectedEpicIds?.(ctx) ?? null; } catch { return null; }
}

/** The place's epics, else the Home project's ids (home-where.js scopeIds), or null. */
function scopeIds(ctx) {
  try { return whereMod?.scopeIds?.(ctx) ?? null; } catch { return null; }
}

/** The live running answer ({ running: [...] }), or null when the running data is not available. */
function liveRunning() {
  try { return runningMod?.getRunning?.() ?? null; } catch { return null; }
}

/** Box ids of the selected place and everything inside it (for services' usedBy), or null. */
function placeBoxIds(ctx) {
  const box = boxOfWhere(ctx.config(), ctx.selection());
  if (!box) return null;
  const ids = new Set([box.id]);
  for (const a of box.areas || []) { ids.add(a.id); for (const p of a.parts || []) ids.add(p.id); }
  for (const p of box.parts || []) ids.add(p.id);
  return ids;
}

function placeNote(ctx) {
  const box = boxOfWhere(ctx.config(), ctx.selection());
  if (!box) return '';
  return selectedEpicIds(ctx) ? `Counting only work inside ${box.name}.` : `${box.name} is selected; these counts still cover the whole project.`;
}

// ===== the view =====

const mounted = new WeakMap(); // view root -> { flow, runs, offs[] }

function render(root, ctx) {
  root.classList.add('hr-view');
  const head = el('div', 'hr-head'); // not <header>: base.css makes every header sticky
  const folds = createFoldSet();
  const allBtn = el('button', 'hr-btn hr-fold-all', 'Collapse all');
  allBtn.type = 'button';
  allBtn.dataset.hmKey = 'fold-all';
  const syncAll = () => { allBtn.textContent = folds.allLabel(); };
  allBtn.addEventListener('click', () => { folds.toggleAll(); syncAll(); });
  const titleRow = el('div', 'hr-title-row');
  const addBtn = el('button', 'hr-btn hr-add-job', 'Add job');
  addBtn.type = 'button';
  addBtn.dataset.hmKey = 'add-job';
  addBtn.title = 'Make a new LaunchAgent on this Mac';
  titleRow.append(el('h2', 'hr-title', 'Automations'), addBtn, allBtn);
  head.append(titleRow);
  root.appendChild(head);
  const flowHost = el('div', 'hr-block');
  const aiHost = el('div', 'hr-block');
  const runsHost = el('div', 'hr-block hr-runs');
  root.append(flowHost, aiHost, runsHost);

  const flow = buildFlow(flowHost, ctx, {
    scope: () => ({ epicIds: scopeIds(ctx) }),
    live: liveRunning,
    placeNote: () => placeNote(ctx),
  });
  const ai = buildAiPath(aiHost, ctx);
  const runs = buildRuns(runsHost, ctx, { serviceScope: () => placeBoxIds(ctx), folds, onFold: syncAll, jobActions });
  const jobs = buildOtherJobs({ after: runs.groupsHost, ctx, folds, onFold: syncAll });
  addBtn.addEventListener('click', () => openCreateJobDialog(ctx, { trigger: addBtn }));
  // AGE196: the two blocks above fold too (title -> arrow row, the rest -> the fold).
  for (const [host, label, key] of [[flowHost, 'the life of a note', 'flow'], [aiHost, 'where an AI answer comes from', 'ai']]) {
    const wrap = host.firstElementChild;
    const titleEl = wrap?.querySelector('.hr-h3');
    if (!wrap || !titleEl) continue;
    if (titleEl.parentElement === wrap) makeFoldable(wrap, { label, set: folds, key, titleEl, onToggle: syncAll });
    else { // the title sits in a column with a legend: it gets its own row above that column
      const row = el('div', 'hr-fold-row');
      wrap.insertBefore(row, wrap.firstChild);
      row.appendChild(titleEl);
      makeFoldable(wrap, { label, set: folds, key, row, onToggle: syncAll });
    }
  }
  syncAll();
  const editor = createAutomationEditor(ctx);
  const rec = { flow, ai, runs, jobs, offs: [], editor };
  mounted.set(root, rec);

  const showProblems = () => {
    if (!takeProblemsAsk()) return;
    runs.setProblemsOnly(true);
    requestAnimationFrame(() => runsHost.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };
  rec.offs.push(onHealth(showProblems));
  showProblems();
  rec.offs.push(onHealth(() => editor.sync()));
  editor.sync();
  rec.offs.push(ctx.subscribe((e) => {
    if (e.type === 'automation' || e.type === 'config') editor.sync();
    if (e.type === 'selection') { flow.update(); runs.update(); }
    if (e.type === 'config') ai.update();
    if (e.type === 'project') loadRuns(ctx.project());
    if (e.type === 'config' && getRuns().project !== ctx.project()) loadRuns(ctx.project());
  }));
  optionalReady.then(() => {
    if (!root.isConnected) return;
    if (runningMod?.onRunning) {
      try { const off = runningMod.onRunning(() => flow.update()); if (typeof off === 'function') rec.offs.push(off); } catch { /* keep the fallback */ }
    }
    try { runningMod?.refreshRunningIfStale?.(); } catch { /* keep the fallback */ }
    flow.update();
  });
  // A step of the flow asks to show its job: hm:open with focus "job:<automation id>" (AGE199).
  const onOpen = (e) => {
    const f = e.detail?.focus;
    if (e.detail?.view !== 'how-it-runs' || typeof f !== 'string' || !f.startsWith('job:') || !root.isConnected) return;
    runs.reveal(f.slice(4));
  };
  document.addEventListener('hm:open', onOpen);
  rec.offs.push(() => document.removeEventListener('hm:open', onOpen));
  // Esc closes the open step first (before Home's own Esc clears the place).
  const onKey = (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || !root.isConnected || !root.offsetParent) return;
    if (document.querySelector('dialog[open], .modal-overlay.visible, .modal.visible')) return;
    const t = e.target;
    if (t && (t.tagName === 'INPUT' && t.type !== 'checkbox' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    if (flow.closePanel(root.contains(document.activeElement))) e.preventDefault();
  };
  document.addEventListener('keydown', onKey, true);
  rec.offs.push(() => document.removeEventListener('keydown', onKey, true));
  if (getRuns().project !== ctx.project() || getRuns().automations === null) loadRuns(ctx.project());
}

registerHomeView({
  id: 'how-it-runs',
  label: 'Automations',
  key: 5,
  render,
  update(root, ctx) {
    const rec = mounted.get(root);
    if (!rec) { root.textContent = ''; render(root, ctx); return; }
    try { runningMod?.refreshRunningIfStale?.(); } catch { /* keep the fallback */ }
    rec.flow.update();
    rec.ai.update();
    rec.runs.update();
    rec.jobs.update();
  },
  dispose(root) {
    const rec = mounted.get(root);
    if (!rec) return;
    rec.editor?.dispose();
    rec.flow.dispose();
    rec.ai.dispose();
    rec.runs.dispose();
    rec.jobs.dispose();
    rec.offs.splice(0).forEach(off => off());
    mounted.delete(root);
  },
});

// ===== lower strip: shows only while an automation or a service needs a look =====

const stripPaint = new WeakMap();

registerStripItem({
  id: 'health',
  render(root, ctx) {
    root.classList.add('hr-health');
    const btn = el('button', 'hr-health-btn');
    btn.type = 'button';
    btn.dataset.hmKey = 'strip-health';
    const dot = el('i', 'hr-health-dot');
    const text = el('span', 'hr-health-text');
    btn.append(dot, text);
    const tickets = el('span', 'hr-health-tickets');
    btn.addEventListener('click', () => { askProblems(); setView('how-it-runs'); });
    root.append(btn, tickets);
    const paint = () => {
      const h = getHealth();
      const line = healthLine(h);
      const show = !!line;
      if (show && root.hidden) { root.classList.remove('hr-health-in'); void root.offsetWidth; root.classList.add('hr-health-in'); }
      root.hidden = !show;
      root.classList.toggle('hr-health-on', show); // the strip on Lanes shows only for this (home-lanes.css)
      text.textContent = line;
      syncTicketButtons(tickets, [...new Map(h.problems.flatMap(p => p.tickets || []).map(t => [t.id, t])).values()], 'strip-ticket');
      btn.dataset.level = h.automations.failed || h.services.failed ? 'failed' : 'late';
      btn.title = h.problems.map(p => `${p.name}: ${p.reason}`).join('\n');
      btn.setAttribute('aria-label', `${line}. Open Automations, showing only problems.`);
    };
    root.hidden = true;
    stripPaint.set(root, paint);
    onHealth(paint);
    paint();
    if (getRuns().project !== ctx.project() || getRuns().automations === null) loadRuns(ctx.project());
  },
  update(root, ctx) {
    stripPaint.get(root)?.();
    if (getRuns().project !== ctx.project()) loadRuns(ctx.project());
  },
});
