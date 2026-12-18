/**
 * cli/test/ticket-summary.test.js (PRO200): every ticket arrives as a summary unless hot.
 *
 * Covers shared/ticket-summary.js (the keys, parity of every computed field with the rule run on the full ticket,
 * holdsFull), the rules reading a summary through their stub-aware helpers (epic readiness, Home rows), the
 * dashboard row and store (a summary never overwrites a full row, a full one replaces it in place and drops the
 * summary), the save (an edited summary merges with the stored ticket and never stores `summary`: bug kind
 * review-state-loss) and the feed address. Synthetic data only.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SUMMARY_KEYS, summaryOf, underOpenEpicIds, summaryFields, holdsFull, underReviewIds, checkCounts, cardPreview, noticeOf, closedAtMs,
  reviewNoteCount, PREVIEW_MAX, prUrlsOf,
} from '../../shared/ticket-summary.js';
import { liveSlice, fullIdsOf } from '../../shared/tasks-slice.js';
import { openEpicReadiness, howToCheckText, isStubEpic, hasHowToCheck, needsComputerUseOf } from '../../shared/epic-ready.js';
import { ticketRows, filterRows } from '../../shared/home-ticket-rows.js';
import { taskAsks } from '../../shared/asks.js';
import { unsentNotes } from '../../shared/review-notes.js';
import { applyTicketSave } from '../../shared/tasks-ticket-save.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const js = path.join(here, '..', '..', 'dashboard', 'js');
const { loadTicketRow, serializeTicketRow, loadTasksJson } = await import(path.join(js, 'tasks-json.js'));
const store = await import(path.join(js, 'ticket-store.js'));
const httpLoader = await import(path.join(js, 'http-loader.js'));
const ticketIo = await import(path.join(js, 'tasks-ticket-io.js'));

const DAY = 86400000;
const NOW = Date.parse('2026-06-15T12:00:00Z');
const iso = (daysAgo) => new Date(NOW - daysAgo * DAY).toISOString();
const tk = (id, extra = {}) => ({ id, title: `title ${id}`, checked: false, priority: 'medium', type: 'task', created: '2026-01-01', updated: '2026-01-02', subtasks: [], ...extra });

const HOW = '## In plain words\n**What you\'ll notice:** the bakery shows bread.\n**How to check it:** open the bakery.\n\n## Technical detail\nx';
const FIXTURES = [
  tk('P1', { description: HOW, links: [{ url: 'https://github.com/o/r/pull/7', label: 'PR' }, { url: 'https://x.test/a', label: 'doc' }] }),
  tk('P2', { description: '## In plain words\n**How to check it:** use computer use to open the menu bar.', labels: ['model:opus'] }),
  tk('P3', { description: 'x'.repeat(PREVIEW_MAX * 2), checks: [{ text: 'a', checked: true }, { text: 'b', checked: true }], reviewNotes: [{ n: 1, text: 'old', kind: 'fix', state: 'filed' }] }),
  tk('P4', { type: 'epic', description: 'Created by File review. Fixes and design picks noted during reviews land here.' }),
  tk('P5', { decisions: [{ at: '2026-01-03', text: 'waits for a run Tal starts' }], description: 'plain' }),
  tk('P6', { checked: true, history: [{ at: iso(30), event: 'moved', from: 'review', to: 'done' }], result: { at: iso(40), unverified: ['needs-tal: taste: colour'] } }),
  tk('P7', { asks: [{ n: 1, state: 'open', text: 'which one?', at: iso(1) }], waitingOn: 'Tal: pick' }),
  tk('P8', { description: 'Interpretation: the bread is brown' }),
];

test('summary keys: short fields verbatim, long fields left out, `stub: true` and a computed summary', () => {
  const s = summaryOf(FIXTURES[0]);
  assert.equal(s.stub, true);
  assert.equal(s.description, undefined);
  assert.deepEqual(s.links, FIXTURES[0].links, 'links are short and many rules read them: kept');
  for (const k of Object.keys(s)) assert.ok(['id', 'title', 'stub', 'summary', 'result', ...SUMMARY_KEYS].includes(k), k);
  for (const long of ['description', 'history', 'decisions', 'notes', 'checks', 'reviewNotes', 'asks', 'resolvedAsks', 'timeEntries']) {
    assert.ok(!SUMMARY_KEYS.includes(long), `${long} is a long field`);
  }
  assert.deepEqual(summaryOf(FIXTURES[5]).result, { unverified: ['needs-tal: taste: colour'] }, 'only unverified of result');
  assert.equal(summaryOf(s), s, 'a summary comes back as it is');
});

test('parity: every computed field equals the rule run on the full ticket', () => {
  for (const t of FIXTURES) {
    const s = summaryOf(t, 'todo');
    const f = s.summary;
    for (const [k, v] of Object.entries(f)) assert.ok(!(v === 0 || v === false || v === '' || v == null || (Array.isArray(v) && !v.length)), `${t.id} ${k} is sparse`);
    const num = k => f[k] || 0; // a missing field reads as its empty default
    assert.deepEqual(checkCounts(s), checkCounts(t), `${t.id} checks`);
    assert.equal(cardPreview(s), cardPreview(t).length > PREVIEW_MAX ? cardPreview(s) : cardPreview(t), `${t.id} preview`);
    assert.ok(cardPreview(t).startsWith(cardPreview(s).replace(/…$/, '')), `${t.id} preview is the start of the text`);
    assert.equal(noticeOf(s), noticeOf(t), `${t.id} notice`);
    assert.equal(closedAtMs(s), closedAtMs(t), `${t.id} closedAt`);
    assert.equal(isStubEpic(s), isStubEpic(t), `${t.id} unrefined epic`);
    assert.equal(hasHowToCheck(s), howToCheckText(t) !== null, `${t.id} how to check`);
    assert.equal(needsComputerUseOf(s), needsComputerUseOf(t), `${t.id} computer use`);
    assert.equal(reviewNoteCount(s), (t.reviewNotes || []).length, `${t.id} notes`);
    assert.equal(num('openAsks'), taskAsks(t).length, `${t.id} asks`);
    assert.equal(num('notesOpen'), unsentNotes(t).length, `${t.id} unsent notes`);
    assert.equal(num('linksCount'), (t.links || []).length);
    assert.deepEqual(summaryFields(t, 'todo'), f);
    // Closed (done, archive): no notice and no links; the preview and every count stay.
    for (const sec of ['done', 'archive']) {
      const c = summaryOf(t, sec);
      assert.equal(c.links, undefined, `${t.id} closed: no links`);
      assert.equal(c.summary.notice, undefined, `${t.id} closed: no notice`);
      assert.deepEqual(c.summary.prUrls, prUrlsOf(t).length ? prUrlsOf(t) : undefined, `${t.id} closed: PR urls kept (Home PR chip, epic build note)`);
      assert.deepEqual(prUrlsOf(c), prUrlsOf(t));
      if (sec === 'done') assert.equal(cardPreview(c), cardPreview(s), `${t.id} done: preview kept`);
      else assert.equal(c.summary.preview, undefined, `${t.id} archive: no preview (as before PRO200)`);
      assert.equal(c.summary.linksCount, f.linksCount, `${t.id} closed: linksCount kept`);
      assert.deepEqual(checkCounts(c), checkCounts(t));
    }
  }
  assert.equal(summaryOf(FIXTURES[0], 'todo').summary.notice, 'The bakery shows bread.');
  assert.equal(summaryOf(FIXTURES[0], 'todo').summary.prUrls, undefined, 'prUrls is not computed (no reader)');
  assert.deepEqual(summaryOf(FIXTURES[0], 'todo').links, FIXTURES[0].links, 'open: links verbatim');
  assert.equal(summaryOf(FIXTURES[1]).summary.needsComputerUse, true);
  assert.equal(summaryOf(FIXTURES[4]).summary.needsComputerUse, true, 'an autorun skip left for Tal (decisions)');
  assert.equal(summaryOf(FIXTURES[3]).summary.unrefinedEpic, true);
  assert.equal(summaryOf(FIXTURES[7]).summary.openInterps, 1);
});

test('holdsFull: review, in progress, under review, asks, checks, notes, held PRs, open picks', () => {
  const now = NOW;
  const at = (t, sec, o = {}) => holdsFull(t, sec, { now, ...o });
  assert.equal(at(tk('A'), 'todo'), false, 'a plain todo ticket is cold');
  assert.equal(at(tk('A'), 'review'), true);
  assert.equal(at(tk('A'), 'in-progress'), true);
  assert.equal(at(tk('A'), 'todo', { underReview: true }), true);
  assert.equal(at(tk('A', { history: [{ at: iso(3), event: 'moved', to: 'done' }] }), 'archive'), false, 'closed 3 days ago: a summary (PRO200)');
  assert.equal(at(tk('A', { history: [{ at: iso(3), event: 'moved', to: 'done' }] }), 'done'), false);
  assert.equal(at(tk('A', { history: [{ at: iso(3), event: 'moved', to: 'done' }], checks: [{ text: 'x', checked: false }] }), 'done'), true, 'done lately with a check to tick: a Checks row');
  assert.equal(at(tk('A', { history: [{ at: iso(3), event: 'moved', to: 'done' }], checks: [{ text: 'x', checked: true }] }), 'done'), false, 'all ticked: a summary');
  assert.equal(at(tk('A', { history: [{ at: iso(30), event: 'moved', to: 'done' }], checks: [{ text: 'x', checked: false }] }), 'done'), false, 'done long ago');
  assert.equal(at(FIXTURES[6], 'todo'), true, 'an open ask');
  assert.equal(at(FIXTURES[7], 'todo'), true, 'an open interpretation');
  assert.equal(at(tk('A', { checks: [{ text: 'x', checked: false, handedTo: 'claude' }] }), 'todo'), true, 'an unticked check, even handed on');
  assert.equal(at(tk('A', { checks: [{ text: 'x', checked: false }] }), 'archive'), false, 'a closed ticket with a check is a summary (open-checks skips it)');
  assert.equal(at(tk('A', { checks: [{ text: 'x', checked: false }] }), 'done'), false, 'no closing time: not a recent Checks row');
  assert.equal(at(tk('A'), 'archive', { underReview: true }), false, 'archived under review: merged history');
  assert.equal(at(tk('A'), 'done', { underReview: true }), true);
  assert.equal(at(tk('A', { checks: [{ text: 'x', checked: true }] }), 'todo'), true, 'any check on open work (the Checks page lists it)');
  assert.equal(at(tk('A', { checks: [{ text: 'x', checked: true }] }), 'archive'), false, 'all ticked and long closed');
  assert.equal(at(tk('A', { reviewNotes: [{ n: 1, text: 'n', kind: 'fix', state: 'new' }] }), 'done'), true, 'an unsent note');
  // Asks and readings by section (shared/asks.js openAsks, shared/interpretations.js openInterpretations).
  for (const sec of ['inbox', 'todo', 'in-progress']) {
    assert.equal(at(FIXTURES[6], sec), true, `an open ask in ${sec}`);
    assert.equal(at(FIXTURES[7], sec), true, `an open interpretation in ${sec}`);
  }
  for (const sec of ['backlog', 'done', 'archive']) {
    assert.equal(at(FIXTURES[6], sec), false, `an open ask in ${sec}: not on the page`);
    assert.equal(at(FIXTURES[7], sec), false, `an open interpretation in ${sec}: nothing reads it`);
  }
  assert.equal(at(FIXTURES[6], 'done', { epicOpen: true }), true, 'an ask under an open epic shows');
  assert.equal(at(FIXTURES[7], 'done', { epicOpen: true }), false, 'a reading under an open epic is not shown');
  assert.equal(at(tk('A', { heldPr: { pr: 'https://github.com/o/r/pull/1', branch: 'b' } }), 'archive'), true, 'a held PR in any section');
  assert.equal(at(tk('A', { heldPr: { pr: 'https://github.com/o/r/pull/1', branch: 'b' } }), 'todo'), true);
  assert.equal(at(tk('A', { labels: ['design'] }), 'todo'), true, 'an open design pick');
  assert.equal(at(tk('A', { title: 'Co-task: set the token' }), 'todo'), true, 'an open co-task');
  assert.equal(at(tk('A', { labels: ['design'] }), 'archive'), false);
  assert.equal(at(summaryOf(tk('A')), 'review'), false, 'a summary is never "full"');
});

test('underReviewIds: descendants of a review ticket at any depth; cycles end', () => {
  const sec = { R: 'review', E: 'todo', C: 'todo', G: 'todo', X: 'todo', L1: 'todo', L2: 'todo' };
  const par = { E: 'R', C: 'E', G: 'C', L1: 'L2', L2: 'L1' };
  const out = underReviewIds(['R', 'E', 'C', 'G', 'X', 'L1'], { sectionOf: id => sec[id], parentOf: id => par[id] || null });
  assert.deepEqual([...out].sort(), ['C', 'E', 'G']);
});

test('underOpenEpicIds: the nearest epic decides (shared/asks.js epicSection); unknown ancestors and cycles end', () => {
  const sec = { E1: 'todo', E2: 'done', E3: 'review', C: 'done', D: 'done', F: 'done', G: 'done', H: 'done' };
  const type = { E1: 'epic', E2: 'epic', E3: 'epic', C: 'task', D: 'task', F: 'task' };
  const par = { C: 'E1', D: 'E2', E2: 'E3', F: 'C', G: 'GONE', H: 'H2', H2: 'H' };
  const out = underOpenEpicIds(['C', 'D', 'F', 'G', 'H'], { sectionOf: id => sec[id], parentOf: id => par[id] || null, typeOf: id => type[id] });
  assert.deepEqual([...out].sort(), ['C', 'F'], 'D has a done epic nearest (its grandparent in review does not count)');
});

test('liveSlice: hot tickets full, the rest summaries; fullIdsOf is the same set', () => {
  const doc = {
    sections: [
      { id: 'todo', tasks: [tk('T1', { description: 'cold' }), tk('T2', { parentId: 'R1', description: 'under review' })] },
      { id: 'in-progress', tasks: [tk('I1', { description: 'active' })] },
      { id: 'review', tasks: [tk('R1', { type: 'epic' })] },
      { id: 'archive', tasks: [tk('Z1', { history: [{ at: iso(2), event: 'moved', to: 'done' }] }), tk('Z2', { history: [{ at: iso(200), event: 'moved', to: 'done' }] }), tk('Z3', { parentId: 'EP', asks: [{ n: 1, state: 'open', text: 'q?', at: iso(1) }] })] },
      { id: 'done', tasks: [tk('Z4', { parentId: 'EP2', asks: [{ n: 1, state: 'open', text: 'q?', at: iso(1) }] }), tk('EP2', { type: 'epic' })] },
    ],
  };
  doc.sections[0].tasks.push(tk('EP', { type: 'epic' }));
  const out = liveSlice(doc, { now: NOW });
  const kind = Object.fromEntries(out.sections.flatMap(s => s.tasks).map(t => [t.id, t.stub ? 'summary' : 'full']));
  assert.deepEqual(kind, { T1: 'summary', T2: 'full', I1: 'full', R1: 'full', EP: 'summary', Z1: 'summary', Z2: 'summary', Z3: 'full', Z4: 'summary', EP2: 'summary' });
  assert.deepEqual([...fullIdsOf(doc, { now: NOW })].sort(), ['I1', 'R1', 'T2', 'Z3']);
});

test('epic readiness is unchanged when its children arrive as summaries (not "no How to check it")', () => {
  const doc = {
    sections: [
      { id: 'todo', tasks: [tk('E1', { type: 'epic', description: HOW }), tk('C1', { parentId: 'E1', description: HOW }), tk('C2', { parentId: 'E1', description: HOW, labels: ['computer-use'] })] },
    ],
  };
  const full = openEpicReadiness(doc);
  const sliced = openEpicReadiness(liveSlice(doc, { now: NOW }));
  assert.ok(sliced[0].children.every(c => c.id), 'children listed');
  assert.deepEqual(sliced, full);
  assert.equal(full[0].ready, true);
  // A child with no How to check it is still "not ready" from its summary.
  doc.sections[0].tasks.push(tk('C3', { parentId: 'E1', description: 'nothing' }));
  assert.deepEqual(openEpicReadiness(liveSlice(doc, { now: NOW })), openEpicReadiness(doc));
  assert.equal(openEpicReadiness(doc)[0].ready, false);
});

test('Home rows: a summary row says so; text filters ask the server for it, never match an empty description', () => {
  const doc = { sections: [{ id: 'todo', tasks: [tk('T1', { description: 'sourdough starter' }), tk('T2')] }] };
  const rows = ticketRows(liveSlice(doc, { now: NOW }), null, {}, {});
  assert.equal(rows[0].stub, true);
  assert.deepEqual(filterRows(rows, { text: 'sourdough', archiveHits: new Set(['T1']) }).map(r => r.id), ['T1'], 'the server found it');
  assert.deepEqual(filterRows(rows, { text: 'sourdough', archiveHits: new Set() }).map(r => r.id), []);
  assert.deepEqual(ticketRows(doc, null, {}, {}).map(r => r.notes), rows.map(r => r.notes));
});

// ---- the dashboard row, store and save ----

test('a row keeps `summary` only while it is a stub; serialising an unedited summary row gives it back', () => {
  const raw = summaryOf(FIXTURES[2]);
  const row = loadTicketRow(raw, 'todo');
  assert.deepEqual(row.summary, raw.summary);
  assert.deepEqual(serializeTicketRow(row).summary, raw.summary, 'the save base compares like with like');
  const fullRow = loadTicketRow(FIXTURES[2], 'todo');
  assert.equal(fullRow.summary, null);
  assert.equal(serializeTicketRow(fullRow).summary, undefined);
});

function loadStore(doc) {
  const text = JSON.stringify(doc, null, 2) + '\n';
  ticketIo.resetTicketSave();
  httpLoader.setLastTaskContent(text);
  const st = { sections: [], tasks: {}, hasChanges: false };
  store.resetTicketStore();
  store.initTicketStore({ stateFn: () => st, changedFn: () => {} });
  store.replaceAll(loadTasksJson(text));
  return st;
}

test('store: a summary never overwrites a full row; a full ticket replaces a summary in place and drops `summary`', () => {
  loadStore({ version: 1, sections: [{ id: 'todo', name: 'To do', tasks: [tk('A1', { description: 'full text' }), summaryOf(tk('B1', { description: 'hidden' }))] }] });
  const a1 = store.get('A1');
  store.applyFeed({ changed: [summaryOf(tk('A1', { title: 'from a summary', description: 'x' }))] });
  assert.equal(store.get('A1'), a1);
  assert.equal(a1.description, 'full text', 'not overwritten');
  const b1 = store.get('B1');
  assert.equal(b1.stub, true);
  assert.equal(store.doc().sections.find(s => s.id === 'todo').tasks.find(t => t.id === 'B1').summary.preview, 'hidden', 'doc() passes the summary through');
  store.applyFeed({ changed: [tk('B1', { description: 'hidden' })] });
  assert.equal(store.get('B1'), b1, 'the same row object');
  assert.equal(b1.stub, false);
  assert.equal(b1.summary, null);
  assert.equal(b1.description, 'hidden');
  assert.deepEqual(store.fullIds().sort(), ['A1', 'B1']);
});

test('save: an edited summary (a review note added without loading) merges with the stored ticket; `summary` is never stored', () => {
  const stored = tk('S1', { description: 'the long text', history: [{ at: iso(9), event: 'moved', to: 'todo' }], reviewNotes: [{ n: 1, at: iso(9), text: 'old', kind: 'fix', state: 'filed' }] });
  const base = summaryOf(stored);
  const row = loadTicketRow(base, 'todo');
  row.reviewNotes = [{ n: 2, at: iso(0), text: 'new note', kind: 'fix', state: 'new' }];
  const next = serializeTicketRow(row);
  const index = { sections: [{ id: 'todo', tasks: ['S1'] }] };
  const out = applyTicketSave(index, () => JSON.parse(JSON.stringify(stored)), { changes: [{ id: 'S1', base, next }] });
  const written = out.writes.get('S1');
  assert.equal(written.description, 'the long text');
  assert.equal(written.history.length, 1);
  assert.deepEqual(written.reviewNotes.map(n => n.n).sort(), [1, 2], 'both notes kept');
  assert.equal(written.summary, undefined);
  assert.equal(written.stub, undefined);
});

test('feed address: held ids go in `full=`; past the cap the page asks for everything in full', () => {
  assert.equal(httpLoader.changesUrl(4, []), '/api/tasks/changes?since=4');
  assert.equal(httpLoader.changesUrl(4, ['A1', 'bad id', 'B2']), '/api/tasks/changes?since=4&full=A1,B2');
  const many = Array.from({ length: httpLoader.MAX_FULL_IDS + 1 }, (_, i) => `T${i + 1}`);
  assert.equal(httpLoader.changesUrl(4, many), '/api/tasks/changes?since=4&full=*');
});

test('save: removing a summary ticket deletes it unless it changed on disk meanwhile', () => {
  const stored = tk('S2', { description: 'long', history: [{ at: iso(9), event: 'moved', to: 'todo' }] });
  const index = () => ({ sections: [{ id: 'todo', tasks: ['S2'] }] });
  const base = JSON.parse(JSON.stringify(summaryOf(stored)));
  const gone = applyTicketSave(index(), () => JSON.parse(JSON.stringify(stored)), { removes: [{ id: 'S2', base }] });
  assert.deepEqual(gone.deletes, ['S2']);
  const changed = { ...stored, title: 'renamed by ch' };
  const kept = applyTicketSave(index(), () => JSON.parse(JSON.stringify(changed)), { removes: [{ id: 'S2', base }] });
  assert.deepEqual(kept.kept, ['S2']);
});

test('Home rows: a summary row still matches on its own fields (place, state) and its exact note/check counts', () => {
  const row = { id: 'B1', title: 'Rye loaf', type: 'task', section: 'todo', epicId: null, epicTitle: '', placeName: 'Bakery', lane: '', project: '', assignee: '', model: '', state: 'ready', labels: [], description: '', stub: true, checksOpen: 0, notes: 2, created: '', updated: '' };
  assert.deepEqual(filterRows([row], { text: 'bakery', archiveHits: new Set() }).map(r => r.id), ['B1'], 'place name');
  assert.deepEqual(filterRows([row], { text: 'ready', archiveHits: new Set() }).map(r => r.id), ['B1'], 'state word');
  assert.deepEqual(filterRows([row], { hasNote: true, archiveHits: new Set() }).map(r => r.id), ['B1'], 'notes counted from the summary');
  assert.deepEqual(filterRows([row], { hasCheck: true, archiveHits: new Set(['B1']) }).map(r => r.id), [], 'no open check');
});

test('store: after a ticket moves into review, its summary descendants are listed for loading in full', () => {
  loadStore({ version: 1, sections: [
    { id: 'todo', name: 'To do', tasks: [tk('E1', { type: 'epic' }), summaryOf(tk('C1', { parentId: 'E1' })), summaryOf(tk('G1', { parentId: 'C1' })), summaryOf(tk('X1'))] },
    { id: 'review', name: 'Review', tasks: [] },
  ] });
  assert.deepEqual(store.stubsUnderReview(), []);
  store.applyFeed({ changed: [tk('E1', { type: 'epic' })], index: { sections: [{ id: 'todo', tasks: ['C1', 'G1', 'X1'] }, { id: 'review', tasks: ['E1'] }] } });
  assert.equal(store.sectionOf('E1'), 'review');
  assert.deepEqual(store.stubsUnderReview().sort(), ['C1', 'G1']);
});

// PRO200 parity: readers that look at closed or unrelated tickets give the same answer on the live slice.
test('closed summaries keep what Home rows, the epic build note and the lifecycle read off every ticket (PRO200 parity)', async () => {
  const { cardPrLinks } = await import('../../shared/build-freshness-rollup.js');
  const { lifecycleSnapshot } = await import('../../shared/lifecycle.js');
  const doc = {
    sections: [
      { id: 'todo', tasks: [tk('E1', { type: 'epic' }), tk('N1', { reviewNotes: [{ n: 1, at: iso(1), text: 'x', state: 'filed', filed: 'F1' }] })] },
      { id: 'done', tasks: [tk('D1', { parentId: 'E1', links: [{ url: 'https://github.com/o/r/pull/9' }, { url: 'https://x.test/doc' }], history: [{ at: iso(30), event: 'moved', to: 'done' }] })] },
      { id: 'archive', tasks: [tk('A1', { parentId: 'E1', links: [{ url: 'https://github.com/o/r/pull/8' }], history: [{ at: iso(60), event: 'moved', to: 'archive' }] })] },
      { id: 'backlog', tasks: [tk('F1', { created: iso(1) })] },
    ],
  };
  const live = liveSlice(doc, { now: NOW });
  assert.ok(live.sections[1].tasks[0].stub && live.sections[2].tasks[0].stub, 'closed tickets are summaries');
  assert.equal(live.sections[1].tasks[0].links, undefined, 'a closed summary has no links, only its PR urls');
  const flat = (d) => d.sections.flatMap(s => s.tasks.map(t => ({ ...t, taskId: t.id })));
  assert.deepEqual(cardPrLinks(flat(live).find(t => t.id === 'E1'), flat(live)), cardPrLinks(flat(doc).find(t => t.id === 'E1'), flat(doc)));
  assert.equal(cardPrLinks(flat(live).find(t => t.id === 'E1'), flat(live)).length, 2);
  const rows = (d) => ticketRows(d, {}, new Map(), {}).map(r => [r.id, r.prUrl]);
  assert.deepEqual(rows(live), rows(doc));
  const snap = (d) => lifecycleSnapshot(d, null, { now: NOW }).filed;
  assert.deepEqual(snap(live), snap(doc));
  assert.equal(snap(live).count, 1, 'the filed ticket shows although the note sits on a ticket that is a summary');
});

test('store: an epic that moves into To do brings its closed descendants with an open ask in full, others stay summaries (PRO200)', () => {
  const ask = { n: 1, state: 'open', text: 'which colour?', at: iso(1) };
  const closedAsk = tk('K1', { parentId: 'E2', description: 'x', asks: [ask] });
  assert.ok(taskAsks(closedAsk).length, 'the fixture holds an open ask');
  loadStore({ version: 1, sections: [
    { id: 'backlog', name: 'Backlog', tasks: [tk('E2', { type: 'epic' })] },
    { id: 'todo', name: 'To do', tasks: [] },
    { id: 'done', name: 'Done', tasks: [summaryOf(closedAsk, 'done'), summaryOf(tk('K2', { parentId: 'E2' }), 'done')] },
  ] });
  assert.deepEqual(store.stubsWithOpenAsks(), [], 'while the epic sits in the backlog nothing shows its asks');
  store.applyFeed({ changed: [tk('E2', { type: 'epic' })], index: { sections: [{ id: 'backlog', tasks: [] }, { id: 'todo', tasks: ['E2'] }, { id: 'done', tasks: ['K1', 'K2'] }] } });
  assert.equal(store.sectionOf('E2'), 'todo');
  assert.deepEqual(store.stubsWithOpenAsks(), ['K1']);
});
