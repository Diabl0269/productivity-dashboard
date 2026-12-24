/**
 * cli/lib/schema.js
 * Schema definitions and validation for tasks.json documents.
 */

import {
  TASK_ID_RE,
  PREFIX_RE,
  derivePrefixFromSlug,
  normalizePrefix,
  collectKnownPrefixes,
  collectKnownPrefixesWithTasks,
  isValidTaskId,
  projectPrefix,
} from '../../shared/task-ids.js';
import {
  isProjectAncestor,
  projectPrefixConflicts,
  normalizeProjectRow,
} from '../../shared/projects.js';
import { normalizeModel } from '../../shared/model.js';
import { resultErrors, checkEvidenceErrors } from '../../shared/review.js';
import { reviewNoteErrors, freeNoteErrors, normalizeFreeNotes } from '../../shared/review-notes.js';
import { askErrors } from '../../shared/asks.js';
import { heldPrError } from '../../shared/held-pr.js';

/** Canonical section definitions (order = board column order). */
export const SECTIONS = [
  { id: 'inbox',       name: 'Inbox' },
  { id: 'backlog',     name: 'Backlog' },
  { id: 'todo',        name: 'Todo' },
  { id: 'in-progress', name: 'In Progress' },
  { id: 'review',      name: 'Ready for review' },
  { id: 'done',        name: 'Done' },
  { id: 'archive',     name: 'Archive' },
];

/** Canonical section IDs. */
export const SECTION_IDS = SECTIONS.map(s => s.id);

/** Valid priority values. */
export const PRIORITIES = ['low', 'medium', 'high'];

/** Run-plan lane: lowercase slug (a-z, digits, hyphens). */
const LANE_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** @param {unknown} value */
export function isLaneSlug(value) {
  return typeof value === 'string' && LANE_SLUG_RE.test(value);
}

/** Valid energy contexts for solo focus filtering. */
export const ENERGY_VALUES = ['deep', 'shallow', 'errands', 'creative'];


/** Max timeEntries kept per task. */
export const TIME_ENTRIES_MAX = 100;

/** Max decisions kept per task. */
export const DECISIONS_MAX = 50;

/** Empty / default meta for tasks.json. */
export function defaultMeta() {
  return {
    dailyPlan: { date: null, taskIds: [], carriedIds: [] },
    weeklyCapacityMinutes: 600,
    projects: [],
    ideas: [],
    review: { weeklyDate: null, checks: {} },
  };
}

/**
 * Normalize top-level meta object (daily plan, capacity, projects, ideas, review).
 * @param {any} meta
 * @returns {object}
 */
export function normalizeMeta(meta) {
  const base = defaultMeta();
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return base;

  const dailyPlan = meta.dailyPlan && typeof meta.dailyPlan === 'object'
    ? meta.dailyPlan
    : {};
  const date = (typeof dailyPlan.date === 'string' && DATE_RE.test(dailyPlan.date))
    ? dailyPlan.date
    : null;
  const taskIds = Array.isArray(dailyPlan.taskIds)
    ? dailyPlan.taskIds.map(id => String(id).trim()).filter(id => isValidTaskId(id, collectKnownPrefixes(meta?.projects)))
    : [];
  const carriedIds = Array.isArray(dailyPlan.carriedIds)
    ? dailyPlan.carriedIds.map(id => String(id).trim()).filter(id => isValidTaskId(id, collectKnownPrefixes(meta?.projects)))
    : [];
  const handPinnedIds = Array.isArray(dailyPlan.handPinnedIds)
    ? [...new Set(dailyPlan.handPinnedIds.map(id => String(id).trim()).filter(id => isValidTaskId(id, collectKnownPrefixes(meta?.projects))))]
    : [];

  let weeklyCapacityMinutes = base.weeklyCapacityMinutes;
  if (typeof meta.weeklyCapacityMinutes === 'number' && Number.isFinite(meta.weeklyCapacityMinutes) && meta.weeklyCapacityMinutes > 0) {
    weeklyCapacityMinutes = Math.round(meta.weeklyCapacityMinutes);
  }

  const projects = Array.isArray(meta.projects)
    ? meta.projects
      .filter(p => p && typeof p === 'object' && typeof p.id === 'string' && p.id.trim())
      .map(p => normalizeProjectRow(p))
    : [];

  const ideas = Array.isArray(meta.ideas)
    ? meta.ideas.map(i => String(i).trim()).filter(Boolean)
    : [];

  const reviewIn = meta.review && typeof meta.review === 'object' ? meta.review : {};
  const weeklyDate = (typeof reviewIn.weeklyDate === 'string' && DATE_RE.test(reviewIn.weeklyDate))
    ? reviewIn.weeklyDate
    : null;
  const checks = (reviewIn.checks && typeof reviewIn.checks === 'object' && !Array.isArray(reviewIn.checks))
    ? { ...reviewIn.checks }
    : {};
  const freeNotes = normalizeFreeNotes(meta.freeNotes);

  return {
    // handPinnedIds (epics Tal pinned by hand, PRO61) is only written once there is one
    dailyPlan: { date, taskIds, carriedIds, ...(handPinnedIds.length ? { handPinnedIds } : {}) },
    weeklyCapacityMinutes,
    projects,
    ideas,
    review: { weeklyDate, checks },
    // PRO121: notes with no ticket (shared/review-notes.js); only written once there is one
    ...(freeNotes.length ? { freeNotes } : {}),
  };
}

export function isEnergy(value) {
  return ENERGY_VALUES.includes(value);
}

export function isHttpsUrl(value) {
  if (typeof value !== 'string') return false;
  const s = value.trim();
  if (!s) return false;
  try {
    const u = new URL(s);
    return u.protocol === 'https:';
  } catch {
    return false;
  }
}

/** Default ticket-type hierarchy (order = hierarchy level, top first). */
export const DEFAULT_TICKET_TYPES = [
  { id: 'epic', name: 'Epic', color: '#8B5CF6', parentTypes: [] },
  { id: 'feature', name: 'Feature', color: '#F59E0B', parentTypes: ['epic'] },
  { id: 'task', name: 'Task', color: '#3B82F6', parentTypes: ['epic', 'feature'] },
  { id: 'bug', name: 'Bug', color: '#EF4444', parentTypes: ['epic', 'feature', 'task'] },
];

export const BUILT_IN_TICKET_TYPE_IDS = DEFAULT_TICKET_TYPES.map(t => t.id);

export function isBuiltInTicketType(typeId) {
  return BUILT_IN_TICKET_TYPE_IDS.includes(typeId);
}

/** Default type assigned when a task omits `type`. */
export const DEFAULT_TICKET_TYPE_ID = 'task';

/** Returns true if id is a valid section id. */
export function isSectionId(id) {
  return SECTION_IDS.includes(id);
}

/** Returns true if p is a valid priority. */
export function isPriority(p) {
  return PRIORITIES.includes(p);
}

