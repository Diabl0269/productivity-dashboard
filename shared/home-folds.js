/**
 * AGE196: the state of the foldable sections of How it runs (pure, no DOM). Every section registers a
 * { isOpen(), setOpen(on), alive() } handle; one "collapse all / expand all" button reads `allLabel()` and calls `toggleAll()`.
 */
export function createFoldSet() {
  const folds = new Set();
  const live = () => { for (const f of [...folds]) if (f.alive && !f.alive()) folds.delete(f); return [...folds]; };
  return {
    add(f) { folds.add(f); return () => folds.delete(f); },
    size: () => live().length,
    anyOpen: () => live().some(f => f.isOpen()),
    /** Close every section when any is open, else open every one. Returns the new state (true = open). */
    toggleAll() {
      const open = !live().some(f => f.isOpen());
      for (const f of live()) f.setOpen(open);
      return open;
    },
    /** What the one button offers next. */
    allLabel() { return live().some(f => f.isOpen()) ? 'Collapse all' : 'Expand all'; },
  };
}

/**
 * PRO148: what a remembered fold map (JSON text from localStorage) says: { [id]: open } for the ids given, true for any id
 * it does not name or names with anything but `false`. Bad or missing text means everything open.
 */
export function parseFoldMap(raw, ids) {
  let saved = {};
  try {
    const v = JSON.parse(raw || '{}');
    if (v && typeof v === 'object' && !Array.isArray(v)) saved = v;
  } catch { /* nothing remembered */ }
  return Object.fromEntries(ids.map(id => [id, saved[id] !== false]));
}
