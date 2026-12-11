// home-inspector-state.js — which state the Home inspector takes (PRO146). Pure, so a node test can run it.

/** Whether the inspector shows: the desktop column follows the saved choice; the narrow (< 900 px) sheet starts shut and is never saved. */
export function inspectorShouldOpen({ narrow, saved, sheetOpen }) {
  return narrow ? !!sheetOpen : saved !== 'closed';
}
