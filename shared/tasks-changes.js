/**
 * shared/tasks-changes.js — apply a /api/tasks/changes answer to a loaded document (PRO167).
 *
 * Pure (no fs, no DOM): the dashboard patches its copy with it, the tests run it in node.
 *
 * @param {object} doc      the parsed tasks document ({ version, ticketTypes, meta, sections: [{ id, name, tasks: [ticket] }] })
 * @param {object} changes  { changed: [ticket], removed: [id], index?: <document with each section's tasks as an id list> }
 * @returns {object} a new document; `doc` is not modified
 */
export function patchTasksDoc(doc, { changed = [], removed = [], index } = {}) {
  const byId = new Map();
  for (const section of doc.sections || []) for (const t of section.tasks || []) byId.set(t.id, t);
  for (const t of changed) byId.set(t.id, t);
  for (const id of removed) byId.delete(id);

  // The section lists: the new index when one came, otherwise the current order (ids only).
  const lists = index
    ? index
    : { ...doc, sections: (doc.sections || []).map((s) => ({ ...s, tasks: (s.tasks || []).map((t) => t.id) })) };
  const out = { ...lists };
  out.sections = (lists.sections || []).map((section) => ({
    ...section,
    tasks: (section.tasks || []).map((id) => byId.get(id)).filter(Boolean),
  }));
  return out;
}
