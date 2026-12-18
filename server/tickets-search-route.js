/**
 * GET /api/tickets/search?q=&section=&project=&limit=&offset= (PRO201): search the stored tickets on the server,
 * so the archive need not be downloaded to be searched. `q` takes the Home > Tickets query words; the matcher is
 * shared/ticket-search.js. Paged: `nextOffset` (also accepted as `cursor`) is null on the last page.
 *
 * Replies 200 { results: [{ id, title, type, section, project, updated, snippet }], total, offset, limit, nextOffset }.
 */

export async function handleTicketsSearch(req, res, { dataRoot, corsHeaders, url }) {
  const send = (status, body) => {
    res.writeHead(status, { ...corsHeaders, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  try {
    const tf = await import('../shared/tasks-files.js');
    const { searchTickets } = await import('../shared/ticket-search.js');
    if (tf.tasksLayout(dataRoot) === 'none') { send(404, { error: 'tasks.json not found' }); return; }
    const p = url.searchParams;
    send(200, searchTickets(tf.readTasksDoc(dataRoot), {
      q: p.get('q') || '', section: p.get('section') || '', project: p.get('project') || '',
      limit: p.get('limit') || undefined, offset: p.get('offset') ?? p.get('cursor') ?? 0,
    }));
  } catch (e) {
    send(e.status || 500, { error: e.message });
  }
}
