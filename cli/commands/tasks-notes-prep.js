/**
 * cli/commands/tasks-notes-prep.js
 * `ch tasks notes prep [--ticket ID] [--json]`: routing, flags and duplicate hints for every unsent note (run before `notes send`).
 * `ch tasks notes report --since <ISO> [--apply-auto] [--json]`: after `notes send`, one line per filed note, the tickets still
 * carrying a raw title, the 5d verified/skipped check counts, and which epics are Ready and could take `auto` (--apply-auto adds the label).
 * `ch tasks notes unfilled [--json]`: open tickets whose skeleton is still empty, e.g. filed from the dashboard (PRO194).
 * Rules: shared/notes-prep.js (PRO105).
 */

import { parse } from '../lib/args.js';
import { print, jsonOut, die } from '../lib/output.js';
import fs from 'node:fs';
import { load, read, save, findTask } from '../lib/tasks-store.js';
import { fillSkeleton } from '../../shared/notes-skeleton.js';
import { prepNotes, roundReport, applyAuto, unfilledTickets } from '../../shared/notes-prep.js';

export function cmdNotesPrep(argv) {
  const { values } = parse(argv, { ticket: { type: 'string' }, json: { type: 'boolean', short: 'j' } });
  const res = prepNotes(read(), { ticket: values.ticket });
  if (values.json) { jsonOut(res); return; }
  if (!res.items.length) { print('No new review notes.'); return; }
  for (const i of res.items) {
    const where = i.epic ? (i.epic.isNew ? `new epic "${i.epic.title}"` : `${i.epic.id} ${i.epic.title} (${i.epic.section})`) : 'no epic';
    print(`${i.handle} [${i.kind}] ${i.title}`.trimEnd());
    print(`  -> ${where}${i.flags.length ? `  FLAGS: ${i.flags.join(', ')}` : ''}`);
    for (const d of i.dupes) print(`  maybe duplicate of ${d.kind === 'ticket' ? d.id : d.handle} (${d.score}): ${d.title}`);
  }
  print(`${res.counts.notes} note(s), ${res.counts.flagged} flagged, ${res.counts.withDupes} with duplicate hints`);
}

export function cmdNotesUnfilled(argv) {
  const { values } = parse(argv, { json: { type: 'boolean', short: 'j' } });
  const open = unfilledTickets(read());
  if (values.json) { jsonOut(open); return; }
  if (!open.length) { print('No unfilled tickets.'); return; }
  for (const t of open) print(`${t.id} ${t.title}`);
}

export function cmdNotesReport(argv) {
  const { values } = parse(argv, {
    since: { type: 'string' }, 'apply-auto': { type: 'boolean' }, json: { type: 'boolean', short: 'j' },
  });
  if (!values.since) die('usage: ch tasks notes report --since <ISO date or time> [--apply-auto] [--json]');
  const doc = load();
  const report = roundReport(doc, values.since);
  const labelled = values['apply-auto'] ? applyAuto(doc, report) : [];
  if (labelled.length) save(doc);
  if (values.json) { jsonOut({ ...report, labelled }); return; }
  const c = report.checks;
  const tail = () => {
    print(`5d: ${c.verified} verified, ${c.skipped} skipped${c.skipped ? ` (${c.skippedChecks.join(', ')})` : ''}`);
    print(`not investigated: ${report.notInvestigated.length}${report.notInvestigated.length ? ` (${report.notInvestigated.join(', ')})` : ''}`);
    if (c.skipped || report.notInvestigated.length) print('A cost cut is a ticket, never a silent skip: file one for each skipped step.');
  };
  if (!report.lines.length) { print('No notes were filed since then.'); tail(); return; }
  for (const l of report.lines) print(`${l.handle} -> ${l.id}, model:${l.model}, ${l.epic || 'no epic'}${l.raw ? '  (title still raw: rewrite it)' : ''}`);
  for (const e of report.epics) {
    const state = labelled.includes(e.id) ? 'auto added' : e.auto ? 'auto already' : e.ready ? 'ready, auto not set (run with --apply-auto)' : `not ready: ${e.reasons.join('; ')}`;
    print(`${e.id} ${e.title} [model:${e.model}, ${e.children} new] ${state}`);
  }
  tail();
}

/** `ch tasks notes fill <id> --json <file>`: fill the empty slots of a filed ticket (PRO185). The file holds { title, notice, why, check, technical }, or an array of those with an `id` each. All or nothing. */
export function cmdNotesFill(argv) {
  const { values, positionals } = parse(argv, { json: { type: 'string', short: 'j' } });
  const usage = 'usage: ch tasks notes fill <id> --json <file>   (file: {"title","notice","why","check","technical"}, or an array of them with "id")';
  if (!values.json) die(usage);
  let data;
  try { data = JSON.parse(fs.readFileSync(values.json, 'utf8')); } catch (e) { die(`cannot read ${values.json}: ${e.message}`); }
  const jobs = Array.isArray(data) ? data : [{ ...data, id: positionals[0] }];
  if (!Array.isArray(data) && !positionals[0]) die(usage);
  const doc = load();
  const today = new Date().toISOString().slice(0, 10);
  const seen = new Set();
  for (const job of jobs) {
    if (!job || typeof job.id !== 'string') die('every entry needs an "id"');
    if (seen.has(job.id)) die(`${job.id} appears twice`);
    seen.add(job.id);
    const found = findTask(doc, job.id);
    if (!found) die(`task ${job.id} not found. Try: ch tasks list`);
    const { task } = found;
    try { fillSkeleton(task, job, { today }); } catch (e) { die(e.message); }
  }
  save(doc);
  for (const id of seen) print(`filled ${id}`);
}
