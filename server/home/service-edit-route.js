/**
 * PUT /api/home/service?project=<slug>  body { id, description?, console?, account?, plan?, cost? } -> { project, service }.
 * AGE208: a service edits its own facts, never a schedule. Saved into the project's home.config.json (atomic write, every
 * other key kept); an empty console, account, plan or cost removes the key. `description` is the service's `what`.
 */

import fs from 'node:fs';
import { loadProjectHomeConfig, SLUG_RE } from './project-config.js';
import { clearStatusCache } from './status-cache.js';
import { ID_RE } from '../../shared/home-config-check.js';
import { validateServiceEdit } from '../../shared/home-run-details.js';

const MAX_BODY = 16 * 1024;
const fail = (status, message) => Object.assign(new Error(message), { status });

export default {
  method: 'PUT',
  path: '/api/home/service',
  async handle({ req, url, deps }) {
    if (!/^application\/json\b/i.test(req.headers?.['content-type'] || '')) throw fail(415, 'Send the edit as application/json.');
    const slug = url.searchParams.get('project') || null;
    if (slug !== null && !SLUG_RE.test(slug)) throw fail(400, `"${slug.slice(0, 60)}" is not a project slug (letters, digits, ".", "-", "_").`);
    let body;
    try { body = JSON.parse(await deps.readBody(req, MAX_BODY)); } catch (e) {
      throw fail(e.status || 400, e.status ? e.message : 'The request is not valid JSON.');
    }
    if (typeof body?.id !== 'string' || !ID_RE.test(body.id)) throw fail(400, '"id" should be the service id.');
    const { patch, errors } = validateServiceEdit(body);
    if (errors.length) throw fail(400, errors.join(' '));
    const home = loadProjectHomeConfig(deps.dataRoot, slug);
    if (home.missing) throw fail(404, 'This project has no Home config to edit.');
    if (!home.path || !home.config) throw fail(409, home.errors[0] || 'The home config could not be read.');
    let raw;
    try { raw = JSON.parse(fs.readFileSync(home.path, 'utf8')); } catch { throw fail(409, 'The home config is not valid JSON; fix it by hand first.'); }
    const list = Array.isArray(raw.services) ? raw.services : null;
    const idx = list ? list.findIndex(s => s && s.id === body.id) : -1;
    if (idx < 0) throw fail(404, `No service "${body.id}" in this project's home config.`);
    const next = { ...list[idx] };
    for (const [k, v] of Object.entries(patch)) {
      const key = k === 'description' ? 'what' : k;
      if (v === '') delete next[key]; else next[key] = v;
    }
    list[idx] = next;
    const tmp = `${home.path}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(raw, null, 2)}\n`);
    fs.renameSync(tmp, home.path);
    clearStatusCache();
    const after = loadProjectHomeConfig(deps.dataRoot, slug);
    return { body: { project: home.project, service: (after.config?.services || []).find(s => s.id === body.id) || null } };
  },
};
