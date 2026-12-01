/**
 * cli/lib/report-link.js
 * AGE304 (bug kind report-not-linked): a ticket whose title promises a report hands over the report,
 * not only summary lines. `ch tasks review` refuses such a ticket when it holds no link (a published
 * page, a PR) and no evidence file, unless --allow-no-report "<why>" says why there is none.
 */

const REPORT_TITLE = /\breports?\b/i;

/** Returns the refusal text, or null when the ticket may go to review. */
export function reportLinkProblem({ id, title, links, newLinks, evidence, allow }) {
  if (!REPORT_TITLE.test(String(title || ''))) return null;
  if (allow) return null;
  const hasLink = [...(links || []), ...(newLinks || [])].some(l => l && /^https?:\/\//i.test(l.url || ''));
  if (hasLink || (evidence || []).length) return null;
  return `${id} promises a report ("${title}") but has no link or evidence file, so there is nothing to open. Publish the report and pass --add-link <url> --link-label "<report name>" (or attach --evidence <path>), or --allow-no-report "<why there is no page to open>".`;
}
