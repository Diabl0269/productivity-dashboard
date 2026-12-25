// tasks-json.js - Load/serialize tasks.json (JSON format) for the dashboard

import { nextCardId } from '../../shared/card-id.js';
import {
  normalizeTicketTypes,
  DEFAULT_TICKET_TYPE_ID,
  isHexColor,
} from './ticket-types.js';
import { isValidTaskId, collectKnownPrefixes } from '../../shared/task-ids.js';
import { normalizeProjectRow } from '../../shared/projects.js';

import { normalizeModel } from '../../shared/model.js';
import { NOTE_KINDS, NOTE_STATES, normalizeFreeNotes } from '../../shared/review-notes.js';
import { cleanAsks } from '../../shared/asks.js';
import { cleanHeldPr } from '../../shared/held-pr.js';
import { readCustomFromJson, serializeCustomToJson } from './custom-fields.js';

const ENERGY_VALUES = new Set(['deep', 'shallow', 'errands', 'creative']);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Prefer description; fall back to legacy note. */
function readDescription(t) {
  if (t.description != null && t.description !== '') return t.description;
  return t.note || '';
}

function readLinks(t) {
  if (!Array.isArray(t.links)) return [];
  return t.links
    .filter(l => l && typeof l.url === 'string' && l.url.trim())
    .map(l => {
      const row = { url: l.url.trim() };
      if (typeof l.label === 'string' && l.label.trim()) row.label = l.label.trim();
      return row;
    });
}

function readLabels(t) {
  if (!Array.isArray(t.labels)) return [];
  return t.labels.map(l => String(l).trim()).filter(Boolean);
}

/** Plain `{}` object (not null, not an array): the shape of a review `result`. */
function isPlainObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function readBlockedBy(t) {
  if (!Array.isArray(t.blockedBy)) return [];
  return [...new Set(t.blockedBy.map(id => String(id).trim()).filter(Boolean))];
}

function readHistory(t) {
  if (!Array.isArray(t.history)) return [];
  return t.history
    .filter(h => h && typeof h === 'object' && typeof h.event === 'string')
    .map(h => {
      const row = { at: h.at || '', event: h.event };
      if (h.from != null && h.from !== '') row.from = String(h.from);
      if (h.to != null && h.to !== '') row.to = String(h.to);
      if (h.note != null && h.note !== '') row.note = String(h.note);
      // The start estimate `ch tasks move` records: a dashboard save must not drop it (PRO80).
      if (h.estimateAtStart && typeof h.estimateAtStart === 'object') row.estimateAtStart = h.estimateAtStart;
      return row;
    });
}

function readNotes(t) {
  if (!Array.isArray(t.notes)) return [];
  return t.notes
    .map(n => {
      if (!n || typeof n !== 'object') return null;
      const text = typeof n.text === 'string' ? n.text.trim() : '';
      const images = Array.isArray(n.images) ? n.images.filter(i => typeof i === 'string' && i) : [];
      if (!text && !images.length) return null;
      const row = { at: String(n.at || ''), text };
      if (images.length) row.images = images;
      if (typeof n.edited === 'string' && n.edited) row.edited = n.edited;
      return row;
    })
    .filter(Boolean);
}

function readTimeEntries(t) {
  if (!Array.isArray(t.timeEntries)) return [];
  return t.timeEntries
    .filter(e => e && typeof e === 'object' && typeof e.minutes === 'number' && e.minutes > 0)
    .map(e => {
      const row = { at: String(e.at || ''), minutes: Math.round(e.minutes) };
      if (typeof e.note === 'string' && e.note.trim()) row.note = e.note.trim();
      return row;
    })
    .slice(-100);
}

function readDecisions(t) {
  if (!Array.isArray(t.decisions)) return [];
  return t.decisions
    .filter(d => d && typeof d === 'object' && typeof d.text === 'string' && d.text.trim())
    .map(d => ({ at: String(d.at || ''), text: String(d.text).trim() }))
    .slice(-50);
}

