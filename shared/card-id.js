/**
 * The ephemeral id cards, selection and keyboard hold for a row (never saved to tasks.json).
 * A counter, never reset, so no two rows share one (PRO242: `Date.now() + Math.random()`
 * has only about 4096 distinct values per millisecond).
 */
let last = 0;

export function nextCardId() {
  return ++last;
}
