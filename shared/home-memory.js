/**
 * shared/home-memory.js — what the Home tab remembers between visits (PRO141): the view, the selected
 * place of each project, and each view's scroll and own extras (folds). The chosen project lives under its
 * own older key (PROJECT_KEY) and the Tickets filters stay in home-tickets-data.js.
 *
 * Pure apart from the two small storage helpers, which take the storage and never throw.
 */

export const PROJECT_KEY = 'home.project';
export const MEMORY_KEY = 'home.memory.v1';

const plain = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

export function emptyMemory() { return { view: null, places: {}, views: {} }; }

/** The stored text as memory; anything unreadable is empty memory. */
export function parseMemory(raw) {
  let data;
  try { data = JSON.parse(raw); } catch { return emptyMemory(); }
  const m = emptyMemory();
  if (typeof data?.view === 'string' && data.view) m.view = data.view;
  for (const [k, v] of Object.entries(plain(data?.places))) if (typeof v === 'string' && v) m.places[k] = v;
  for (const [k, v] of Object.entries(plain(data?.views))) m.views[k] = plain(v);
  return m;
}

export function readMemory(storage) {
  try { return parseMemory(storage.getItem(MEMORY_KEY)); } catch { return emptyMemory(); }
}

export function writeMemory(storage, memory) {
  try { storage.setItem(MEMORY_KEY, JSON.stringify(memory)); } catch { /* storage off: this visit only */ }
}

/**
 * The route to open the page with. A route that names a place (?where=) is a deep link: it is used as it
 * is. Otherwise the remembered view, project and that project's place fill what the address leaves out.
 * For the first route of a page load only: Back and Forward follow the address.
 * @param {{homeView?: string, homeProject?: string, where?: string}} route
 * @param {ReturnType<typeof emptyMemory>} memory
 * @param {string|null} project the last chosen project
 */
export function restoredRoute(route, memory, project) {
  if (route.where) return route;
  const out = { ...route };
  if (!out.homeView && memory.view) out.homeView = memory.view;
  if (!out.homeProject && project) out.homeProject = project;
  const where = out.homeProject && !out.allProjects ? memory.places[out.homeProject] : null; // all projects: no remembered place
  if (where) out.where = where;
  return out;
}

/** Key of one view's scroll and extras: they belong to a project's page. */
export const viewKey = (project, view) => `${project || '_'}|${view}`;
