// ask-start-now.js (AGE353) — a "Needs you at the Mac" card answered "A: Start it now" opens the session at once.
// Autorun (the suite's computer-use-card.mjs) files the card; its dispatcher also opens the session up to 10 minutes later,
// unless the stored answer carries START_NOW_MARK, which it reads as already started.

export const MAC_CARD_PREFIX = 'Needs you at the Mac';
export const START_NOW_MARK = '(opened from the card)';

/** FRO3069: "Run X. Done?" answered "I ran it" (with or without its "A: " key): a confirmation, nothing to file. */
export function ranIt(question, answer) {
  return /\bdone\?\s*$/i.test(String(question || '').trim()) && /^(?:[A-Z]: )?I ran it\b/i.test(String(answer || '').trim());
}

/** PRO212, FRO3069: a stored answer that only started a session (A on a Mac card) or confirmed a run ("I ran it"): nothing to file from it. */
export function startsSession(question, answer) {
  return (String(question || '').startsWith(MAC_CARD_PREFIX) && /^A: Start it now\b/i.test(String(answer || ''))) || ranIt(question, answer);
}

/** Walk parentId up from the ticket to the nearest epic; falls back to the direct parent, else ''. */
export function parentEpicId(tasksBySection, ticketId) {
  const byId = new Map();
  for (const list of Object.values(tasksBySection || {})) for (const t of list || []) if (t?.taskId) byId.set(t.taskId, t);
  let cur = byId.get(ticketId);
  let direct = '';
  for (let i = 0; cur && cur.parentId && i < 10; i++) {
    direct = direct || cur.parentId;
    const p = byId.get(cur.parentId);
    if (!p) break;
    if (p.type === 'epic') return p.taskId;
    cur = p;
  }
  return direct;
}

/**
 * The prompt to open right away when `card` (its text and first ticket id) is a Needs-you-at-the-Mac card and `optionKey`
 * is its A (Start it now) option; else null. Needs the ticket's parent epic.
 */
export function startNowPrompt(tasksBySection, card, optionKey) {
  if (!String(card?.text || '').startsWith(MAC_CARD_PREFIX)) return null;
  if (String(optionKey).toUpperCase() !== 'A') return null;
  const option = (card.options || []).find(o => String(o.key).toUpperCase() === 'A');
  if (option && !/^start it now/i.test(String(option.text || '').trim())) return null;
  const id = card.ids?.[0];
  const epic = id ? parentEpicId(tasksBySection, id) : '';
  return id && epic ? `/ship-task ${epic} ${id}` : null;
}

/** The text stored as the answer: the option's own text plus the mark. */
export function startNowAnswer(card) {
  const o = (card?.options || []).find(x => String(x.key).toUpperCase() === 'A');
  return `A: ${o?.text || 'Start it now'} ${START_NOW_MARK}`;
}
