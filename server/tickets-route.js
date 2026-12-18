/**
 * POST /api/tickets: save only the tickets the dashboard changed (PRO166). The payload and its rules are
 * in shared/tasks-ticket-save.js; this reads the store, applies it and writes, all under the lock `ch`
 * takes, so a `ch` save cannot slip in between the check and the write.
 *
 * Replies:
 *   200 { ok, merged: [{ id, ticket }], kept: [ids], clean, rev, etag, etagGz }
 *       `clean`: nothing on disk differed from the dashboard's base, and the store was at `baseEtag`
 *       before the save, so the dashboard's copy now equals the store and `etag`/`etagGz` are its tags;
 *       `rev` is the change counter after the save (PRO167), taken in the same lock.
 *   409 { error: 'conflict', conflicts: [{ id, reason, current }] }: nothing written; the dashboard
 *       falls back to the whole-tracker save, which merges.
 *   400 { error } for a malformed payload or an archive stub that would be written.
 */

import zlib from 'node:zlib';

const ETAG_HASH = /^"?([0-9a-f]+)(?:-live)?(?:-gz)?"?$/;
const TICKET_ID = /^[A-Z][A-Z0-9]{0,5}\d+$/;
export const MAX_TICKET_IDS = 500;

function hashOf(etag) {
  const m = ETAG_HASH.exec(String(etag || ''));
  return m ? m[1] : null;
}

export async function handleTicketsSave(req, res, { dataRoot, corsHeaders, readBody }) {
  const send = (status, body) => {
    res.writeHead(status, { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  try {
    const tf = await import('../shared/tasks-files.js');
    const { applyTicketSave, topOf } = await import('../shared/tasks-ticket-save.js');
    const payload = JSON.parse(await readBody(req));
    if (tf.tasksLayout(dataRoot) === 'none') { send(404, { error: 'tasks.json not found' }); return; }
    const out = tf.withTasksLock(dataRoot, () => {
      const atBase = payload.baseEtag != null && hashOf(payload.baseEtag) === hashOf(tf.tasksEtag(dataRoot));
      const store = tf.readTicketStore(dataRoot);
      const result = applyTicketSave(store.index, store.getTicket, payload);
      if (result.conflicts) return result;
      tf.writeTicketStore(dataRoot, store, result);
      // The tags are taken inside the lock, so a `ch` write right after cannot be reported as ours.
      return { ...result, top: payload.top ? topOf(result.index) : undefined, clean: result.clean && atBase, rev: tf.tasksRev(dataRoot).rev, etag: tf.tasksEtag(dataRoot), etagGz: tf.tasksEtag(dataRoot, { gzip: true }) };
    });
    if (out.conflicts) { send(409, { error: 'conflict', conflicts: out.conflicts }); return; }
    send(200, {
      ok: true,
      merged: out.merged,
      kept: out.kept,
      top: out.top, // PRO197: the stored top-level keys after a save that sent them (merged when they changed on disk)
      clean: out.clean,
      rev: out.rev,
      etag: out.etag,
      etagGz: out.etagGz,
    });
  } catch (e) {
    send(e.status || (e instanceof SyntaxError ? 400 : 500), { error: e.message });
  }
}

/**
 * GET /api/tickets?ids=A,B,C, ?section=archive or ?all=1 (PRO168, PRO200): the full tickets the live slice sends as
 * summaries. `all=1` is every ticket (a whole-tracker save or backup fills every summary first). In the split layout
 * `ids` reads only those tickets' files. Replies { tickets: [ticket], missing: [id] }; gzip when the client accepts it.
 */
export async function handleTicketsGet(req, res, { dataRoot, corsHeaders, url }) {
  const send = (status, body) => {
    const text = JSON.stringify(body);
    const head = { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Vary: 'Accept-Encoding' };
    if (status === 200 && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) {
      zlib.gzip(text, { level: 6 }, (err, buf) => {
        if (err) { res.writeHead(500, head); res.end(JSON.stringify({ error: err.message })); return; }
        res.writeHead(200, { ...head, 'Content-Encoding': 'gzip' });
        res.end(buf);
      });
      return;
    }
    res.writeHead(status, head);
    res.end(text);
  };
  try {
    const tf = await import('../shared/tasks-files.js');
    if (tf.tasksLayout(dataRoot) === 'none') { send(404, { error: 'tasks.json not found' }); return; }
    const ids = url.searchParams.get('ids');
    const section = url.searchParams.get('section');
    if (url.searchParams.get('all') === '1') {
      send(200, { tickets: (tf.readTasksDoc(dataRoot).sections || []).flatMap((s) => s.tasks || []), missing: [] });
      return;
    }
    if (section !== null) {
      const sec = (tf.readTasksDoc(dataRoot).sections || []).find((s) => s.id === section);
      send(200, { tickets: sec ? sec.tasks : [], missing: [] });
      return;
    }
    if (ids === null) { send(400, { error: 'give ?ids=A,B, ?section=archive or ?all=1' }); return; }
    const list = ids.split(',').filter(Boolean);
    if (!list.length || list.length > MAX_TICKET_IDS) { send(400, { error: `between 1 and ${MAX_TICKET_IDS} ids` }); return; }
    const bad = list.find((id) => !TICKET_ID.test(id));
    if (bad) { send(400, { error: `not a ticket id: ${bad}` }); return; }
    const tickets = [];
    const missing = [];
    if (tf.tasksLayout(dataRoot) === 'split') {
      // PRO200: one file per asked ticket, not the whole tracker (a ticket the index no longer lists is missing).
      const listed = new Set();
      for (const sec of tf.readTicketStore(dataRoot).index.sections || []) for (const id of sec.tasks || []) listed.add(id);
      for (const id of new Set(list)) {
        const t = listed.has(id) ? tf.readTicketFile(dataRoot, id) : null;
        if (t) tickets.push(t); else missing.push(id);
      }
    } else {
      const byId = new Map();
      for (const sec of tf.readTasksDoc(dataRoot).sections || []) for (const t of sec.tasks || []) byId.set(t.id, t);
      for (const id of new Set(list)) (byId.has(id) ? tickets.push(byId.get(id)) : missing.push(id));
    }
    send(200, { tickets, missing });
  } catch (e) {
    send(e.status || 500, { error: e.message });
  }
}