/** Returns true if c is a hex color like #RRGGBB. */
export function isHexColor(c) {
  return typeof c === 'string' && COLOR_RE.test(c);
}

/** Max history entries kept per task. */
export const HISTORY_MAX = 50;

/** Max notes kept per task. */
export const NOTES_MAX = 100;

/** Valid recurrence frequencies. */
export const RECURRENCE_FREQS = ['daily', 'weekly', 'monthly'];

/** Jira-style key: PROJECT-123 */
export const JIRA_KEY_RE = /^[A-Z][A-Z0-9]+-\d+$/;

export function isJiraKey(value) {
  return typeof value === 'string' && JIRA_KEY_RE.test(value.trim().toUpperCase());
}

export function isRecurrenceFreq(freq) {
  return RECURRENCE_FREQS.includes(freq);
}

/**
 * Append a history entry to a task (mutates). Caps at HISTORY_MAX.
 * @param {any} task
 * @param {{ event: string, from?: string, to?: string, note?: string, at?: string, estimateAtStart?: {median:number,p75:number,n:number,group:string} }} entry
 */
export function appendHistory(task, entry) {
  if (!task || !entry || !entry.event) return;
  if (!Array.isArray(task.history)) task.history = [];
  const row = {
    at: entry.at || new Date().toISOString(),
    event: String(entry.event),
  };
  if (entry.from != null && entry.from !== '') row.from = String(entry.from);
  if (entry.to != null && entry.to !== '') row.to = String(entry.to);
  if (entry.note != null && entry.note !== '') row.note = String(entry.note);
  if (entry.estimateAtStart) row.estimateAtStart = entry.estimateAtStart;
  task.history.push(row);
  if (task.history.length > HISTORY_MAX) {
    task.history = task.history.slice(-HISTORY_MAX);
  }
}

/**
 * Normalize a single task in-place:
 *   - migrate legacy `note` → `description`
 *   - drop empty optional fields that should be absent
 * @param {any} task
 * @returns {any}
 */
export function normalizeTask(task) {
  if (!task || typeof task !== 'object') return task;
  if ((task.description === undefined || task.description === null || task.description === '')
      && task.note != null && task.note !== '') {
    task.description = task.note;
  }
  if ('note' in task) delete task.note;
  if (task.description === '') delete task.description;
  if (task.color === '' || task.color == null) delete task.color;
  if (task.parentId === '' || task.parentId == null) delete task.parentId;
  if (!task.type) task.type = DEFAULT_TICKET_TYPE_ID;

  if (task.dueDate === '' || task.dueDate == null) delete task.dueDate;

  if (task.startDate === '' || task.startDate == null) delete task.startDate;

  if (task.jiraKey === '' || task.jiraKey == null) delete task.jiraKey;
  else if (typeof task.jiraKey === 'string') task.jiraKey = task.jiraKey.trim().toUpperCase();

  if (task.issueUrl === '' || task.issueUrl == null) delete task.issueUrl;
  else if (typeof task.issueUrl === 'string') task.issueUrl = task.issueUrl.trim();

  if (task.project === '' || task.project == null) delete task.project;
  else if (typeof task.project === 'string') task.project = task.project.trim();

  // lane (optional run-plan lane slug); empty -> removed, invalid slug kept so validate reports it
  if (task.lane === '' || task.lane == null) delete task.lane;
  else if (typeof task.lane === 'string') {
    task.lane = task.lane.trim();
    if (task.lane === '') delete task.lane;
  }

  // autoPriority / autoRank (epics: Auto queue); empty -> removed, bad values kept so validate reports them
  if (task.autoPriority === '' || task.autoPriority == null) delete task.autoPriority;
  if (task.autoRank === '' || task.autoRank == null) delete task.autoRank;

  if (task.energy === '' || task.energy == null) delete task.energy;
  else if (typeof task.energy === 'string' && !ENERGY_VALUES.includes(task.energy)) delete task.energy;

  if (task.model === '' || task.model == null) delete task.model;
  else if (typeof task.model === 'string') task.model = normalizeModel(task.model) || undefined;
  if (task.model == null) delete task.model;
  // Legacy field — migrate to model on normalize
  if (task.modelEffort && !task.model && typeof task.modelEffort === 'string') {
    const migrated = normalizeModel(task.modelEffort);
    if (migrated) task.model = migrated;
  }
  delete task.modelEffort;

  if (task.custom != null) {
    if (typeof task.custom !== 'object' || Array.isArray(task.custom)) {
      delete task.custom;
    } else {
      const clean = {};
      for (const [k, v] of Object.entries(task.custom)) {
        if (!/^[a-z][a-z0-9-]*$/.test(k)) continue;
        if (typeof v === 'string' && v.trim()) clean[k] = v.trim();
      }
      if (Object.keys(clean).length) task.custom = clean;
      else delete task.custom;
    }
  }

  if (task.snoozeUntil === '' || task.snoozeUntil == null) delete task.snoozeUntil;

  if (Array.isArray(task.timeEntries)) {
    task.timeEntries = task.timeEntries
      .filter(e => e && typeof e === 'object' && typeof e.minutes === 'number' && e.minutes > 0)
      .map(e => {
        const row = {
          at: String(e.at || new Date().toISOString()),
          minutes: Math.round(e.minutes),
        };
        if (typeof e.note === 'string' && e.note.trim()) row.note = e.note.trim();
        return row;
      })
      .slice(-TIME_ENTRIES_MAX);
    if (task.timeEntries.length === 0) delete task.timeEntries;
  } else if (task.timeEntries != null) {
    delete task.timeEntries;
  }

  if (Array.isArray(task.decisions)) {
    task.decisions = task.decisions
      .filter(d => d && typeof d === 'object' && typeof d.text === 'string' && d.text.trim())
      .map(d => ({
        at: String(d.at || new Date().toISOString()),
        text: String(d.text).trim(),
      }))
      .slice(-DECISIONS_MAX);
    if (task.decisions.length === 0) delete task.decisions;
  } else if (task.decisions != null) {
    delete task.decisions;
  }

  if (task.blocked === false || task.blocked == null) delete task.blocked;
  if (task.waitingOn === '' || task.waitingOn == null) delete task.waitingOn;
  if (!task.blocked && task.waitingOn) {
    // waitingOn without blocked is fine; keep it
  }

  if (Array.isArray(task.labels)) {
    task.labels = task.labels
      .map(l => (typeof l === 'string' ? l.trim() : ''))
      .filter(Boolean);
    if (task.labels.length === 0) delete task.labels;
  } else if (task.labels != null) {
    delete task.labels;
  }

  if (Array.isArray(task.links)) {
    task.links = task.links
      .filter(l => l && typeof l === 'object' && typeof l.url === 'string' && l.url.trim())
      .map(l => {
        const row = { url: l.url.trim() };
        if (typeof l.label === 'string' && l.label.trim()) row.label = l.label.trim();
        return row;
      });
    if (task.links.length === 0) delete task.links;
  } else if (task.links != null) {
    delete task.links;
  }

  if (Array.isArray(task.blockedBy)) {
    task.blockedBy = [...new Set(
      task.blockedBy
        .map(id => (typeof id === 'string' ? id.trim() : ''))
        .filter(Boolean)
    )];
    if (task.blockedBy.length === 0) delete task.blockedBy;
  } else if (task.blockedBy != null) {
    delete task.blockedBy;
  }

  if (task.assignee === '' || task.assignee == null) delete task.assignee;

  if (task.estimateMinutes == null || task.estimateMinutes === '' || task.estimateMinutes === 0) {
    delete task.estimateMinutes;
  } else if (typeof task.estimateMinutes === 'number') {
    task.estimateMinutes = Math.round(task.estimateMinutes);
    if (task.estimateMinutes <= 0) delete task.estimateMinutes;
  }

  if (task.loggedMinutes == null || task.loggedMinutes === '' || task.loggedMinutes === 0) {
    delete task.loggedMinutes;
  } else if (typeof task.loggedMinutes === 'number') {
    task.loggedMinutes = Math.round(task.loggedMinutes);
    if (task.loggedMinutes <= 0) delete task.loggedMinutes;
  }

  // recurrence: { freq: daily|weekly|monthly, interval?: number >= 1 }
  if (task.recurrence != null) {
    const r = task.recurrence;
    const FREQS = new Set(['daily', 'weekly', 'monthly']);
    if (!r || typeof r !== 'object' || !FREQS.has(r.freq)) {
      delete task.recurrence;
    } else {
      const interval = r.interval == null ? 1 : Math.round(Number(r.interval));
      task.recurrence = { freq: r.freq, interval: interval > 0 ? interval : 1 };
    }
  }

  // notes: [{ at, text, images?, edited? }] — newest last, cap at NOTES_MAX
  if (Array.isArray(task.notes)) {
    task.notes = task.notes
      .filter(n => n && typeof n === 'object' && (
        (typeof n.text === 'string' && n.text.trim())
        || (Array.isArray(n.images) && n.images.some(i => typeof i === 'string' && i))))
      .map(n => {
        const row = {
          at: String(n.at || new Date().toISOString()),
          text: typeof n.text === 'string' ? n.text.trim() : '',
        };
        const images = Array.isArray(n.images) ? n.images.filter(i => typeof i === 'string' && i) : [];
        if (images.length) row.images = images;
        if (typeof n.edited === 'string' && n.edited) row.edited = n.edited;
        return row;
      })
      .slice(-NOTES_MAX);
    if (task.notes.length === 0) delete task.notes;
  } else if (task.notes != null) {
    delete task.notes;
  }

  if (Array.isArray(task.history)) {
    task.history = task.history
      .filter(h => h && typeof h === 'object' && typeof h.event === 'string' && h.event.trim())
      .map(h => {
        const row = { at: String(h.at || ''), event: String(h.event).trim() };
        if (h.from != null && h.from !== '') row.from = String(h.from);
        if (h.to != null && h.to !== '') row.to = String(h.to);
        if (h.note != null && h.note !== '') row.note = String(h.note);
        const ea = h.estimateAtStart;
        if (ea && typeof ea === 'object' && Number.isFinite(ea.median) && Number.isFinite(ea.p75)) {
          row.estimateAtStart = { median: ea.median, p75: ea.p75, n: Number(ea.n) || 0, group: String(ea.group ?? '') };
        }
        return row;
      })
      .slice(-HISTORY_MAX);
    if (task.history.length === 0) delete task.history;
  } else if (task.history != null) {
    delete task.history;
  }

  return task;
}

