// task-undo.js — Soft-delete with toast Undo (~7s)

import { markChanged } from './tasks-io.js';
import { showStatusAction } from './state.js';
import { add as addTicket, remove as removeTicket, sectionOf, list as storeList } from './ticket-store.js';

let getState = null;
let getRenderTasks = null;

/** @type {{ tasks: {task:any, sectionId:string, index:number}[], timer:any } | null} */
let pending = null;

export function setUndoCallbacks({ stateFn, renderFn }) {
  getState = stateFn;
  getRenderTasks = renderFn;
}

const UNDO_MS = 7000;

/**
 * Soft-delete one or more tasks; show Undo toast.
 * Permanent after UNDO_MS if not undone.
 */
export function softDeleteTasks(tasks) {
  if (!tasks || tasks.length === 0 || !getState) return;

  // Cancel prior pending delete (commit it)
  commitPending();

  const snapshots = [];
  for (const task of tasks) {
    const sectionId = task.taskId ? sectionOf(task.taskId) : null;
    if (!sectionId) continue;
    const index = storeList({ section: sectionId }).indexOf(task);
    if (index === -1) continue;
    snapshots.push({ task: removeTicket(task.taskId), sectionId, index });
  }

  if (snapshots.length === 0) return;

  pending = { tasks: snapshots, timer: null };
  markChanged();
  getRenderTasks && getRenderTasks()();

  const label = snapshots.length === 1
    ? `Deleted "${snapshots[0].task.title}"`
    : `Deleted ${snapshots.length} tasks`;

  pending.timer = setTimeout(() => {
    pending = null;
  }, UNDO_MS);

  showStatusAction(label, {
    actionLabel: 'Undo',
    durationMs: UNDO_MS,
    onAction: () => undoDelete(),
  });
}

export function softDeleteTask(task) {
  softDeleteTasks([task]);
}

function undoDelete() {
  if (!pending || !getState) return;
  clearTimeout(pending.timer);
  // Restore in reverse order so indices stay valid
  for (const snap of [...pending.tasks].reverse()) {
    addTicket(snap.task, { section: snap.sectionId, index: snap.index });
  }
  pending = null;
  markChanged();
  getRenderTasks && getRenderTasks()();
  showStatusAction('Restored', { durationMs: 2000 });
}

function commitPending() {
  if (!pending) return;
  clearTimeout(pending.timer);
  pending = null;
}
