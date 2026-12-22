/**
 * cli/lib/tasks-store.js
 * CRUD operations for the tasks document (tasks.json, or the split tasks.d/ layout —
 * see shared/tasks-files.js).
 *
 * Exports:
 *   load(): doc         — for a command that may save: holds the write lock until save() or exit
 *   read(): doc         — for a command that only reads: takes no lock, save() refuses it
 *   lockForSave(): void — the lock alone, for a command that loads another way
 *   save(doc): void
 *   nextId(doc): string
 *   findTask(doc, id): {task, section} | null
 *   findAll(doc, id): [{task, section}]
 *   sectionById(doc, id): {id,name,tasks} | undefined
 *   flatTasks(doc, {active}={}): [{...task, section}]
 *   todayStr(): string  — 'YYYY-MM-DD'
 */

import { dataRoot } from './io.js';
import { readTasksDoc, writeTasksDoc, acquireTasksLock, assertTasksLock, holdsTasksLock, releaseTasksLock } from '../../shared/tasks-files.js';
import { validateTasksDoc, normalizeTasksDoc } from './schema.js';
import { nextTaskId } from '../../shared/task-ids.js';

// How long a command waits for the other writers. Under the 60 s after which the cloud inbox stops a `ch` call.
const CLI_LOCK_WAIT_MS = 45_000;

/** Take the write lock until save() or exit. load() does it; only a command that reads another way calls it. */
export function lockForSave() {
  acquireTasksLock(dataRoot(), { waitMs: CLI_LOCK_WAIT_MS });
}

/**
 * Load the document to change it: normalize legacy fields, validate, return it. Holds the write lock until
 * save() (or exit), so a concurrent `ch` cannot save between our read and write.
 * Throws if the file is missing, invalid JSON, or fails schema validation.
 */
export function load() {
  // Read once before taking the lock: under it only files changed since are read again, so the others wait
  // for a fraction of the time. An error here shows again below.
  try { readTasksDoc(dataRoot()); } catch { /* reported by read() */ }
  lockForSave();
  return read();
}

/**
 * Load the document only to read it: takes no lock, and save() refuses to write it back.
 * A save writes ticket files before the index, so a read in the middle can meet a ticket that already points
 * at one the index does not list yet. A copy that fails is therefore read once more with the writers held off.
 */
export function read() {
  if (holdsTasksLock(dataRoot())) return readValid();
  try {
    return readValid();
  } catch {
    lockForSave();
    try { return readValid(); } finally { releaseTasksLock(dataRoot()); }
  }
}

function readValid() {
  const doc = normalizeTasksDoc(readTasksDoc(dataRoot()));
  const result = validateTasksDoc(doc);
  if (!result.valid) {
    throw new Error(`tasks.json validation failed:\n${result.errors.join('\n')}`);
  }
  return doc;
}

/**
 * Normalize, validate, and save doc in the layout on disk (only changed ticket files are
 * rewritten in the split layout). Throws, with nothing written, if validation fails or the write lock
 * from load() is not (or no longer) held.
 * Pretty-printed with 2-space indent (human/dashboard-facing).
 */
export function save(doc) {
  normalizeTasksDoc(doc);
  const result = validateTasksDoc(doc);
  if (!result.valid) {
    throw new Error(`tasks.json validation failed:\n${result.errors.join('\n')}`);
  }
  assertTasksLock(dataRoot());
  try {
    writeTasksDoc(dataRoot(), doc);
  } finally {
    releaseTasksLock(dataRoot());
  }
}

/**
 * Return the next available task ID string ('T1' if none exist).
 * When projectId is set, uses that project's ticket prefix from meta.projects.
 * @param {object} doc
 * @param {string|null} [projectId]
 */
export function nextId(doc, projectId = null) {
  const flat = [];
  for (const section of doc.sections) {
    for (const task of section.tasks) {
      flat.push(task);
    }
  }
  const metaProjects = doc.meta?.projects || [];
  return nextTaskId(flat, projectId, metaProjects);
}

/**
 * Find a task by id across all sections.
 * Returns {task, section} or null.
 */
export function findTask(doc, id) {
  for (const section of doc.sections) {
    for (const task of section.tasks) {
      if (task.id === id) return { task, section };
    }
  }
  return null;
}

/**
 * Find all occurrences of a task id (for duplicate detection).
 * Returns array of {task, section}.
 */
export function findAll(doc, id) {
  const results = [];
  for (const section of doc.sections) {
    for (const task of section.tasks) {
      if (task.id === id) results.push({ task, section });
    }
  }
  return results;
}

/**
 * Get a section by its id.
 * Returns the section object or undefined.
 */
export function sectionById(doc, id) {
  return doc.sections.find(s => s.id === id);
}

/**
 * Return a flat array of all tasks with their section id attached.
 * Options:
 *   active: true — exclude tasks in 'archive' or 'done', and fully-checked tasks.
 * Preserves section order, then task order within each section.
 */
export function flatTasks(doc, { active } = {}) {
  const result = [];
  for (const section of doc.sections) {
    if (active && (section.id === 'archive' || section.id === 'done')) continue;
    for (const task of section.tasks) {
      if (active && task.checked) continue;
      result.push({ ...task, section: section.id });
    }
  }
  return result;
}

/**
 * Returns today's date as 'YYYY-MM-DD'.
 */
export function todayStr() {
  const d = new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
