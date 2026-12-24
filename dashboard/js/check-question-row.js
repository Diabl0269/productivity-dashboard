// check-question-row.js — BAC305: the check list rows that stand for a question (shared/check-list-rows.js). Marked
// "Question", no tick box; the question's own card (asks-strip.js renderAskCard) is drawn in the row and answered there.

import { renderAskCard } from './asks-strip.js';
import { el } from './run-plan-util.js';

/**
 * The row for one 'question' | 'settled' | 'answered' | 'ask' entry. `noteCell` is the check's note column (none for a
 * question with no check).
 */
export function questionRow(ctx, task, entry, noteCell = null) {
  const row = el('div', `rp-check-row rp-check-question rp-check-question-${entry.type}`);
  row.appendChild(el('div', 'rp-check-pass'));
  const what = el('div', 'rp-check-what');
  what.appendChild(el('span', 'rp-chip rp-ask-kind rp-check-q-chip', 'Question'));
  if (entry.check) what.appendChild(el('span', null, entry.check.text));
  if (entry.type === 'settled') what.appendChild(el('div', 'rp-check-muted', 'Answered by the question above'));
  else if (entry.type === 'answered') what.appendChild(el('div', 'rp-check-muted', `Answered: ${entry.label}`));
  else {
    const list = el('ol', 'rp-review-list rp-check-q-card');
    // Its own surface name: a text box opened here does not open on the same question's other card too.
    list.appendChild(renderAskCard(ctx.getState?.(), entry.card, ctx.redraw, `${ctx.surface || 'plan'}-grid-${task.taskId}`));
    what.appendChild(list);
  }
  row.appendChild(what);
  row.appendChild(noteCell || el('div', 'rp-check-notes'));
  return row;
}
