// home-inspector-state.js — which state the right panel (the inspector) takes (PRO146, AGE483). Pure, so a node test can run it.

/** Pages where the panel starts shut: Checks has its own detail pane and wants the width (board AGE433). */
export const CLOSED_FIRST_PAGES = Object.freeze(['checks']);

/** Tabs of the panel whose content follows the place last selected on Home (the rest do not depend on a place). */
export const FOLLOW_HOME_TABS = Object.freeze(['work', 'talks', 'tickets']);

export function startsClosed(tab) { return CLOSED_FIRST_PAGES.includes(tab); }

/**
 * Whether the panel shows. The desktop column follows one saved choice for every page, except a page that starts
 * closed: there it is shut on arrival and only `visit` (opened or shut by hand during this stay, never saved) counts.
 * The narrow (< 900 px) sheet starts shut and is never saved.
 * @param {{ narrow: boolean, saved: string|null, sheetOpen: boolean, tab?: string, visit?: boolean|null }} s
 */
export function inspectorShouldOpen({ narrow, saved, sheetOpen, tab, visit = null }) {
  if (narrow) return !!sheetOpen;
  if (startsClosed(tab)) return visit === true;
  return saved !== 'closed';
}

/** Does a hand toggle on this page change the saved choice? Not on a page that starts closed, so Checks never closes the panel everywhere else. */
export function toggleIsSaved(tab) { return !startsClosed(tab); }

/** The line a place-following tab shows off Home: which place it follows, or that none was picked. `name` is the selected place's name or null. */
export function followNote(name) {
  return name
    ? `Showing the place last selected on Home: ${name}. Pick another on Home.`
    : 'No place is selected on Home, so this shows everything. Pick a place on Home to narrow it.';
}
