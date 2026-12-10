// home-map-links.js — what the Home map's boxes talk to (AGE409, AGE407): the config's cables worked out per level,
// with a plain sentence for each. Pure: no DOM, tested in node.
//
//   visibleAt(config, depth, zoomId, boxId) -> the box of that depth (0 group, 1 area, 2 part) holding boxId, only
//                                              when it sits under the zoomed box (null = the whole map), else null
//   levelLinks(config, kind, zoomId, ids)   -> [{ a, b, forward, back, label, labels }] one per pair of drawn boxes
//   linksOf(config, boxId)                  -> [{ id, name, out, in, lines }] what a box (and everything in it) talks to
//   linkLine(config, cable)                 -> "AI assistant -> API server: AI request"

const DEPTH = { system: 0, group: 1, area: 2 };
const MAX_LABELS = 2;

function chain(config, id) {
  for (const g of config?.groups || []) {
    if (g.id === id) return [g];
    for (const a of g.areas || []) {
      if (a.id === id) return [g, a];
      for (const p of a.parts || []) if (p.id === id) return [g, a, p];
    }
  }
  return [];
}

export function visibleAt(config, depth, zoomId, boxId) {
  const c = chain(config, boxId);
  if (c.length <= depth) return null;
  if (zoomId && !c.some(x => x.id === zoomId)) return null;
  return c[depth].id;
}

const nameOf = (config, id) => chain(config, id).pop()?.name || id;

/** A cable as one plain line: "From -> To: label". */
export function linkLine(config, cable) {
  return `${nameOf(config, cable.from)} → ${nameOf(config, cable.to)}${cable.label ? `: ${cable.label}` : ''}`;
}

function shortLabel(cables) {
  const summaries = [...new Set(cables.map(c => c.summary).filter(Boolean))];
  const words = summaries.length ? summaries : [...new Set(cables.map(c => c.label).filter(Boolean))];
  if (!words.length) return '';
  const shown = words.slice(0, MAX_LABELS).join(' · ');
  return words.length > MAX_LABELS ? `${shown} +${words.length - MAX_LABELS}` : shown;
}

/** One link per pair of boxes drawn at this level (`ids` = the drawn box ids); both directions merge into one. */
export function levelLinks(config, kind, zoomId, ids) {
  const depth = DEPTH[kind];
  const drawn = new Set(ids);
  const pairs = new Map();
  for (const cable of config?.cables || []) {
    const from = visibleAt(config, depth, zoomId, cable.from);
    const to = visibleAt(config, depth, zoomId, cable.to);
    if (!from || !to || from === to || !drawn.has(from) || !drawn.has(to)) continue;
    const [a, b] = from < to ? [from, to] : [to, from];
    const key = `${a}|${b}`;
    if (!pairs.has(key)) pairs.set(key, { a, b, forward: false, back: false, cables: [] });
    const p = pairs.get(key);
    if (from === a) p.forward = true; else p.back = true;
    p.cables.push(cable);
  }
  return [...pairs.values()].map(p => ({
    a: p.a, b: p.b, forward: p.forward, back: p.back,
    label: shortLabel(p.cables), labels: p.cables.map(c => linkLine(config, c)),
  }));
}

/** Everything outside a box that the box (or anything inside it) talks to, for the "Talks to" panel. */
export function linksOf(config, boxId) {
  const inside = id => chain(config, id).some(x => x.id === boxId);
  const out = new Map();
  for (const cable of config?.cables || []) {
    const fromIn = inside(cable.from);
    const toIn = inside(cable.to);
    if (fromIn === toIn) continue;
    const other = fromIn ? cable.to : cable.from;
    // Name the other end at the same depth as the box, so a group talks to groups and a part to parts.
    const depth = Math.min(chain(config, boxId).length, chain(config, other).length) - 1;
    const oid = chain(config, other)[depth]?.id || other;
    if (!out.has(oid)) out.set(oid, { id: oid, name: nameOf(config, oid), out: false, in: false, lines: [] });
    const row = out.get(oid);
    if (fromIn) row.out = true; else row.in = true;
    row.lines.push(linkLine(config, cable));
  }
  return [...out.values()];
}
