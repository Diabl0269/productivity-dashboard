/**
 * GET /api/home/alerts?project=<slug> -> { project, alerts, sources: [{ id, file, error } | { id, sync, error }],
 *   waits, waitsError }
 * `waits` is the built-in source, there without any config: lines on closed tickets that still wait on the owner
 * (./waiting-lines.js).
 * A `sync-check` source's `sync` is its live state (./sync-check.js).
 *
 * `alerts` is the normalised `alerts` list of the project's home.config.json; each source's `file` is its parsed
 * JSON, or null with `error` in plain words. Only files the config names are read (a regular .json file, at most
 * 1 MB); nothing in the request chooses a path. The page turns this into rows (shared/home-alerts.js). A bad file
 * never fails the request.
 */

import fs from 'node:fs';
import path from 'node:path';
import { loadProjectHomeConfig, SLUG_RE } from './project-config.js';
import { expandPath } from '../../cli/lib/automation-status.js';
import { syncState } from './sync-check.js';
import { readWaitingLines } from './waiting-lines.js';

export const MAX_ALERT_BYTES = 1024 * 1024;

function readAlertFile(p, baseDir) {
  const file = expandPath(p, baseDir);
  const no = error => ({ file: null, error });
  let text;
  try {
    const st = fs.statSync(file);
    if (!st.isFile() || path.extname(file).toLowerCase() !== '.json') return no('its path is not a regular .json file');
    if (st.size > MAX_ALERT_BYTES) return no('its file is larger than 1 MB');
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    return no(e.code === 'ENOENT' ? 'its file is missing' : `its file could not be read (${e.code || 'unknown error'})`);
  }
  try {
    return { file: JSON.parse(text), error: null };
  } catch {
    return no('its file is not valid JSON');
  }
}

async function readSource(alert, baseDir) {
  if (alert.type !== 'sync-check') return { id: alert.id, ...readAlertFile(alert.path, baseDir) };
  const sync = await syncState(expandPath(alert.script, baseDir));
  return { id: alert.id, sync, error: null };
}

export default {
  method: 'GET',
  path: '/api/home/alerts',
  async handle({ url, deps }) {
    const slug = url.searchParams.get('project') || null;
    if (slug !== null && !SLUG_RE.test(slug)) {
      throw Object.assign(new Error(`"${slug.slice(0, 60)}" is not a project slug (letters, digits, ".", "-", "_").`), { status: 400 });
    }
    const home = loadProjectHomeConfig(deps.dataRoot, slug);
    const alerts = home.config?.alerts || [];
    const sources = await Promise.all(alerts.map(a => readSource(a, path.dirname(home.path))));
    return { body: { project: home.project, alerts, sources, ...readWaitingLines(deps.dataRoot) } };
  },
};
