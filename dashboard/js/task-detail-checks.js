// task-detail-checks.js — PRO162: the review checks inside the ticket window. It draws the Plan page's own
// check grid (run-plan-review.js renderCheckGrid), so the window shows every part of a check the Plan shows:
// picture, video, audio, design link, badges, build and project buttons, notes. One renderer, two places.

import { renderCheckGrid } from './run-plan-review.js';
import { createPlanCtx } from './run-plan-page.js';
import { stateToDoc } from './epic-ready-ui.js';
import { openTicket } from './ticket-id-button.js';

/**
 * The check grid for one ticket, wired for the window: `refresh` redraws the window after a tick.
 * @param {object} task
 * @param {{ getState: () => object, refresh: () => void, toast: (m: string) => void }} opts
 */
export function buildCheckGrid(task, { getState, refresh, toast }) {
  const ctx = createPlanCtx({ getState, toast, openTicket, redraw: refresh, surface: 'ticket' });
  ctx.doc = stateToDoc(getState() || {});
  ctx.checkRefresh = refresh;
  const grid = renderCheckGrid(ctx, task);
  grid.classList.add('td-check-grid');
  return grid;
}
