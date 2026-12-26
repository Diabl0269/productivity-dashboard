// tasks-io.js - Auto-save, file watching, markChanged

import { todayStr } from './tasks-parser.js';
import { showStatus, showSaved, showStatusAction } from './state.js';
import { serialize as serializeStore, replaceAll } from './ticket-store.js';
import { saveChangedTickets, MAX_CONFLICT_RETRIES } from './tasks-ticket-io.js';

export { MAX_CONFLICT_RETRIES };

// Late-bind imports to avoid circular deps at module evaluation time
let getState = null;
let getRenderTasks = null;
let getParseTaskMarkdown = null;

export function setIOCallbacks({ stateFn, renderFn, parseFn }) {
  getState = stateFn;
  getRenderTasks = renderFn;
  getParseTaskMarkdown = parseFn;
}

/** Why a per-ticket save could not run, in words for the NOT SAVED warning. */
function saveFailure(why) {
  if (why === 'unsupported') return 'the server has no per-ticket save; restart the dashboard server';
  if (why === 'nothing loaded') return 'the tracker has not loaded yet';
  return why;
}

/** PRO168: does this loaded tasks text still hold an archive stub (the base of a whole-tracker save)? */
export function textHasStubs(text) {
  return typeof text === 'string' && text.includes('"stub"') && (JSON.parse(text).sections || []).some(sec => (sec.tasks || []).some(t => t && t.stub === true));
}

let saveTimeout = null;
let changeSeq = 0; // bumped on every edit so a save can tell if newer edits landed mid-flight
export let lastModified = 0;
export let isSaving = false;

export function setLastModified(val) {
  lastModified = val;
}

export function markChanged(task) {
  const state = getState();
  state.hasChanges = true;
  changeSeq++;
  if (task) {
    task.updated = todayStr();
  }
  const saveBtn = document.getElementById('saveBtn');
  if (saveBtn) saveBtn.disabled = false;
  if (saveTimeout) clearTimeout(saveTimeout);
  saveTimeout = setTimeout(autoSave, 500);
}

/** Persist pending edits immediately (e.g. after project metadata save). */
export function flushAutoSave() {
  if (saveTimeout) {
    clearTimeout(saveTimeout);
    saveTimeout = null;
  }
  return autoSave();
}

/** Save now and wait for it: true once nothing is left unsaved, false when it did not get there. */
export async function saveNow(timeoutMs = 4000) {
  const state = getState();
  for (const end = Date.now() + timeoutMs; state.hasChanges && Date.now() < end;) {
    await flushAutoSave();
    if (state.hasChanges) await new Promise(resolve => setTimeout(resolve, 150));
  }
  return !state.hasChanges;
}

export async function autoSave() {
  const state = getState();
  if (!state.hasChanges) return;
  if (isSaving) {
    // An edit arrived mid-save: retry once the in-flight save finishes instead of dropping it.
    if (saveTimeout) clearTimeout(saveTimeout);
    saveTimeout = setTimeout(autoSave, 200);
    return;
  }
  isSaving = true;
  const seqAtStart = changeSeq;
  let merged = false;
  try {
    // PRO166/PRO197: over HTTP only the changed tickets are sent; there is no whole-tracker save for tickets.
    if (!state.taskFileHandle) {
      const perTicket = await saveChangedTickets(state);
      if (!perTicket.done && perTicket.why === 'conflict') { warnUnsaved(state, 'the file keeps changing underneath'); return; }
      if (!perTicket.done) throw new Error(saveFailure(perTicket.why));
      if (perTicket.merged) { merged = true; getRenderTasks()(); }
    } else {
      const content = serializeStore();
      const writable = await state.taskFileHandle.createWritable();
      await writable.write(content);
      await writable.close();
      const file = await state.taskFileHandle.getFile();
      lastModified = file.lastModified;
    }
    retryDelayMs = 2000;
    if (changeSeq === seqAtStart) {
      state.hasChanges = false;
      document.getElementById('saveBtn').disabled = true;
      showSaved(merged ? 'Saved (merged)' : 'Saved');
    } else {
      if (saveTimeout) clearTimeout(saveTimeout);
      saveTimeout = setTimeout(autoSave, 0);
    }
  } catch (e) {
    // Never fail quietly: the edits live only in this tab. Keep them flagged, say so until it works, and retry.
    warnUnsaved(state, `save failed (${e.message})`);
    scheduleRetry();
  } finally {
    isSaving = false;
  }
}

let retryDelayMs = 2000;
/** Retry a failed save with a growing pause (2s, 4s ... 30s); a save that works resets it. */
function scheduleRetry() {
  if (saveTimeout) clearTimeout(saveTimeout);
  saveTimeout = setTimeout(autoSave, retryDelayMs);
  retryDelayMs = Math.min(retryDelayMs * 2, 30000);
}

/** Edits are only in memory: say so, stay on screen until dealt with, and never offer a discarding Reload. */
function warnUnsaved(state, why) {
  state.hasChanges = true;
  document.getElementById('saveBtn').disabled = false;
  showStatusAction(`NOT SAVED: ${why}. Your edits are kept in this tab; keep it open.`, {
    actionLabel: 'Retry save',
    onAction: () => { autoSave(); },
    durationMs: 0, // 0 = stays until dismissed or the save works
  });
}

let watchInterval = null;

export async function checkForExternalChanges() {
  const state = getState();
  if (!state.taskFileHandle || state.hasChanges || isSaving) return;
  try {
    const file = await state.taskFileHandle.getFile();
    if (file.lastModified > lastModified) {
      // Re-check after await — a save may have finished mid-flight.
      if (state.hasChanges || isSaving) return;
      lastModified = file.lastModified;
      const content = await file.text();
      if (state.hasChanges || isSaving) return;
      const result = getParseTaskMarkdown()(content);
      replaceAll(result);
      getRenderTasks()();
      showStatus('Reloaded');
    }
  } catch (e) {
    console.log('Watch error:', e);
  }
}
// NOTE: getParseTaskMarkdown() is still wired via setIOCallbacks for the FS-Access
// handle path. tasks-main.js now passes loadTasksJson as parseFn.

export function startWatching() {
  if (watchInterval) clearInterval(watchInterval);
  watchInterval = setInterval(checkForExternalChanges, 1000);
}

export function stopWatching() {
  if (watchInterval) {
    clearInterval(watchInterval);
    watchInterval = null;
  }
}