function readRecurrence(t) {
  const r = t.recurrence;
  if (!r || typeof r !== 'object') return null;
  const freq = r.freq;
  if (freq !== 'daily' && freq !== 'weekly' && freq !== 'monthly') return null;
  const interval = r.interval == null ? 1 : Math.round(Number(r.interval));
  return { freq, interval: interval > 0 ? interval : 1 };
}

function readIssueUrl(t) {
  if (typeof t.issueUrl !== 'string') return null;
  const s = t.issueUrl.trim();
  return s || null;
}

function readEnergy(t) {
  if (typeof t.energy !== 'string') return null;
  return ENERGY_VALUES.has(t.energy) ? t.energy : null;
}

function readModel(t) {
  if (typeof t.model === 'string') return normalizeModel(t.model);
  // Legacy enum field — preserve value as free text
  if (typeof t.modelEffort === 'string') return normalizeModel(t.modelEffort);
  return null;
}

/** Default / empty meta for solo task system. */
export function defaultTasksMeta() {
  return {
    dailyPlan: { date: null, taskIds: [], carriedIds: [] },
    weeklyCapacityMinutes: 600,
    projects: [],
    ideas: [],
    review: { weeklyDate: null, checks: {} },
  };
}

/** Normalise a task's `checks` tick-list: drop malformed entries, keep addedAt, handedTo, project, video and audio. */
export function normalizeChecks(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const c of raw) {
    if (!c || typeof c !== 'object' || typeof c.text !== 'string' || !c.text.trim()) continue;
    const e = { text: c.text, checked: !!c.checked };
    if (typeof c.addedAt === 'string' && c.addedAt) e.addedAt = c.addedAt;
    if (typeof c.handedTo === 'string' && c.handedTo) e.handedTo = c.handedTo;
    // Review evidence (shared/review.js): a saved project and a short video under CH_HOME/evidence.
    if (typeof c.project === 'string' && c.project) e.project = c.project;
    if (typeof c.video === 'string' && c.video) e.video = c.video;
    if (typeof c.audio === 'string' && c.audio) e.audio = c.audio;
    // BAC204: named clips (the first is `audio`) and why there is none to compare with.
    if (Array.isArray(c.clips)) {
      const clips = c.clips.filter(x => x && typeof x.label === 'string' && x.label && typeof x.audio === 'string' && x.audio)
        .map(x => ({ label: x.label, audio: x.audio }));
      if (clips.length) { e.clips = clips; e.audio = clips[0].audio; }
    }
    if (typeof c.noRef === 'string' && c.noRef) e.noRef = c.noRef;
    if (typeof c.noChat === 'string' && c.noChat) e.noChat = c.noChat;
    if (typeof c.noVideo === 'string' && c.noVideo && !e.video) e.noVideo = c.noVideo;
    if (typeof c.noProject === 'string' && c.noProject && !e.project) e.noProject = c.noProject;
    // FRO2246: a still, a design board link and the taste flag survive the dashboard's save too.
    if (typeof c.image === 'string' && c.image) e.image = c.image;
    if (c.link && typeof c.link === 'object' && typeof c.link.url === 'string' && /^https:\/\//.test(c.link.url)) {
      e.link = { label: typeof c.link.label === 'string' && c.link.label ? c.link.label : 'Design board', url: c.link.url };
    }
    if (c.taste === true) e.taste = true;
    const av = c.agentVerified;
    if (av && typeof av === 'object' && typeof av.at === 'string' && av.at && typeof av.note === 'string' && av.note.trim()
        && (av.result === 'pass' || av.result === 'fail')) {
      e.agentVerified = { at: av.at, by: typeof av.by === 'string' && av.by ? av.by : 'agent', result: av.result, note: av.note };
    }
    // PRO92: the check is about a build of an unmerged PR's branch; PRO90: how a linked question ticked it.
    const held = cleanHeldPr(c.heldPr);
    if (held) e.heldPr = held;
    if (typeof c.checkedNote === 'string' && c.checkedNote) e.checkedNote = c.checkedNote;
    if (typeof c.checkedAt === 'string' && c.checkedAt) e.checkedAt = c.checkedAt;
    out.push(e);
  }
  return out;
}

