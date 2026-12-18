// archive-search.js - PRO201: search the archive on the server (GET /api/tickets/search) instead of loading it all.
//
// searchIds(q, opts): the ids of every ticket matching q, paging through the endpoint.
// createArchiveSearch({ onChange, onBusy }): a debounced searcher for one search box. `hits` is the Set of matching
// ids for `query` (null when the box is empty or the server could not answer, so nothing is hidden; until the first answer, nothing is hidden). A newer
// keystroke drops an older answer. `onBusy(true|false)` drives a quiet indicator that must not change the layout.

const PAGE = 500;
const DEBOUNCE_MS = 200;

/** Every matching id, page by page. Resolves null when the server could not answer. */
export async function searchIds(q, { section = 'archive', project = '', signal } = {}) {
  const ids = new Set();
  let offset = 0;
  for (let guard = 0; guard < 200; guard++) {
    const qs = new URLSearchParams({ q, section, limit: String(PAGE), offset: String(offset) });
    if (project) qs.set('project', project);
    let data;
    try {
      const res = await fetch(`/api/tickets/search?${qs}`, { cache: 'no-store', signal });
      if (!res.ok) return null;
      data = await res.json();
    } catch { return null; }
    for (const r of data.results || []) ids.add(r.id);
    if (data.nextOffset == null) return ids;
    offset = data.nextOffset;
  }
  return ids;
}

/** The ticket id a card or list row shows (its .task-id badge). */
export function shownTicketId(el) {
  return (el.querySelector('.task-id')?.textContent || el.dataset.taskId || '').trim();
}

export function createArchiveSearch({ onChange, onBusy, section = 'archive', project = '', delay = DEBOUNCE_MS } = {}) {
  let timer = null;
  let seq = 0;
  let ctrl = null;
  const s = { query: '', hits: null };
  s.onChange = onChange;
  s.onBusy = onBusy; // views set these again after a redraw
  const busy = (b) => { try { s.onBusy?.(b); } catch { /* indicator only */ } };
  s.set = (text) => {
    const q = String(text || '').trim();
    if (q === s.query && (!q || s.hits || s.pending)) return; // a redraw with the same words: keep the answer, or wait for it
    clearTimeout(timer);
    ctrl?.abort();
    const mine = ++seq;
    s.query = q;
    s.pending = false;
    if (!q) { s.hits = null; busy(false); s.onChange?.(null); return; }
    // until the answer comes the previous answer stays on screen (nothing pops in or out)
    s.pending = true;
    busy(true);
    timer = setTimeout(async () => {
      ctrl = typeof AbortController === 'function' ? new AbortController() : null;
      const hits = await searchIds(q, { section, project, signal: ctrl?.signal });
      if (mine !== seq) return;
      s.pending = false;
      s.hits = hits;
      busy(false);
      s.onChange?.(hits);
    }, delay);
  };
  return s;
}

/** Show only the cards or rows whose ticket id is in `hits` (all when null). Returns how many are shown. */
export function applyHits(els, hits) {
  let shown = 0;
  els.forEach((el) => {
    const on = !hits || hits.has(shownTicketId(el));
    el.style.display = on ? '' : 'none';
    if (on) shown++;
  });
  return shown;
}
