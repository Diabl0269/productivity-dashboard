/**
 * PRO171: the top bar slots and running strip are on every page. Key gating (n = note everywhere except Tasks,
 * where it stays "new ticket") and the page a note records.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { noteKeyOpens, pageLabel, PAGE_LABELS } from '../../shared/home-keymap.js';
import { addFreeNote, normalizeFreeNotes, freeNoteErrors } from '../../shared/review-notes.js';

const press = (over) => noteKeyOpens({ tab: 'home', key: 'n', metaKey: false, ctrlKey: false, altKey: false, typing: false, dialogOpen: false, ...over });

test('n opens the note box on every page except Tasks', () => {
  for (const tab of Object.keys(PAGE_LABELS).filter(t => t !== 'tasks')) assert.equal(press({ tab }), true, `n on ${tab}`);
  assert.equal(press({ tab: 'home', key: 'N' }), true);
});

test('n on Tasks stays "new ticket": the note box does not claim it', () => {
  assert.equal(press({ tab: 'tasks' }), false);
  assert.equal(press({ tab: 'tasks', key: 'N' }), false);
});

test('n never opens the note box while typing, under a dialog, with a modifier or for another key', () => {
  assert.equal(press({ typing: true }), false);
  assert.equal(press({ dialogOpen: true }), false);
  for (const mod of ['metaKey', 'ctrlKey', 'altKey']) assert.equal(press({ [mod]: true }), false, mod);
  assert.equal(press({ key: 'm' }), false);
});

test('a note records the page it came from; the page survives a reload of the doc', () => {
  const doc = { meta: {}, sections: [] };
  const note = addFreeNote(doc, { text: 'From the board', project: 'bakery', page: pageLabel('tasks') });
  assert.equal(note.page, 'Tasks');
  assert.equal(pageLabel('nope'), null);
  const kept = normalizeFreeNotes(JSON.parse(JSON.stringify(doc.meta.freeNotes)));
  assert.equal(kept[0].page, 'Tasks');
  assert.deepEqual(freeNoteErrors(doc.meta.freeNotes), []);
  assert.ok(freeNoteErrors([{ ...doc.meta.freeNotes[0], page: 3 }]).some(e => /page must be a string/.test(e)));
  assert.equal('page' in addFreeNote(doc, { text: 'No page', project: 'bakery' }), false);
});
