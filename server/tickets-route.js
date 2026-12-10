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

const ETAG_HASH = /^"?([0-9a-f]+)(?:-gz)?"?$/;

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
    const { applyTicketSave } = await import('../shared/tasks-ticket-save.js');
    const payload = JSON.parse(await readBody(req));
    if (tf.tasksLayout(dataRoot) === 'none') { send(404, { error: 'tasks.json not found' }); return; }
    const out = tf.withTasksLock(dataRoot, () => {
      const atBase = payload.baseEtag != null && hashOf(payload.baseEtag) === hashOf(tf.tasksEtag(dataRoot));
      const store = tf.readTicketStore(dataRoot);
      const result = applyTicketSave(store.index, store.getTicket, payload);
      if (result.conflicts) return result;
      tf.writeTicketStore(dataRoot, store, result);
      // The tags are taken inside the lock, so a `ch` write right after cannot be reported as ours.
      return { ...result, clean: result.clean && atBase, rev: tf.tasksRev(dataRoot).rev, etag: tf.tasksEtag(dataRoot), etagGz: tf.tasksEtag(dataRoot, { gzip: true }) };
    });
    if (out.conflicts) { send(409, { error: 'conflict', conflicts: out.conflicts }); return; }
    send(200, {
      ok: true,
      merged: out.merged,
      kept: out.kept,
      clean: out.clean,
      rev: out.rev,
      etag: out.etag,
      etagGz: out.etagGz,
    });
  } catch (e) {
    send(e.status || (e instanceof SyntaxError ? 400 : 500), { error: e.message });
  }
}
