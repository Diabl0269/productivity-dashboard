/**
 * AGE456: an open ticket labelled `automation:<id>` belongs to that automation of the home config, so the
 * Home page and `ch tasks automations` link it next to the automation's status. A ticket in review, done or
 * archive (or ticked) is finished and drops off.
 */

const PREFIX = 'automation:';
const FINISHED = new Set(['review', 'done', 'archive']);

/** Map(automation id, lowercased -> [{ id, title }]) of the open labelled tickets, in document order. */
export function openTicketsByAutomation(doc) {
  const out = new Map();
  for (const section of doc?.sections || []) {
    if (FINISHED.has(section.id)) continue;
    for (const task of section.tasks || []) {
      if (task.checked) continue;
      const ids = new Set((task.labels || []).map(l => String(l).trim().toLowerCase())
        .filter(l => l.startsWith(PREFIX)).map(l => l.slice(PREFIX.length).trim()).filter(Boolean));
      for (const id of ids) (out.get(id) || out.set(id, []).get(id)).push({ id: task.id, title: task.title || '' });
    }
  }
  return out;
}

/** `rows` with `tickets` added to each row that has an open one; other rows are returned as they are. */
export function withOpenTickets(rows, doc) {
  const byId = openTicketsByAutomation(doc);
  return rows.map(r => {
    const tickets = byId.get(String(r.id).toLowerCase());
    return tickets ? { ...r, tickets } : r;
  });
}