/**
 * Ensure all canonical sections exist (incl. inbox). Mutates doc.
 * Inserts missing sections in canonical order without reordering existing ones
 * beyond placing new ones at the correct relative position.
 * @param {any} doc
 * @returns {{ added: string[] }}
 */
export function ensureSections(doc) {
  if (!doc || typeof doc !== 'object') return { added: [] };
  if (!Array.isArray(doc.sections)) doc.sections = [];

  const byId = new Map(doc.sections.map(s => [s.id, s]));
  const added = [];
  for (const def of SECTIONS) {
    if (!byId.has(def.id)) {
      const sec = { id: def.id, name: def.name, tasks: [] };
      byId.set(def.id, sec);
      added.push(def.id);
    } else {
      const existing = byId.get(def.id);
      if (!existing.name) existing.name = def.name;
      if (!Array.isArray(existing.tasks)) existing.tasks = [];
    }
  }

  // Rebuild in canonical order, then append any unknown sections
  const ordered = [];
  for (const def of SECTIONS) {
    ordered.push(byId.get(def.id));
  }
  for (const s of doc.sections) {
    if (!SECTION_IDS.includes(s.id) && !ordered.includes(s)) ordered.push(s);
  }
  doc.sections = ordered;
  return { added };
}

/**
 * Normalize all tasks in a document (legacy note → description, etc.).
 * Also normalizes top-level meta.
 * @param {any} doc
 * @returns {any}
 */
export function normalizeTasksDoc(doc) {
  if (!doc || typeof doc !== 'object') return doc;
  if (!Array.isArray(doc.sections)) return doc;
  for (const section of doc.sections) {
    if (!Array.isArray(section?.tasks)) continue;
    for (const task of section.tasks) normalizeTask(task);
  }
  doc.meta = normalizeMeta(doc.meta);
  return doc;
}

/**
 * Normalize ticketTypes: use defaults when missing/empty, deep-clone.
 * @param {any} types
 * @returns {{id: string, name: string, color: string}[]}
 */
export function normalizeTicketTypes(types) {
  let list;
  if (!Array.isArray(types) || types.length === 0) {
    list = DEFAULT_TICKET_TYPES.map(t => ({
      ...t,
      parentTypes: [...t.parentTypes],
    }));
  } else {
    list = types.map((t, idx, all) => {
      const row = {
        id: String(t.id || ''),
        name: String(t.name || t.id || ''),
        color: String(t.color || '#888888'),
      };
      if (Array.isArray(t.parentTypes)) {
        row.parentTypes = t.parentTypes.map(id => String(id));
      } else {
        row.parentTypes = idx > 0
          ? all.slice(0, idx).map(x => String(x.id || '')).filter(Boolean)
          : [];
      }
      return row;
    });
  }
  return ensureBuiltInTicketTypes(list);
}

