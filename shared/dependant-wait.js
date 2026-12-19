/**
 * AGE399 (restart-without-progress): a ticket reaching review counts as done for `blockedBy`, so a follow-up that
 * waits on Tal's pick or listen to the new check reads runnable and an automatic run starts it with nothing to build
 * (BAC225 2026-12-08; FRO1466 2026-12-09 and 12-10). `ch tasks review` calls this to name the follow-ups that still
 * need a linked ask (`ch tasks ask <id> ... --link-check <ticket>:<n> --tag unblocks`, which sets `waitingOn`).
 */
import { isGatingCheck } from './pick-gate.js';

const FINISHED = new Set(['done', 'review', 'archive']);

/** Ids of open tickets blocked by `taskId` that carry no waiting-on and no open ask, when `checkTexts` holds a pick or a listen. */
export function dependantsNeedingAsk(doc, taskId, checkTexts = []) {
  if (!(checkTexts || []).some(text => isGatingCheck({ text }))) return [];
  const out = [];
  for (const sec of doc.sections || []) {
    if (FINISHED.has(sec.id)) continue;
    for (const t of sec.tasks || []) {
      if (t.type === 'epic' || t.checked || !(t.blockedBy || []).includes(taskId)) continue;
      const waits = typeof t.waitingOn === 'string' && t.waitingOn.trim();
      if (!waits && !(t.asks || []).some(a => a && a.state === 'open')) out.push(t.id);
    }
  }
  return out;
}
