/**
 * GET /api/home/automations?project=<slug> -> { project, path, missing, errors, automations: [{ ...entry,
 * result, tickets? }], at }. Each automation of the project's home.config.json with its status (server/home/status-cache.js:
 * readers in parallel, 60 s cache, a slow one answers { checking: true }). `tickets` (shared/automation-tickets.js)
 * is read from the tracker on every request, outside that cache.
 */

import { statusRoute } from './status-cache.js';
import { withOpenTickets } from '../../shared/automation-tickets.js';
import { readTasksDoc } from '../../shared/tasks-files.js';
import { normalizeTasksDoc } from '../../cli/lib/schema.js';

export default {
  method: 'GET',
  path: '/api/home/automations',
  handle: async (req) => {
    const out = await statusRoute('automations', req);
    if (!out.body.automations?.length) return out;
    try {
      out.body.automations = withOpenTickets(out.body.automations, normalizeTasksDoc(readTasksDoc(req.deps.dataRoot)));
    } catch { /* no readable tasks document: the statuses still show, without ticket links */ }
    return out;
  },
};