export function ensureBuiltInTicketTypes(types) {
  const byId = new Map((types || []).map(t => [t.id, t]));
  const builtIn = DEFAULT_TICKET_TYPES.map(def => {
    const existing = byId.get(def.id);
    if (!existing) {
      return { ...def, parentTypes: [...def.parentTypes] };
    }
    return {
      id: existing.id,
      name: existing.name || def.name,
      color: existing.color || def.color,
      parentTypes: Array.isArray(existing.parentTypes)
        ? [...existing.parentTypes]
        : [...def.parentTypes],
    };
  });
  const custom = (types || []).filter(t => !isBuiltInTicketType(t.id));
  return [...builtIn, ...custom];
}

/** Type ids a child may link under. */
export function allowedParentTypeIds(ticketTypes, childTypeId) {
  const list = normalizeTicketTypes(ticketTypes);
  const child = list.find(t => t.id === (childTypeId || DEFAULT_TICKET_TYPE_ID));
  if (!child) return [];
  const known = new Set(list.map(t => t.id));
  return (child.parentTypes || []).filter(id => known.has(id) && id !== child.id);
}

export function canLinkParentType(ticketTypes, childTypeId, parentTypeId) {
  return allowedParentTypeIds(ticketTypes, childTypeId).includes(parentTypeId);
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const COLOR_RE = /^#[0-9A-Fa-f]{6}$/;
const TYPE_ID_RE = /^[a-z][a-z0-9-]*$/;

export { TASK_ID_RE };

/**
 * Validate a tasks document (parsed JSON).
 *
 * Checks:
 *   - doc.version is a number
 *   - doc.sections is an array
 *   - each section.id is in SECTION_IDS
 *   - each task:
 *       id matches /^[A-Z][A-Z0-9]{0,5}\\d+$/ and is unique across ALL sections
 *       title is a string
 *       checked is boolean
 *       priority is in PRIORITIES
 *       created is 'YYYY-MM-DD' or null/undefined/empty (should be set — warned, not errored)
 *       updated is 'YYYY-MM-DD' or null/undefined/empty
 *       subtasks is array of {text:string, checked:boolean}
 *       checks (optional) is array of {text:string, checked:boolean, addedAt:ISO string, project?:.agsproj path, video?:.mp4 path, audio?:.wav/.mp3/.m4a/.ogg/.flac path (the first clip's when clips is set), clips?:[{label, audio}] named players, noRef?:why there is no clip to compare with, noChat?:why an AI chat check needs no saved conversation}
 *       type (optional) is a known ticket-type id (defaults to "task")
 *       parentId (optional) is a task id that exists and is not self
 *       description (optional) free-text; legacy `note` is also accepted
 *       color (optional) #RRGGBB override for the ticket
 *       dueDate (optional) YYYY-MM-DD
 *       blocked (optional) boolean
 *       waitingOn (optional) free-text person/thing
 *       labels (optional) string[]
 *       links (optional) [{label?: string, url: string}]
 *       blockedBy (optional) string[] of peer task ids
 *       reviewOf (optional) id of the ticket whose review this one came from
 *       result (optional) ship result {at, shipped[], left?[], tests?[], ci} (shared/review.js)
 *       reviewNotes (optional) [{n, at, text, kind, check?, state, filed?}] (shared/review-notes.js)
 *   - doc.ticketTypes (optional): array of {id, name, color}
 *
 * @param {any} doc
 * @returns {{valid: boolean, errors: string[], duplicateIds: string[]}}
 */
export function validateTasksDoc(doc) {
  const errors = [];
  const duplicateIds = [];

  if (!doc || typeof doc !== 'object') {
    return { valid: false, errors: ['doc must be an object'], duplicateIds: [] };
  }

  const allTasks = [];
  for (const section of doc.sections || []) {
    for (const task of section.tasks || []) allTasks.push(task);
  }
  const knownPrefixes = collectKnownPrefixesWithTasks(doc.meta?.projects, allTasks);

  // version
  if (typeof doc.version !== 'number') {
    errors.push('doc.version must be a number');
  }

  // ticketTypes (optional — missing means defaults)
  const typeIds = new Set();
  if (doc.ticketTypes !== undefined) {
    if (!Array.isArray(doc.ticketTypes)) {
      errors.push('doc.ticketTypes must be an array');
    } else if (doc.ticketTypes.length === 0) {
      errors.push('doc.ticketTypes must not be empty');
    } else {
      for (let i = 0; i < doc.ticketTypes.length; i++) {
        const tt = doc.ticketTypes[i];
        const ref = `ticketTypes[${i}]`;
        if (!tt || typeof tt !== 'object') {
          errors.push(`${ref} must be an object`);
          continue;
        }
        if (typeof tt.id !== 'string' || !TYPE_ID_RE.test(tt.id)) {
          errors.push(`${ref}.id "${tt.id}" must match /^[a-z][a-z0-9-]*$/`);
        } else if (typeIds.has(tt.id)) {
          errors.push(`${ref}.id "${tt.id}" is duplicated`);
        } else {
          typeIds.add(tt.id);
        }
        if (typeof tt.name !== 'string' || !tt.name.trim()) {
          errors.push(`${ref}.name must be a non-empty string`);
        }
        if (typeof tt.color !== 'string' || !COLOR_RE.test(tt.color)) {
          errors.push(`${ref}.color "${tt.color}" must be a hex color like #RRGGBB`);
        }
        if (tt.parentTypes !== undefined && tt.parentTypes !== null) {
          if (!Array.isArray(tt.parentTypes)) {
            errors.push(`${ref}.parentTypes must be an array`);
          } else {
            for (let pi = 0; pi < tt.parentTypes.length; pi++) {
              const pid = tt.parentTypes[pi];
              if (typeof pid !== 'string' || !TYPE_ID_RE.test(pid)) {
                errors.push(`${ref}.parentTypes[${pi}] "${pid}" must match /^[a-z][a-z0-9-]*$/`);
              } else if (pid === tt.id) {
                errors.push(`${ref}.parentTypes cannot include its own id "${pid}"`);
              }
            }
          }
        }
      }
      // normalizeTicketTypes() always injects the built-in types (ensureBuiltInTicketTypes) even
      // when the file only lists a subset — so the cross-reference check below must accept
      // built-in ids too, or every injected built-in whose parentTypes cites another injected
      // built-in absent from the raw file (e.g. "bug" -> "feature") reads as unknown.
      const normalizedTypes = normalizeTicketTypes(doc.ticketTypes);
      const knownAfterNormalize = new Set(typeIds);
      for (const t of DEFAULT_TICKET_TYPES) knownAfterNormalize.add(t.id);
      for (let i = 0; i < normalizedTypes.length; i++) {
        const tt = normalizedTypes[i];
        const ref = `ticketTypes[${i}]`;
        for (const pid of tt.parentTypes || []) {
          if (!knownAfterNormalize.has(pid)) {
            errors.push(`${ref}.parentTypes references unknown type "${pid}"`);
          }
        }
      }
    }
  } else {
    for (const t of DEFAULT_TICKET_TYPES) typeIds.add(t.id);
  }

  // sections
  if (!Array.isArray(doc.sections)) {
    errors.push('doc.sections must be an array');
    return { valid: errors.length === 0, errors, duplicateIds };
  }

  const seenIds = new Map(); // id -> first section id
  const parentRefs = []; // { ref, taskId, parentId }
  const blockedByRefs = []; // { ref, taskId, blockedById }
  const taskTypeById = new Map();

  for (let si = 0; si < doc.sections.length; si++) {
    const section = doc.sections[si];

    if (!section || typeof section !== 'object') {
      errors.push(`sections[${si}] must be an object`);
      continue;
    }

    if (!isSectionId(section.id)) {
      errors.push(`sections[${si}].id "${section.id}" is not a valid section id (${SECTION_IDS.join(', ')})`);
    }

    if (!Array.isArray(section.tasks)) {
      errors.push(`sections[${si}] (${section.id}) .tasks must be an array`);
      continue;
    }

    for (let ti = 0; ti < section.tasks.length; ti++) {
      const task = section.tasks[ti];
      const ref = `sections[${si}](${section.id}).tasks[${ti}]`;

      if (!task || typeof task !== 'object') {
        errors.push(`${ref} must be an object`);
        continue;
      }

      // id
      if (typeof task.id !== 'string' || !isValidTaskId(task.id, knownPrefixes)) {
        errors.push(`${ref}.id "${task.id}" must match /^[A-Z][A-Z0-9]{0,5}\\d+$/`);
      } else {
        if (seenIds.has(task.id)) {
          if (!duplicateIds.includes(task.id)) {
            duplicateIds.push(task.id);
          }
          errors.push(`duplicate task id ${task.id} (also in section "${seenIds.get(task.id)}")`);
        } else {
          seenIds.set(task.id, section.id);
        }
      }

      // title
      if (typeof task.title !== 'string') {
        errors.push(`${ref} (id=${task.id ?? '?'}) .title must be a string`);
      }

      // checked
      if (typeof task.checked !== 'boolean') {
        errors.push(`${ref} (id=${task.id ?? '?'}) .checked must be a boolean`);
      }

      // priority
      if (!isPriority(task.priority)) {
        errors.push(`${ref} (id=${task.id ?? '?'}) .priority "${task.priority}" must be one of ${PRIORITIES.join(', ')}`);
      }

      // created: should be set; must be valid date string if present
      if (task.created && typeof task.created === 'string' && !DATE_RE.test(task.created)) {
        errors.push(`${ref} (id=${task.id ?? '?'}) .created "${task.created}" must be YYYY-MM-DD`);
      }

      // updated: optional, but must be valid if present
      if (task.updated && typeof task.updated === 'string' && !DATE_RE.test(task.updated)) {
        errors.push(`${ref} (id=${task.id ?? '?'}) .updated "${task.updated}" must be YYYY-MM-DD or null`);
      }

      // subtasks
      if (!Array.isArray(task.subtasks)) {
        errors.push(`${ref} (id=${task.id ?? '?'}) .subtasks must be an array`);
      } else {
        for (let sti = 0; sti < task.subtasks.length; sti++) {
          const st = task.subtasks[sti];
          if (!st || typeof st !== 'object') {
            errors.push(`${ref}.subtasks[${sti}] must be an object`);
            continue;
          }
          if (typeof st.text !== 'string') {
            errors.push(`${ref}.subtasks[${sti}].text must be a string`);
          }
          if (typeof st.checked !== 'boolean') {
            errors.push(`${ref}.subtasks[${sti}].checked must be a boolean`);
          }
        }
      }

      // checks (optional tick-list, separate from subtasks)
      if (task.checks !== undefined) {
        if (!Array.isArray(task.checks)) {
          errors.push(`${ref} (id=${task.id ?? '?'}) .checks must be an array`);
        } else {
          for (let ci = 0; ci < task.checks.length; ci++) {
            const c = task.checks[ci];
            if (!c || typeof c !== 'object') {
              errors.push(`${ref}.checks[${ci}] must be an object`);
              continue;
            }
            if (typeof c.text !== 'string') errors.push(`${ref}.checks[${ci}].text must be a string`);
            if (typeof c.checked !== 'boolean') errors.push(`${ref}.checks[${ci}].checked must be a boolean`);
            if (c.addedAt !== undefined && typeof c.addedAt !== 'string') {
              errors.push(`${ref}.checks[${ci}].addedAt must be an ISO string`);
            }
            if (c.handedTo !== undefined && typeof c.handedTo !== 'string') {
              errors.push(`${ref}.checks[${ci}].handedTo must be a ticket id string`);
            }
            if (c.agentVerified !== undefined) {
              const av = c.agentVerified;
              const r = `${ref}.checks[${ci}].agentVerified`;
              if (!av || typeof av !== 'object' || Array.isArray(av)) errors.push(`${r} must be an object`);
              else {
                if (typeof av.at !== 'string' || !av.at || isNaN(Date.parse(av.at))) errors.push(`${r}.at must be an ISO string`);
                if (typeof av.by !== 'string' || !av.by) errors.push(`${r}.by must be a non-empty string`);
                if (av.result !== 'pass' && av.result !== 'fail') errors.push(`${r}.result must be "pass" or "fail"`);
                if (typeof av.note !== 'string' || !av.note.trim()) errors.push(`${r}.note must be a non-empty string`);
              }
            }
            if (c.heldPr !== undefined) {
              const e = heldPrError(c.heldPr, `${ref}.checks[${ci}].heldPr`);
              if (e) errors.push(e);
            }
            if (c.ruleOverride !== undefined && typeof c.ruleOverride !== 'string') errors.push(`${ref}.checks[${ci}].ruleOverride must be a string (why it was filed past a rule)`);
            if (c.checkedNote !== undefined && typeof c.checkedNote !== 'string') errors.push(`${ref}.checks[${ci}].checkedNote must be a string`);
            if (c.checkedAt !== undefined && typeof c.checkedAt !== 'string') errors.push(`${ref}.checks[${ci}].checkedAt must be an ISO string`);
            errors.push(...checkEvidenceErrors(c, `${ref}.checks[${ci}]`));
          }
        }
      }

      // type (optional — default "task")
      if (task.type !== undefined && task.type !== null && task.type !== '') {
        if (typeof task.type !== 'string' || !typeIds.has(task.type)) {
          const known = [...typeIds].join(', ') || '(none)';
          errors.push(`${ref} (id=${task.id ?? '?'}) .type "${task.type}" must be one of ${known}`);
        }
      }
      if (typeof task.id === 'string' && isValidTaskId(task.id, knownPrefixes)) {
        taskTypeById.set(task.id, task.type || DEFAULT_TICKET_TYPE_ID);
      }

      // parentId (optional)
      if (task.parentId !== undefined && task.parentId !== null && task.parentId !== '') {
        if (typeof task.parentId !== 'string' || !isValidTaskId(task.parentId, knownPrefixes)) {
          errors.push(`${ref} (id=${task.id ?? '?'}) .parentId "${task.parentId}" must be a valid task id`);
        } else if (task.id && task.parentId === task.id) {
          errors.push(`${ref} (id=${task.id}) .parentId cannot reference itself`);
        } else if (task.id) {
          parentRefs.push({ ref, taskId: task.id, parentId: task.parentId });
        }
      }

      // description (optional); legacy `note` accepted until migrated
      const desc = task.description !== undefined ? task.description : task.note;
      if (desc !== undefined && desc !== null && typeof desc !== 'string') {
        errors.push(`${ref} (id=${task.id ?? '?'}) .description must be a string`);
      }

      // color (optional per-ticket override)
      if (task.color !== undefined && task.color !== null && task.color !== '') {
        if (!isHexColor(task.color)) {
          errors.push(`${ref} (id=${task.id ?? '?'}) .color "${task.color}" must be a hex color like #RRGGBB`);
        }
      }

      // dueDate (optional)
      if (task.dueDate !== undefined && task.dueDate !== null && task.dueDate !== '') {
        if (typeof task.dueDate !== 'string' || !DATE_RE.test(task.dueDate)) {
          errors.push(`${ref} (id=${task.id ?? '?'}) .dueDate "${task.dueDate}" must be YYYY-MM-DD`);
        }
      }

      // startDate (optional)
      if (task.startDate !== undefined && task.startDate !== null && task.startDate !== '') {
        if (typeof task.startDate !== 'string' || !DATE_RE.test(task.startDate)) {
          errors.push(`${ref} (id=${task.id ?? '?'}) .startDate "${task.startDate}" must be YYYY-MM-DD`);
        }
      }

      // jiraKey (optional)
      if (task.jiraKey !== undefined && task.jiraKey !== null && task.jiraKey !== '') {
        if (typeof task.jiraKey !== 'string' || !JIRA_KEY_RE.test(String(task.jiraKey).trim().toUpperCase())) {
          errors.push(`${ref} (id=${task.id ?? '?'}) .jiraKey "${task.jiraKey}" must match PROJECT-123`);
        }
      }

      // issueUrl (optional HTTPS URL)
      if (task.issueUrl !== undefined && task.issueUrl !== null && task.issueUrl !== '') {
        if (typeof task.issueUrl !== 'string' || !isHttpsUrl(task.issueUrl)) {
          errors.push(`${ref} (id=${task.id ?? '?'}) .issueUrl must be an HTTPS URL`);
        }
      }

      // project (optional slug)
      if (task.project !== undefined && task.project !== null && typeof task.project !== 'string') {
        errors.push(`${ref} (id=${task.id ?? '?'}) .project must be a string`);
      }

      // lane (optional run-plan lane slug)
      if (task.lane !== undefined && task.lane !== null) {
        if (typeof task.lane !== 'string' || !isLaneSlug(task.lane)) {
          errors.push(`${ref} (id=${task.id ?? '?'}) .lane "${task.lane}" must be a slug (lowercase letters, digits, hyphens)`);
        }
      }

      // autoPriority / autoRank (optional, epics: where the epic sits in the Auto queue)
      if (task.autoPriority !== undefined && !['high', 'normal', 'low'].includes(task.autoPriority)) {
        errors.push(`${ref} (id=${task.id ?? '?'}) .autoPriority "${task.autoPriority}" must be one of high, normal, low`);
      }
      if (task.autoRank !== undefined && !(typeof task.autoRank === 'number' && Number.isFinite(task.autoRank))) {
        errors.push(`${ref} (id=${task.id ?? '?'}) .autoRank "${task.autoRank}" must be a number`);
      }

      // energy (optional)
      if (task.energy !== undefined && task.energy !== null && task.energy !== '') {
        if (!isEnergy(task.energy)) {
          errors.push(`${ref} (id=${task.id ?? '?'}) .energy "${task.energy}" must be one of ${ENERGY_VALUES.join(', ')}`);
        }
      }

      // model (optional — free-text agent model)
      if (task.model !== undefined && task.model !== null && task.model !== '') {
        if (typeof task.model !== 'string') {
          errors.push(`${ref} (id=${task.id ?? '?'}) .model must be a string`);
        }
      }

      // custom (optional — user-defined text fields)
      if (task.custom !== undefined && task.custom !== null) {
        if (typeof task.custom !== 'object' || Array.isArray(task.custom)) {
          errors.push(`${ref} (id=${task.id ?? '?'}) .custom must be an object`);
        } else {
          for (const [k, v] of Object.entries(task.custom)) {
            if (!/^[a-z][a-z0-9-]*$/.test(k)) {
              errors.push(`${ref} (id=${task.id ?? '?'}) .custom key "${k}" must be lowercase slug`);
            } else if (typeof v !== 'string') {
              errors.push(`${ref} (id=${task.id ?? '?'}) .custom.${k} must be a string`);
            }
          }
        }
      }

      // snoozeUntil (optional)
      if (task.snoozeUntil !== undefined && task.snoozeUntil !== null && task.snoozeUntil !== '') {
        if (typeof task.snoozeUntil !== 'string' || !DATE_RE.test(task.snoozeUntil)) {
          errors.push(`${ref} (id=${task.id ?? '?'}) .snoozeUntil "${task.snoozeUntil}" must be YYYY-MM-DD`);
        }
      }

      // timeEntries (optional)
      if (task.timeEntries !== undefined && task.timeEntries !== null) {
        if (!Array.isArray(task.timeEntries)) {
          errors.push(`${ref} (id=${task.id ?? '?'}) .timeEntries must be an array`);
        } else {
          for (let ei = 0; ei < task.timeEntries.length; ei++) {
            const e = task.timeEntries[ei];
            const eref = `${ref}.timeEntries[${ei}]`;
            if (!e || typeof e !== 'object') {
              errors.push(`${eref} must be an object`);
              continue;
            }
            if (typeof e.minutes !== 'number' || !Number.isFinite(e.minutes) || e.minutes <= 0) {
              errors.push(`${eref}.minutes must be a positive number`);
            }
            if (e.at !== undefined && e.at !== null && typeof e.at !== 'string') {
              errors.push(`${eref}.at must be a string`);
            }
            if (e.note !== undefined && e.note !== null && typeof e.note !== 'string') {
              errors.push(`${eref}.note must be a string`);
            }
          }
        }
      }

      // decisions (optional)
      if (task.decisions !== undefined && task.decisions !== null) {
        if (!Array.isArray(task.decisions)) {
          errors.push(`${ref} (id=${task.id ?? '?'}) .decisions must be an array`);
        } else {
          for (let di = 0; di < task.decisions.length; di++) {
            const d = task.decisions[di];
            const dref = `${ref}.decisions[${di}]`;
            if (!d || typeof d !== 'object') {
              errors.push(`${dref} must be an object`);
              continue;
            }
            if (typeof d.text !== 'string' || !d.text.trim()) {
              errors.push(`${dref}.text must be a non-empty string`);
            }
            if (d.at !== undefined && d.at !== null && typeof d.at !== 'string') {
              errors.push(`${dref}.at must be a string`);
            }
          }
        }
      }

      // blocked (optional)
      if (task.blocked !== undefined && task.blocked !== null && typeof task.blocked !== 'boolean') {
        errors.push(`${ref} (id=${task.id ?? '?'}) .blocked must be a boolean`);
      }

      // reviewOf (optional): opened while reviewing another ticket
      if (task.reviewOf !== undefined && task.reviewOf !== null && task.reviewOf !== '') {
        if (typeof task.reviewOf !== 'string' || !isValidTaskId(task.reviewOf, knownPrefixes)) {
          errors.push(`${ref} (id=${task.id ?? '?'}) .reviewOf "${task.reviewOf}" must be a valid task id`);
        } else if (task.reviewOf === task.id) {
          errors.push(`${ref} (id=${task.id}) .reviewOf cannot reference itself`);
        }
      }

      // result (optional): what shipped (shared/review.js)
      if (task.result !== undefined && task.result !== null) {
        errors.push(...resultErrors(task.result, `${ref} (id=${task.id ?? '?'})`));
      }

      // asks / resolvedAsks (optional): questions left for Tal (shared/asks.js)
      errors.push(...askErrors(task, `${ref} (id=${task.id ?? '?'})`));

      // reviewNotes (optional): notes written while reviewing (shared/review-notes.js)
      if (task.reviewNotes !== undefined && task.reviewNotes !== null) {
        errors.push(...reviewNoteErrors(task.reviewNotes, `${ref} (id=${task.id ?? '?'})`));
      }

      // waitingOn (optional)
      if (task.waitingOn !== undefined && task.waitingOn !== null && typeof task.waitingOn !== 'string') {
        errors.push(`${ref} (id=${task.id ?? '?'}) .waitingOn must be a string`);
      }

      // labels (optional)
      if (task.labels !== undefined && task.labels !== null) {
        if (!Array.isArray(task.labels)) {
          errors.push(`${ref} (id=${task.id ?? '?'}) .labels must be an array`);
        } else {
          for (let li = 0; li < task.labels.length; li++) {
            if (typeof task.labels[li] !== 'string' || !task.labels[li].trim()) {
              errors.push(`${ref} (id=${task.id ?? '?'}) .labels[${li}] must be a non-empty string`);
            }
          }
        }
      }

      // links (optional)
      if (task.links !== undefined && task.links !== null) {
        if (!Array.isArray(task.links)) {
          errors.push(`${ref} (id=${task.id ?? '?'}) .links must be an array`);
        } else {
          for (let li = 0; li < task.links.length; li++) {
            const link = task.links[li];
            const lref = `${ref}.links[${li}]`;
            if (!link || typeof link !== 'object') {
              errors.push(`${lref} must be an object`);
              continue;
            }
            if (typeof link.url !== 'string' || !link.url.trim()) {
              errors.push(`${lref}.url must be a non-empty string`);
            }
            if (link.label !== undefined && link.label !== null && typeof link.label !== 'string') {
              errors.push(`${lref}.label must be a string`);
            }
          }
        }
      }

      // blockedBy (optional peer deps)
      if (task.blockedBy !== undefined && task.blockedBy !== null) {
        if (!Array.isArray(task.blockedBy)) {
          errors.push(`${ref} (id=${task.id ?? '?'}) .blockedBy must be an array`);
        } else {
          for (let bi = 0; bi < task.blockedBy.length; bi++) {
            const depId = task.blockedBy[bi];
            if (typeof depId !== 'string' || !isValidTaskId(depId, knownPrefixes)) {
              errors.push(`${ref} (id=${task.id ?? '?'}) .blockedBy[${bi}] "${depId}" must be a valid task id`);
            } else if (task.id && depId === task.id) {
              errors.push(`${ref} (id=${task.id}) .blockedBy cannot reference itself`);
            } else if (task.id) {
              blockedByRefs.push({ ref, taskId: task.id, blockedById: depId });
            }
          }
        }
      }

      // assignee (optional free-text / slug)
      if (task.assignee !== undefined && task.assignee !== null && typeof task.assignee !== 'string') {
        errors.push(`${ref} (id=${task.id ?? '?'}) .assignee must be a string`);
      }

      // estimateMinutes (optional — integer minutes; NOT story points)
      if (task.estimateMinutes !== undefined && task.estimateMinutes !== null && task.estimateMinutes !== '') {
        if (typeof task.estimateMinutes !== 'number' || !Number.isFinite(task.estimateMinutes) || task.estimateMinutes < 0) {
          errors.push(`${ref} (id=${task.id ?? '?'}) .estimateMinutes must be a non-negative number (minutes)`);
        }
      }

      // loggedMinutes (optional — time actually spent)
      if (task.loggedMinutes !== undefined && task.loggedMinutes !== null && task.loggedMinutes !== '') {
        if (typeof task.loggedMinutes !== 'number' || !Number.isFinite(task.loggedMinutes) || task.loggedMinutes < 0) {
          errors.push(`${ref} (id=${task.id ?? '?'}) .loggedMinutes must be a non-negative number (minutes)`);
        }
      }

      // recurrence (optional)
      if (task.recurrence !== undefined && task.recurrence !== null) {
        if (typeof task.recurrence !== 'object' || Array.isArray(task.recurrence)) {
          errors.push(`${ref} (id=${task.id ?? '?'}) .recurrence must be an object`);
        } else {
          if (!isRecurrenceFreq(task.recurrence.freq)) {
            errors.push(`${ref} (id=${task.id ?? '?'}) .recurrence.freq must be one of ${RECURRENCE_FREQS.join(', ')}`);
          }
          if (task.recurrence.interval !== undefined && task.recurrence.interval !== null) {
            const iv = task.recurrence.interval;
            if (typeof iv !== 'number' || !Number.isFinite(iv) || iv < 1) {
              errors.push(`${ref} (id=${task.id ?? '?'}) .recurrence.interval must be a positive number`);
            }
          }
        }
      }

      // notes (optional discussion thread)
      if (task.notes !== undefined && task.notes !== null) {
        if (!Array.isArray(task.notes)) {
          errors.push(`${ref} (id=${task.id ?? '?'}) .notes must be an array`);
        } else {
          for (let ni = 0; ni < task.notes.length; ni++) {
            const n = task.notes[ni];
            const nref = `${ref}.notes[${ni}]`;
            if (!n || typeof n !== 'object') {
              errors.push(`${nref} must be an object`);
              continue;
            }
            const hasImages = Array.isArray(n.images) && n.images.length > 0;
            if (typeof n.text !== 'string' || (!n.text.trim() && !hasImages)) {
              errors.push(`${nref}.text must be a non-empty string (empty only when the note has images)`);
            }
            if (n.at !== undefined && n.at !== null && typeof n.at !== 'string') {
              errors.push(`${nref}.at must be a string`);
            }
            if (n.images !== undefined && (!Array.isArray(n.images) || n.images.some(i => typeof i !== 'string' || !i))) {
              errors.push(`${nref}.images must be an array of attachment paths`);
            }
            if (n.edited !== undefined && typeof n.edited !== 'string') {
              errors.push(`${nref}.edited must be an ISO string`);
            }
          }
        }
      }

      // history (optional activity log)
      if (task.history !== undefined && task.history !== null) {
        if (!Array.isArray(task.history)) {
          errors.push(`${ref} (id=${task.id ?? '?'}) .history must be an array`);
        } else {
          for (let hi = 0; hi < task.history.length; hi++) {
            const h = task.history[hi];
            const href = `${ref}.history[${hi}]`;
            if (!h || typeof h !== 'object') {
              errors.push(`${href} must be an object`);
              continue;
            }
            if (typeof h.event !== 'string' || !h.event.trim()) {
              errors.push(`${href}.event must be a non-empty string`);
            }
            if (h.at !== undefined && h.at !== null && typeof h.at !== 'string') {
              errors.push(`${href}.at must be a string`);
            }
          }
        }
      }
    }
  }

  const normalizedTicketTypes = normalizeTicketTypes(doc.ticketTypes);

  for (const { ref, taskId, parentId } of parentRefs) {
    if (!seenIds.has(parentId)) {
      errors.push(`${ref}.parentId "${parentId}" does not exist`);
      continue;
    }
    const childType = taskTypeById.get(taskId) || DEFAULT_TICKET_TYPE_ID;
    const parentType = taskTypeById.get(parentId);
    if (parentType && !canLinkParentType(normalizedTicketTypes, childType, parentType)) {
      errors.push(
        `${ref}.parentId parent type "${parentType}" is not allowed for child type "${childType}"`,
      );
    }
  }

  for (const { ref, blockedById } of blockedByRefs) {
    if (!seenIds.has(blockedById)) {
      errors.push(`${ref}.blockedBy "${blockedById}" does not exist`);
    }
  }

  // meta (optional — missing is fine; if present, shape-check lightly)
  if (doc.meta !== undefined && doc.meta !== null) {
    if (typeof doc.meta !== 'object' || Array.isArray(doc.meta)) {
      errors.push('doc.meta must be an object');
    } else {
      if (doc.meta.dailyPlan != null) {
        const dp = doc.meta.dailyPlan;
        if (typeof dp !== 'object' || Array.isArray(dp)) {
          errors.push('doc.meta.dailyPlan must be an object');
        } else {
          if (dp.date != null && dp.date !== '' && (typeof dp.date !== 'string' || !DATE_RE.test(dp.date))) {
            errors.push('doc.meta.dailyPlan.date must be YYYY-MM-DD or null');
          }
          if (dp.taskIds != null && !Array.isArray(dp.taskIds)) {
            errors.push('doc.meta.dailyPlan.taskIds must be an array');
          }
          if (dp.carriedIds != null && !Array.isArray(dp.carriedIds)) {
            errors.push('doc.meta.dailyPlan.carriedIds must be an array');
          }
        }
      }
      if (doc.meta.weeklyCapacityMinutes != null) {
        const w = doc.meta.weeklyCapacityMinutes;
        if (typeof w !== 'number' || !Number.isFinite(w) || w <= 0) {
          errors.push('doc.meta.weeklyCapacityMinutes must be a positive number');
        }
      }
      if (doc.meta.projects != null && !Array.isArray(doc.meta.projects)) {
        errors.push('doc.meta.projects must be an array');
      } else if (Array.isArray(doc.meta.projects)) {
        const seenProjectIds = new Set();
        const seenExplicitPrefixes = new Set();
        const projectRows = [];
        for (let pi = 0; pi < doc.meta.projects.length; pi++) {
          const p = doc.meta.projects[pi];
          const ref = `meta.projects[${pi}]`;
          if (!p || typeof p !== 'object') {
            errors.push(`${ref} must be an object`);
            continue;
          }
          if (typeof p.id !== 'string' || !TYPE_ID_RE.test(p.id)) {
            errors.push(`${ref}.id "${p.id}" must match /^[a-z][a-z0-9-]*$/`);
          } else if (seenProjectIds.has(p.id)) {
            errors.push(`${ref}.id "${p.id}" is duplicated`);
          } else {
            seenProjectIds.add(p.id);
          }
          if (p.parentId != null && p.parentId !== '') {
            if (typeof p.parentId !== 'string' || !TYPE_ID_RE.test(p.parentId)) {
              errors.push(`${ref}.parentId "${p.parentId}" must match /^[a-z][a-z0-9-]*$/`);
            } else if (p.parentId === p.id) {
              errors.push(`${ref}.parentId cannot reference itself`);
            }
          }
          if (p.prefix != null && p.prefix !== '' && !normalizePrefix(p.prefix)) {
            errors.push(`${ref}.prefix "${p.prefix}" must match /^[A-Z][A-Z0-9]{0,5}$/`);
          }
          const explicit = normalizePrefix(p.prefix);
          if (explicit) {
            if (seenExplicitPrefixes.has(explicit)) {
              errors.push(`${ref}.prefix "${explicit}" is duplicated`);
            } else {
              seenExplicitPrefixes.add(explicit);
            }
          }
          projectRows.push(p);
        }
        for (let pi = 0; pi < projectRows.length; pi++) {
          const p = projectRows[pi];
          const ref = `meta.projects[${pi}]`;
          if (p.parentId && !seenProjectIds.has(p.parentId)) {
            errors.push(`${ref}.parentId "${p.parentId}" does not exist`);
          }
          if (p.parentId && isProjectAncestor(doc.meta.projects, p.id, p.parentId)) {
            errors.push(`${ref}.parentId would create a cycle`);
          }
        }
        for (let ai = 0; ai < projectRows.length; ai++) {
          for (let bi = ai + 1; bi < projectRows.length; bi++) {
            const a = projectRows[ai];
            const b = projectRows[bi];
            if (projectPrefixConflicts(a, b, doc.meta.projects)) {
              errors.push(
                `meta.projects prefix "${projectPrefix(a, doc.meta.projects)}" conflicts between "${a.id}" and "${b.id}"`,
              );
            }
          }
        }
      }
      if (doc.meta.ideas != null && !Array.isArray(doc.meta.ideas)) {
        errors.push('doc.meta.ideas must be an array');
      }
      // freeNotes (optional, PRO121): notes with no ticket (shared/review-notes.js)
      if (doc.meta.freeNotes != null) errors.push(...freeNoteErrors(doc.meta.freeNotes));
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    duplicateIds,
  };
}
