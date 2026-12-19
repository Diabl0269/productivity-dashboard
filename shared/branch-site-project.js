/**
 * shared/branch-site-project.js: FRO2462, which ticket project a review check belongs to, for the
 * "Run site and open" (config.json `branchSites`) match. Pure (no fs, no DOM).
 * An epic card rolls up its children's checks as "<ID>: text"; such a check belongs to that child's
 * project, not the epic's, so a frontend ticket's check never gets the site button because its epic
 * is a website one. Without a leading id the card's own ticket decides.
 */

import { splitLeadingTicketId } from './leading-ticket-id.js';

/**
 * The project of the ticket a check is about, or '' when unknown.
 * @param {{text?: string}} check
 * @param {{taskId?: string, project?: string}} card the review card's ticket
 * @param {Array<{id: string, project?: string}>} tickets every ticket (doc shape)
 */
export function checkTicketProject(check, card, tickets = []) {
  const byId = (id) => (tickets || []).find(t => t && t.id === id);
  const lead = splitLeadingTicketId(check?.text);
  const leadTicket = lead ? byId(lead.id) : null;
  if (leadTicket) return typeof leadTicket.project === 'string' ? leadTicket.project : '';
  if (typeof card?.project === 'string' && card.project) return card.project;
  const own = card?.taskId ? byId(card.taskId) : null;
  return typeof own?.project === 'string' ? own.project : '';
}

/**
 * FRO3020: the "Run site and open" button shows once per card and branch/project, on the first held check
 * that asks for it, not on every check of the card. `claimed` is the card's own Set.
 * @returns {boolean} true when this check may carry the button
 */
export function claimSiteButton(claimed, check, project) {
  const branch = check?.heldPr?.branch;
  if (!branch || !project) return false;
  const key = `${branch}\0${project}`;
  if (claimed.has(key)) return false;
  claimed.add(key);
  return true;
}
