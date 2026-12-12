/**
 * shared/pick-close-guard.js (PRO180): a design pick that has a board cannot be closed until Tal's answer is
 * on it, else the board drops out of his sight and the builds wait on a question he never saw. Pure.
 */
import { isDesignPick, isPickGate } from './pick-gate.js';
import { boardLink } from './pick-without-board.js';

/** How `--allow-unanswered-pick` is recorded in the ticket's decisions; a recorded one keeps the ticket closable. */
export const UNANSWERED_PICK_ALLOWED = 'Closed without an answer on the pick (--allow-unanswered-pick): ';

// Decisions carry no author, so only wording that attributes the answer to Tal counts. A session's own
// bookkeeping ("No 'How to check it' line", "filed as", "closed: ...") does not.
const TAL_DECISION = [
  /^Tal \d{4}-\d{2}-\d{2}: asked "/, // written by resolveAsk when an ask is answered
  /(?<!\b(?:until|when|once|if|before|after)\s)\bTal(?:\s*\([^)]*\))?\s+(?:has\s+)?(?:picked|chose|answered|commented|approved|agreed|OK['’]?d|said)\b/i,
  /\(Tal\b[^)]*\d{4}-\d{2}-\d{2}[^)]*\)/, // "Design decision (Tal, 2026-10-13, board comment): ..."
];

const ANSWERED = new Set(['answered', 'done']);

/** Is Tal's answer on the ticket: an answered question of its own, or a decision that records his words? */
export function hasRecordedAnswer(task) {
  // A merge question is about a PR, not the pick.
  if ((task?.asks || []).some(a => a && !a.mergePr && ANSWERED.has(a.state))) return true;
  if ((task?.resolvedAsks || []).some(r => r && r.kind === 'left' && ANSWERED.has(r.state))) return true;
  return (task?.decisions || []).some(d => TAL_DECISION.some(re => re.test(String(d?.text || ''))));
}

/**
 * Why `task` must not be closed (done, review or archive), or '' when it may. Only tickets that ask Tal
 * (Co-task design picks) with an artifact board; a "Design:" ticket an agent builds is not one.
 */
export function unansweredPickBlock(task) {
  if (!isPickGate(task) || !isDesignPick(task)) return '';
  const board = boardLink(task);
  if (!board || hasRecordedAnswer(task)) return '';
  if ((task.decisions || []).some(d => String(d?.text || '').startsWith(UNANSWERED_PICK_ALLOWED))) return '';
  const id = task.taskId || task.id;
  return `${id} is a design pick with a board and no recorded answer: closing it would take the board out of Tal's sight. Ask him instead:\n`
    + `  ch tasks ask ${id} "<question, max 140 chars>" --details "<at least 60 chars: what to open, why it matters>" --option "A: ..." --option "B: ..." --board ${board.url} --tag unblocks\n`
    + `Already answered (a board comment)? Record it first: ch tasks update ${id} --decision "Tal picked <choice> on the board (<date>)".\n`
    + 'To close it unanswered anyway: --allow-unanswered-pick "<why>".';
}