/** Normalise a task's `reviewNotes`: keep well-formed entries only (shared/review-notes.js). */
export function normalizeReviewNotes(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const x of raw) {
    if (!x || typeof x !== 'object' || !Number.isInteger(x.n) || x.n < 1) continue;
    const images = Array.isArray(x.images) ? x.images.filter(i => typeof i === 'string' && i) : [];
    if (typeof x.text !== 'string' || (!x.text.trim() && !images.length) || typeof x.at !== 'string') continue;
    if (!NOTE_KINDS.includes(x.kind) || !NOTE_STATES.includes(x.state)) continue;
    const e = { n: x.n, at: x.at, text: x.text, kind: x.kind, state: x.state };
    if (images.length) e.images = images;
    if (typeof x.check === 'string' && x.check) e.check = x.check;
    if (typeof x.filed === 'string' && x.filed) e.filed = x.filed;
    if (typeof x.area === 'string' && x.area) e.area = x.area;
    out.push(e);
  }
  return out;
}

/**
 * Normalize top-level meta from tasks.json.
 * @param {any} meta
 */
export function normalizeTasksMeta(meta) {
  const base = defaultTasksMeta();
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return base;

  const dailyPlan = meta.dailyPlan && typeof meta.dailyPlan === 'object' ? meta.dailyPlan : {};
  const date = (typeof dailyPlan.date === 'string' && DATE_RE.test(dailyPlan.date))
    ? dailyPlan.date
    : null;
  const taskIds = Array.isArray(dailyPlan.taskIds)
    ? dailyPlan.taskIds.map(id => String(id).trim()).filter(id => isValidTaskId(id, collectKnownPrefixes(meta.projects)))
    : [];
  const carriedIds = Array.isArray(dailyPlan.carriedIds)
    ? dailyPlan.carriedIds.map(id => String(id).trim()).filter(id => isValidTaskId(id, collectKnownPrefixes(meta.projects)))
    : [];
  const handPinnedIds = Array.isArray(dailyPlan.handPinnedIds)
    ? [...new Set(dailyPlan.handPinnedIds.map(id => String(id).trim()).filter(id => isValidTaskId(id, collectKnownPrefixes(meta.projects))))]
    : [];

  let weeklyCapacityMinutes = base.weeklyCapacityMinutes;
  if (typeof meta.weeklyCapacityMinutes === 'number'
      && Number.isFinite(meta.weeklyCapacityMinutes)
      && meta.weeklyCapacityMinutes > 0) {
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

/**
 * One stored ticket row -> the dashboard's in-memory ticket (`sectionId` becomes its `section`).
 * PRO166: exported so a save can put a merged ticket back into the state without reloading everything.
 */
export function loadTicketRow(t, sectionId) {
  return {
    id: nextCardId(),
    taskId: t.id || null,
    title: t.title || '',
    description: readDescription(t),
    checked: !!t.checked,
    priority: t.priority || 'medium',
    type: t.type || DEFAULT_TICKET_TYPE_ID,
    parentId: t.parentId || null,
    color: isHexColor(t.color) ? t.color : null,
    dueDate: t.dueDate || null,
    startDate: t.startDate || null,
    jiraKey: t.jiraKey ? String(t.jiraKey).trim().toUpperCase() : null,
    issueUrl: readIssueUrl(t),
    project: (typeof t.project === 'string' && t.project.trim()) ? t.project.trim() : null,
    energy: readEnergy(t),
    lane: (typeof t.lane === 'string' && t.lane.trim()) ? t.lane.trim() : null,
    autoPriority: ['high', 'normal', 'low'].includes(t.autoPriority) ? t.autoPriority : null,
    autoRank: (typeof t.autoRank === 'number' && Number.isFinite(t.autoRank)) ? t.autoRank : null,
    model: readModel(t),
    custom: readCustomFromJson(t),
    snoozeUntil: (typeof t.snoozeUntil === 'string' && DATE_RE.test(t.snoozeUntil)) ? t.snoozeUntil : null,
    blocked: !!t.blocked,
    waitingOn: t.waitingOn || null,
    labels: readLabels(t),
    links: readLinks(t),
    blockedBy: readBlockedBy(t),
    assignee: t.assignee || null,
    estimateMinutes: (typeof t.estimateMinutes === 'number' && t.estimateMinutes > 0)
      ? Math.round(t.estimateMinutes) : null,
    loggedMinutes: (typeof t.loggedMinutes === 'number' && t.loggedMinutes > 0)
      ? Math.round(t.loggedMinutes) : null,
    timeEntries: readTimeEntries(t),
    decisions: readDecisions(t),
    recurrence: readRecurrence(t),
    notes: readNotes(t),
    history: readHistory(t),
    originalId: (typeof t.originalId === 'string' && t.originalId.trim()) ? t.originalId.trim() : null,
    created: t.created || null,
    updated: t.updated || null,
    subtasks: Array.isArray(t.subtasks) ? t.subtasks.map(st => ({ text: st.text || '', checked: !!st.checked })) : [],
    checks: normalizeChecks(t.checks),
    reviewNotes: normalizeReviewNotes(t.reviewNotes),
    reviewOf: (typeof t.reviewOf === 'string' && t.reviewOf.trim()) ? t.reviewOf.trim() : null,
    result: isPlainObject(t.result) ? t.result : null,
    noChecksReason: (typeof t.noChecksReason === 'string' && t.noChecksReason.trim()) ? t.noChecksReason.trim() : null,
    reviewEvidence: Array.isArray(t.reviewEvidence) ? t.reviewEvidence.filter(x => typeof x === 'string' && x) : [],
    forcedReview: isPlainObject(t.forcedReview) ? t.forcedReview : null,
    heldPr: isPlainObject(t.heldPr) ? t.heldPr : null,
    ...cleanAsks(t),
    // PRO168: an archived ticket loaded as a one-line entry. Kept so a save never treats it as the full ticket.
    stub: t.stub === true,
    // PRO200: a summary's computed fields (shared/ticket-summary.js). Always set, so a full ticket filled into a
    // summary's row in place (assignRowInPlace) drops the old ones.
    summary: t.stub === true && isPlainObject(t.summary) ? t.summary : null,
    section: sectionId,
  };
}

/**
 * Load tasks from tasks.json text content.
 *
 * Input format (tasks.json):
 *   { version, ticketTypes?, meta?, sections: [{ id, name, tasks: [...] }] }
 *
 * Output: dashboard in-memory shape:
 *   { sections, tasks, ticketTypes, meta }
 */
export function loadTasksJson(text) {
  const data = JSON.parse(text);
  const sections = [];
  const tasks = {};
  const ticketTypes = normalizeTicketTypes(data.ticketTypes);
  const meta = normalizeTasksMeta(data.meta);

  for (const sec of (data.sections || [])) {
    sections.push({ id: sec.id, name: sec.name });
    tasks[sec.id] = (sec.tasks || []).map(t => loadTicketRow(t, sec.id));
  }

  return { sections, tasks, ticketTypes, meta };
}

/**
 * One in-memory ticket -> its stored row (the shape every dashboard save writes).
 * PRO166: exported so a save can compare and send single tickets.
 */
export function serializeTicketRow(t) {
  const row = {
    id: t.taskId || null,
    title: t.title,
    checked: !!t.checked,
    priority: t.priority || 'medium',
    type: t.type || DEFAULT_TICKET_TYPE_ID,
    created: t.created || null,
    updated: t.updated || null,
    subtasks: (t.subtasks || []).map(st => ({ text: st.text, checked: !!st.checked })),
  };
  const checks = normalizeChecks(t.checks);
  if (checks.length) row.checks = checks;
  const reviewNotes = normalizeReviewNotes(t.reviewNotes);
  if (reviewNotes.length) row.reviewNotes = reviewNotes;
  if (typeof t.reviewOf === 'string' && t.reviewOf.trim()) row.reviewOf = t.reviewOf.trim();
  if (isPlainObject(t.result)) row.result = t.result;
  if (typeof t.noChecksReason === 'string' && t.noChecksReason.trim()) row.noChecksReason = t.noChecksReason.trim();
  if (Array.isArray(t.reviewEvidence) && t.reviewEvidence.length) row.reviewEvidence = t.reviewEvidence;
  if (isPlainObject(t.forcedReview)) row.forcedReview = t.forcedReview;
  if (isPlainObject(t.heldPr)) row.heldPr = t.heldPr;
  const { asks, resolvedAsks } = cleanAsks(t);
  if (asks.length) row.asks = asks;
  if (resolvedAsks.length) row.resolvedAsks = resolvedAsks;
  const desc = (t.description || '').trim();
  if (desc) row.description = desc;
  if (t.parentId) row.parentId = t.parentId;
  if (isHexColor(t.color)) row.color = t.color;
  if (t.dueDate) row.dueDate = t.dueDate;
  if (t.startDate) row.startDate = t.startDate;
  if (t.jiraKey) row.jiraKey = String(t.jiraKey).trim().toUpperCase();
  if (t.issueUrl) row.issueUrl = String(t.issueUrl).trim();
  if (t.project) row.project = String(t.project).trim();
  if (t.energy && ENERGY_VALUES.has(t.energy)) row.energy = t.energy;
  if (typeof t.lane === 'string' && t.lane.trim()) row.lane = t.lane.trim();
  if (['high', 'normal', 'low'].includes(t.autoPriority)) row.autoPriority = t.autoPriority;
  if (typeof t.autoRank === 'number' && Number.isFinite(t.autoRank)) row.autoRank = t.autoRank;
  const model = normalizeModel(t.model);
  if (model) row.model = model;
  const custom = serializeCustomToJson(t);
  if (custom) row.custom = custom;
  if (t.snoozeUntil) row.snoozeUntil = t.snoozeUntil;
  if (t.blocked) row.blocked = true;
  if (t.waitingOn) row.waitingOn = t.waitingOn;
  const labels = Array.isArray(t.labels) ? t.labels.filter(Boolean) : [];
  if (labels.length) row.labels = labels;
  const links = readLinks(t);
  if (links.length) row.links = links;
  const blockedBy = readBlockedBy(t);
  if (blockedBy.length) row.blockedBy = blockedBy;
  if (t.assignee) row.assignee = t.assignee;
  if (typeof t.estimateMinutes === 'number' && t.estimateMinutes > 0) {
    row.estimateMinutes = Math.round(t.estimateMinutes);
  }
  if (typeof t.loggedMinutes === 'number' && t.loggedMinutes > 0) {
    row.loggedMinutes = Math.round(t.loggedMinutes);
  }
  const timeEntries = readTimeEntries(t);
  if (timeEntries.length) row.timeEntries = timeEntries;
  const decisions = readDecisions(t);
  if (decisions.length) row.decisions = decisions;
  const recurrence = readRecurrence(t);
  if (recurrence) row.recurrence = recurrence;
  const notes = readNotes(t);
  if (notes.length) row.notes = notes.slice(-100);
  const history = readHistory(t);
  if (history.length) row.history = history.slice(-50);
  if (typeof t.originalId === 'string' && t.originalId.trim()) {
    row.originalId = t.originalId.trim();
  }
  if (t.stub === true) {
    row.stub = true;
    if (isPlainObject(t.summary)) row.summary = t.summary; // never stored: the server save drops it
  }
  return row;
}

/** The stored top-level keys other than `sections`, in the order every save writes them. */
export function serializeTopLevel(ticketTypes, meta) {
  return { version: 1, ticketTypes: normalizeTicketTypes(ticketTypes), meta: normalizeTasksMeta(meta) };
}

/**
 * Serialize the dashboard in-memory shape back to tasks.json text.
 *
 * Drops the ephemeral numeric `id` and the per-task `section` field.
 * Uses `taskId` as the stable `id` in the JSON output.
 * Preserves top-level `meta`.
 */
export function serializeTasksJson(sections, tasks, ticketTypes, meta) {
  const out = {
    ...serializeTopLevel(ticketTypes, meta),
    sections: sections.map(sec => ({
      id: sec.id,
      name: sec.name,
      tasks: (tasks[sec.id] || []).map(serializeTicketRow),
    })),
  };
  return JSON.stringify(out, null, 2) + '\n';
}
