/**
 * cli/lib/late-held-pr.js
 * A PR linked to a ticket AFTER its review (`ch tasks update --add-link`, `ch tasks ask --merge-pr`)
 * was never seen by the review gate, so its checks had no heldPr and Open project opened a build
 * without the feature. While the PR is OPEN, label them the way `review --held-pr` would.
 */
import { buildAppForPr, heldPrCandidates, stampHeldPr } from '../../shared/held-pr.js';
import { mergePrError } from '../../shared/asks.js';
import { epicOf } from '../../shared/review.js';
import { ghPrState } from './open-pr-gate.js';
import { printErr } from './output.js';

/**
 * Stamp `task`'s unticked checks (and its epic's copies) when `url` is an open PR. Asks gh only when
 * some check could change. A gh failure warns and changes nothing. Returns the number of checks changed.
 */
export function stampLinkedPr(doc, task, url, { buildApp, today } = {}) {
  if (mergePrError(url)) return 0;
  const epic = epicOf(doc, task)?.task;
  const { own, rolled } = heldPrCandidates(task, epic);
  if (![...own, ...rolled].some(c => !c.heldPr?.buildApp)) return 0;
  const s = ghPrState(url);
  if (s.error) { printErr(`warning: could not check ${url} (${s.error}); its checks were not labelled "not merged". Run the command again later.`); return 0; }
  if (s.state !== 'OPEN') return 0;
  const n = stampHeldPr({ task, epic, pr: url, branch: s.branch, buildApp: buildApp || buildAppForPr(doc, url) });
  if (n.rolled) epic.updated = today;
  return n.own + n.rolled;
}
