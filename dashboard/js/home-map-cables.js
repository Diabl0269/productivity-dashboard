// home-map-cables.js — the arrows of one Home map level (AGE407). Every connection between two drawn boxes is an
// arrow from the edge of one to the edge of the other, with its verb beside it, however far apart they sit. The
// words come from the config's cables (`label`, or `summary` between groups); the pairs from shared/home-map-links.js.
//
//   routeBetween(ra, rb)                  -> { x1, y1, x2, y2 } | null: the centre-to-centre line clipped to both edges
//   arrowWords(nameA, nameB, link)       -> the arrow in a sentence, for screen readers and the key-stepped arrows (AGE411)
//   buildCables(layout, config)           -> { svg, labels: [span], arrows: [{ a, b, words, els }], talks: Map(id -> [{ id, name, label }]) }

import { levelLinks } from '../../shared/home-map-links.js';

const SVG = 'http://www.w3.org/2000/svg';
const HEAD = 9; // arrowhead length
const MIN_LEN = 14; // a connection shorter than this is not drawn (boxes touching)

/** The line from the centre of `ra` to the centre of `rb`, cut where it leaves one box and enters the other. */
export function routeBetween(ra, rb) {
  const ca = { x: ra.x + ra.w / 2, y: ra.y + ra.h / 2 };
  const cb = { x: rb.x + rb.w / 2, y: rb.y + rb.h / 2 };
  const dx = cb.x - ca.x;
  const dy = cb.y - ca.y;
  if (!dx && !dy) return null;
  const edge = (r) => Math.min(dx ? (r.w / 2) / Math.abs(dx) : Infinity, dy ? (r.h / 2) / Math.abs(dy) : Infinity);
  const ta = edge(ra);
  const tb = edge(rb);
  if (ta + tb >= 1 - MIN_LEN / Math.hypot(dx, dy)) return null; // no room between them
  return {
    x1: Math.round(ca.x + dx * ta), y1: Math.round(ca.y + dy * ta),
    x2: Math.round(cb.x - dx * tb), y2: Math.round(cb.y - dy * tb),
  };
}

/** True when the segment passes through the inside of `r` (touching an edge does not count). */
export function crosses(route, r) {
  const { x1, y1, x2, y2 } = route;
  let t0 = 0;
  let t1 = 1;
  for (const [p, q] of [[-(x2 - x1), x1 - (r.x + 1)], [x2 - x1, r.x + r.w - 1 - x1], [-(y2 - y1), y1 - (r.y + 1)], [y2 - y1, r.y + r.h - 1 - y1]]) {
    if (p === 0) { if (q < 0) return false; continue; }
    const t = q / p;
    if (p < 0) { if (t > t1) return false; t0 = Math.max(t0, t); } else { if (t < t0) return false; t1 = Math.min(t1, t); }
  }
  return t0 < t1;
}

function node(tag, attrs) {
  const n = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs || {})) n.setAttribute(k, v);
  return n;
}

/** A triangle with its tip at (x, y), pointing along the line that arrives there from (fx, fy). */
function head(x, y, fx, fy) {
  const len = Math.hypot(x - fx, y - fy) || 1;
  const ux = (x - fx) / len;
  const uy = (y - fy) / len;
  const bx = x - ux * HEAD;
  const by = y - uy * HEAD;
  const pts = [[x, y], [bx - uy * HEAD * 0.45, by + ux * HEAD * 0.45], [bx + uy * HEAD * 0.45, by - ux * HEAD * 0.45]];
  return node('polygon', { points: pts.map(p => p.map(Math.round).join(',')).join(' ') });
}

/** "A to B: verb", "B to A: verb" or "A and B: verb, both ways". */
export function arrowWords(nameA, nameB, l) {
  const verb = l.label ? `: ${l.label}` : '';
  if (l.forward && l.back) return `${nameA} and ${nameB}${verb}, both ways`;
  return l.back && !l.forward ? `${nameB} to ${nameA}${verb}` : `${nameA} to ${nameB}${verb}`;
}

export function buildCables(layout, config) {
  const rects = new Map(layout.boxes.map(b => [b.id, b.rect]));
  const links = levelLinks(config, layout.kind, layout.zoom, [...rects.keys()]);
  const svg = node('svg', { class: 'hmm-cables', width: layout.W, height: layout.H, 'aria-hidden': 'true' });
  const labels = [];
  const arrows = [];
  const talks = new Map();
  const nameOf = id => layout.boxes.find(b => b.id === id)?.box.name || id;
  const add = (from, to, label) => {
    if (!talks.has(from)) talks.set(from, []);
    talks.get(from).push({ id: to, name: nameOf(to), label });
  };
  for (const l of links) {
    add(l.a, l.b, l.label);
    add(l.b, l.a, l.label);
    const words = arrowWords(nameOf(l.a), nameOf(l.b), l);
    const route = routeBetween(rects.get(l.a), rects.get(l.b));
    if (!route) { arrows.push({ a: l.a, b: l.b, words, els: [] }); continue; } // too close to draw, still reachable by key
    // A line that would run behind a third box is dashed, and its words sit just outside the box it leaves.
    const behind = layout.boxes.some(o => o.id !== l.a && o.id !== l.b && crosses(route, o.rect));
    const g = node('g', { class: `hmm-arrow${behind ? ' hmm-behind' : ''}` });
    g.dataset.a = l.a;
    g.dataset.b = l.b;
    g.appendChild(node('line', { x1: route.x1, y1: route.y1, x2: route.x2, y2: route.y2 }));
    if (l.forward) g.appendChild(head(route.x2, route.y2, route.x1, route.y1));
    if (l.back) g.appendChild(head(route.x1, route.y1, route.x2, route.y2));
    svg.appendChild(g);
    const els = [g];
    if (l.label) {
      const span = document.createElement('span');
      span.className = 'hmm-arrow-label';
      span.textContent = l.label;
      span.title = l.labels.join('\n');
      span.dataset.a = l.a;
      span.dataset.b = l.b;
      span.dataset.dir = Math.abs(route.x2 - route.x1) >= Math.abs(route.y2 - route.y1) ? 'h' : 'v'; // beside the line, never on it
      const len = Math.hypot(route.x2 - route.x1, route.y2 - route.y1);
      let t = behind ? Math.min(0.5, 30 / Math.max(len, 1)) : 0.5;
      const band = layout.window?.rule ? layout.window.rule.y + 9 : 0; // PRO225: an arrow out of the strip says its verb in the free row above it
      if (band > Math.min(route.y1, route.y2) && band < Math.max(route.y1, route.y2)) {
        t = (band - route.y1) / (route.y2 - route.y1);
        span.dataset.dir = 'v';
      }
      span.style.left = `${Math.round(route.x1 + (route.x2 - route.x1) * t)}px`;
      span.style.top = `${Math.round(route.y1 + (route.y2 - route.y1) * t)}px`;
      span.style.maxWidth = `${Math.round(Math.max(96, Math.min(220, len)))}px`;
      labels.push(span);
      els.push(span);
    }
    arrows.push({ a: l.a, b: l.b, words, els });
  }
  return { svg, labels, arrows, talks };
}
