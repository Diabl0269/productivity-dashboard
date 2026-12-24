/**
 * shared/check-list-rows.js — BAC305: the rows of a ticket's check list, so what is counted is what is drawn
 * (bug kind: counted-but-not-shown). Every check is one row, whatever an open question says about it: an unticked
 * check a question links draws the question in its place. The ticket family's other open questions follow as rows
 * of their own, not counted. Pure (no fs, no DOM).
 */

/** The handle of a decision card (shared/asks.js groupAsks): every ticket and ask key on it. */
export const askHandle = card => card.members.map(m => `${m.id}#${m.key}`).join('+');

/**
 * @param {object} o
 * @param {string} o.taskId the ticket whose list this is
 * @param {Array} o.checks its checks
 * @param {Array} [o.asks] EVERY open question card (a link can come from another ticket's question)
 * @param {Array} [o.familyAsks] the open question cards of this ticket (an epic: and of its children)
 * @param {(handle: string) => ({label: string}|null)} [o.held] the answer still waiting for its Undo, per card handle
 * @returns {Array<{type: 'check'|'question'|'settled'|'answered'|'ask', counted: boolean, check?: object, index?: number, card?: object, handle?: string, label?: string}>}
 *   'question': the linked check's row draws the card. 'settled': a second check of the same question. 'answered':
 *   the answer is waiting, nothing to do here. 'ask': a question with no check, listed after them.
 */
export function checkListRows({ taskId, checks, asks = [], familyAsks = [], held = () => null }) {
  const drawn = new Set();
  const rows = (checks || []).map((check, index) => {
    const row = { check, index, counted: true };
    const card = check.checked || check.handedTo ? null
      : asks.find(c => (c.checkRefs || []).some(r => r.id === taskId && r.text === check.text));
    if (!card) return { ...row, type: 'check' };
    const handle = askHandle(card);
    const waiting = held(handle);
    const first = !drawn.has(handle);
    drawn.add(handle);
    if (waiting) return { ...row, type: 'answered', card, handle, label: waiting.label };
    return { ...row, type: first ? 'question' : 'settled', card, handle };
  });
  for (const card of familyAsks) {
    const handle = askHandle(card);
    if (drawn.has(handle) || held(handle)) continue;
    drawn.add(handle);
    rows.push({ type: 'ask', counted: false, card, handle });
  }
  return rows;
}
