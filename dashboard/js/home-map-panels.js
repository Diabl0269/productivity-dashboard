// home-map-panels.js — the drawing inside a window panel of the Home map (PRO225): a few faint shapes that say which
// part of the app a box is before you read its name. Decoration only: aria-hidden, no pointer events, neutral
// colours (green, amber and red mean health on this map), and it never sits under a name or a part.
//
//   panelArt(b) -> svg | null for a box of home-map-window.js, by its `panel`:
//      list    a search field over rows            canvas  wires between the parts, a small overview map
//      chat    messages and the field you type in  tracks  a ruler, track heads and lanes, the play line
//      faders  channel strips: pan, fader, meter   toolbar only its buttons' icons (CSS)
//   What sits in `room` or the last row gives way to the epic lines and counts when Show work is on (hmp-fill).

const SVG = 'http://www.w3.org/2000/svg';

function add(parent, tag, cls, attrs) {
  const n = document.createElementNS(SVG, tag);
  if (cls) n.setAttribute('class', cls);
  for (const [k, v] of Object.entries(attrs || {})) n.setAttribute(k, v);
  parent.appendChild(n);
  return n;
}
const bar = (p, cls, x, y, w, h, rx = 2) => add(p, 'rect', cls, { x, y, width: Math.max(0, w), height: Math.max(0, h), rx });
const line = (p, cls, x1, y1, x2, y2) => add(p, 'line', cls, { x1, y1, x2, y2 });

