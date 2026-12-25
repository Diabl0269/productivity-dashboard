/**
 * shared/ask-auto-merge.js — may a merge question be merged by automation once Tal picks A?
 *
 * `ch tasks ask --merge-pr` stores `autoMerge: true` only for an unconditional question about one PR
 * with a plain "A: Merge", and `mergeHead`, the PR's head commit at filing time. The answer records
 * `answeredVia` (dashboard / cli). The merging itself lives in the caller's automation, which needs
 * all of these; anything missing means no merge. Pure (no fs, no DOM).
 */

const SHA_RE = /^[0-9a-f]{40}$/;
// "Merge once CI is green", "after FRO12 lands", "if the sound is right": not an unconditional yes.
const CONDITION_RE = /\b(once|after|if|then|unless|until|wait)\b/i;
const PLAIN_MERGE_RE = /^merge( it| now)?\.?$/i;

/** Is `text` the whole text of a plain "Merge" option? */
export const isPlainMergeOption = (text) => PLAIN_MERGE_RE.test(String(text ?? '').trim());

/** A full lower-case commit sha, or '' when `v` is not one. */
export function cleanSha(v) {
  const s = String(v ?? '').trim().toLowerCase();
  return SHA_RE.test(s) ? s : '';
}

/** Why this merge question must not be auto-merged, else ''. */
export function autoMergeProblem({ text, details, options, mergePr } = {}) {
  if (!mergePr) return 'not a merge question';
  const a = (options || []).find(o => o.key === 'A');
  if (!a || !isPlainMergeOption(a.text)) return 'option A is not a plain "Merge"';
  const all = [text, details, ...(options || []).map(o => o.text)].map(x => String(x ?? '')).join('\n');
  const cond = CONDITION_RE.exec(all);
  if (cond) return `it has a condition word ("${cond[1]}")`;
  const own = /\/pull\/(\d+)/.exec(String(mergePr))?.[1];
  const other = [...all.matchAll(/(?:#|\/pull\/|\bPR\s+)(\d+)/g)].find(m => m[1] !== own);
  if (other) return `it names another PR or number (#${other[1]})`;
  return '';
}
