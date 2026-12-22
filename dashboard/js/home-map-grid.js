// home-map-grid.js — the two ways the Home map fills a rectangle with boxes. Pure: no DOM.
//
//   treemap(weights, rect, gap)  -> rects that fill it, sized by weight, in order
//   grid(n, rect, opts)          -> { rects, more, moreRect }: equal tiles, with a place kept for "+k more"

export const GAP = 14; // between main boxes
const MINI_GAP = 6;

/** Ordered binary treemap: keeps the config's order, cuts along the longer side at the weight's middle. */
export function treemap(weights, rect, gap = GAP) {
  const out = new Array(weights.length);
  const place = (from, to, r) => {
    if (to - from === 1) { out[from] = r; return; }
    const total = weights.slice(from, to).reduce((a, b) => a + b, 0);
    let acc = 0;
    let cut = from + 1;
    let best = Infinity;
    for (let i = from; i < to - 1; i++) {
      acc += weights[i];
      const d = Math.abs(acc - total / 2);
      if (d < best) { best = d; cut = i + 1; }
    }
    const share = weights.slice(from, cut).reduce((a, b) => a + b, 0) / total;
    if (r.w >= r.h) {
      const w1 = Math.round((r.w - gap) * share);
      place(from, cut, { x: r.x, y: r.y, w: w1, h: r.h });
      place(cut, to, { x: r.x + w1 + gap, y: r.y, w: r.w - w1 - gap, h: r.h });
    } else {
      const h1 = Math.round((r.h - gap) * share);
      place(from, cut, { x: r.x, y: r.y, w: r.w, h: h1 });
      place(cut, to, { x: r.x, y: r.y + h1 + gap, w: r.w, h: r.h - h1 - gap });
    }
  };
  if (weights.length) place(0, weights.length, rect);
  return out;
}

/**
 * A tidy grid of n equal tiles in rect, filled row by row from the top left. Picks the column count whose tiles
 * come closest to `aspect` (width / height) without going under minW x minH. When n tiles cannot fit, it shows
 * as many as fit, the last place being kept for a "+k more" tile.
 * @returns {{ rects: object[], more: number, moreRect: object|null }}
 */
export function grid(n, rect, { gap = MINI_GAP, minW = 92, minH = 26, maxH = Infinity, aspect = 3 } = {}) {
  if (n <= 0 || rect.w < minW || rect.h < minH) return { rects: [], more: Math.max(0, n), moreRect: null };
  let best = null;
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols);
    const tw = (rect.w - (cols - 1) * gap) / cols;
    const th = Math.min(maxH, (rect.h - (rows - 1) * gap) / rows);
    if (tw < minW || th < minH) continue;
    const score = Math.abs(Math.log((tw / th) / aspect));
    if (!best || score < best.score - 1e-9) best = { cols, rows, tw, th, score };
  }
  let shown = n;
  let more = 0;
  if (!best) {
    const cols = Math.max(1, Math.floor((rect.w + gap) / (minW + gap)));
    const rows = Math.max(1, Math.floor((rect.h + gap) / (minH + gap)));
    const tw = (rect.w - (cols - 1) * gap) / cols;
    const th = Math.min(maxH, (rect.h - (rows - 1) * gap) / rows);
    best = { cols, rows, tw, th };
    shown = Math.max(0, cols * rows - 1);
    more = n - shown;
  }
  const at = i => ({
    x: Math.round(rect.x + (i % best.cols) * (best.tw + gap)),
    y: Math.round(rect.y + Math.floor(i / best.cols) * (best.th + gap)),
    w: Math.floor(best.tw),
    h: Math.floor(best.th),
  });
  const rects = [];
  for (let i = 0; i < shown; i++) rects.push(at(i));
  return { rects, more, moreRect: more ? at(shown) : null };
}