const ART = {
  list(back, fill, { room }) {
    if (room.h < 18) return;
    bar(fill, 'hmp-edge', room.x, room.y + 1, room.w, 14, 7);
    add(fill, 'circle', 'hmp-edge', { cx: room.x + 9, cy: room.y + 8, r: 2.5 });
    const widths = [0.55, 0.42, 0.62, 0.36, 0.5];
    for (let i = 0, y = room.y + 24; y + 8 <= room.y + room.h; i++, y += 15) {
      bar(fill, 'hmp-soft', room.x + 2, y, 7, 7);
      bar(fill, 'hmp-soft', room.x + 16, y + 1, room.w * widths[i % widths.length], 5);
    }
  },
  canvas(back, fill, { room, minis }) {
    minis.slice(1).forEach((m, i) => { // a wire from each part to the next
      const a = minis[i].rect;
      const b = m.rect;
      const x1 = a.x + a.w;
      const y1 = a.y + a.h / 2;
      const y2 = b.y + b.h / 2;
      if (b.y === a.y) line(back, 'hmp-wire', x1, y1, b.x, y2);
      else { // down to the next row: a cable that sags through the gap between the rows
        const mid = (a.y + a.h + b.y) / 2;
        add(back, 'path', 'hmp-wire', { d: `M${x1} ${y1} C ${x1 + 14} ${mid}, ${x1} ${mid}, ${x1 - 16} ${mid} L ${b.x + 16} ${mid} C ${b.x} ${mid}, ${b.x - 14} ${mid}, ${b.x} ${y2}` });
      }
    });
    if (room.h < 26) return;
    const h = Math.min(54, room.h);
    const w = h * 1.9;
    const y = room.y + room.h - h;
    bar(fill, 'hmp-edge', room.x, y, w, h, 5);
    for (const [fx, fy] of [[0.12, 0.3], [0.4, 0.2], [0.38, 0.58], [0.68, 0.4]]) bar(fill, 'hmp-soft', room.x + w * fx, y + h * fy, w * 0.18, h * 0.2);
    bar(fill, 'hmp-accent-edge', room.x + w * 0.32, y + h * 0.12, w * 0.36, h * 0.74, 2);
  },
  chat(back, fill, { rect, room }) {
    const y = rect.y + rect.h - 21;
    bar(fill, 'hmp-edge', rect.x + 10, y, rect.w - 44, 14, 5);
    bar(fill, 'hmp-soft', rect.x + 16, y + 5, Math.min(70, rect.w * 0.35), 4);
    bar(fill, 'hmp-accent', rect.x + rect.w - 29, y, 19, 14, 5);
    for (let i = 0, by = room.y + 2; by + 14 <= room.y + room.h - 2; i++, by += 20) {
      const w = room.w * (i % 2 ? 0.7 : 0.5);
      bar(fill, i % 2 ? 'hmp-soft' : 'hmp-edge', i % 2 ? room.x : room.x + room.w - w, by, w, 14, 6);
    }
  },
  tracks(back, fill, { rect, body, minis, moreRect, room }) {
    const x0 = body.x;
    const x1 = body.x + body.w;
    const y = body.y - 6;
    line(back, 'hmp-line', x0, y, x1, y);
    const step = Math.max(12, body.w / 32);
    for (let i = 0, x = x0; x <= x1 + 0.5; i++, x += step) line(back, 'hmp-line', x, y - (i % 4 ? 3 : 7), x, y);
    const rows = new Map([...minis.map(m => m.rect), moreRect].filter(Boolean).map(r => [r.y, r.h]));
    for (const [ry, h] of rows) {
      bar(back, 'hmp-soft', rect.x + 11, ry + h / 2 - 4, 8, 8);
      line(back, 'hmp-line', rect.x + 10, ry + h + 2.5, x1, ry + h + 2.5);
    }
    for (let i = 0, ly = room.y; ly + 16 <= room.y + room.h; i++, ly += 21) { // tracks with nothing named on them
      bar(fill, 'hmp-soft', rect.x + 11, ly + 4, 8, 8);
      bar(fill, 'hmp-soft', x0 + body.w * [0.04, 0.2, 0.1][i % 3], ly + 1, body.w * [0.22, 0.34, 0.18][i % 3], 14, 3);
      bar(fill, 'hmp-soft', x0 + body.w * [0.4, 0.62, 0.5][i % 3], ly + 1, body.w * [0.3, 0.16, 0.26][i % 3], 14, 3);
      line(fill, 'hmp-line', rect.x + 10, ly + 18, x1, ly + 18);
    }
    line(back, 'hmp-play', x0 + step * 6, y - 7, x0 + step * 6, rect.y + rect.h - 6);
  },
  faders(back, fill, { rect, room }) {
    const bottom = rect.y + rect.h - 10; // no counts to leave room for: they come with Show work, when this goes
    const h = bottom - room.y;
    if (h < 34) return;
    const n = Math.max(3, Math.min(8, Math.floor(room.w / 36)));
    const w = room.w / n;
    const caps = [0.35, 0.5, 0.28, 0.62, 0.42, 0.55, 0.38, 0.3];
    for (let i = 0; i < n; i++) {
      const master = i === n - 1;
      const x = room.x + i * w;
      const cx = x + w * 0.36;
      if (master) bar(fill, 'hmp-edge', x, room.y - 2, w, h + 4, 4);
      add(fill, 'circle', 'hmp-edge', { cx: x + w / 2, cy: room.y + 6, r: 4 });
      line(fill, 'hmp-edge', x + w / 2, room.y + 6, x + w / 2 + (i % 2 ? 2 : -2), room.y + 2.8);
      const top = room.y + 16;
      const run = bottom - top - 2;
      line(fill, 'hmp-line', cx, top, cx, top + run);
      bar(fill, master ? 'hmp-accent' : 'hmp-solid', cx - 6, top + run * caps[i] - 3, 12, 6, 2);
      const level = run * (1 - caps[i]) * 0.85;
      bar(fill, 'hmp-soft', x + w * 0.66, top, 4, run, 1);
      bar(fill, 'hmp-solid', x + w * 0.66, top + run - level, 4, level, 1);
    }
  },
};

export function panelArt(b) {
  const draw = b.form === 'panel' && ART[b.panel];
  if (!draw) return null;
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', 'hmp');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('viewBox', `${b.rect.x} ${b.rect.y} ${b.rect.w} ${b.rect.h}`);
  draw(add(svg, 'g', ''), add(svg, 'g', 'hmp-fill'), b);
  return svg;
}
