// home-map-draw.js — draws one level of the Home map (PRO39) from home-map-layout.js, and keeps its numbers
// current in place: a refresh only changes text and colours, never a box's place or size.
//
//   buildLayer(layout, config, handlers) -> refs { el, layout, boxes: Map(id -> box refs), arrows }
//   highlight(refs, id)                  -> lights a box and what it talks to, dims the rest (AGE409)
//   paintLayer(refs, ctx, selectedId)    -> counts, running dots, stale marks, page marks, epic lines, selection
//   statsWords(stats), shortLabel(...)    -> the numbers in words (tooltip, screen reader)

import { LINE as EPIC_LINE } from './home-map-layout.js';
import { buildCables } from './home-map-cables.js';
import { panelArt } from './home-map-panels.js';
import { getBoxHealth } from './home-health-data.js';
import { boxHealthWords } from '../../shared/home-box-health.js';
import { mapStats, boxEpics, readinessById, epicRun, pageState } from './home-map-data.js';

const SVG = 'http://www.w3.org/2000/svg';
const RUN_ORDER = [['waitingYou', 'you'], ['waitingCi', 'ci'], ['working', 'working']];
const RUN_WORDS = { working: 'being worked on', ci: 'waiting on CI', you: 'waiting on you' };

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const runTotal = s => s.running.working + s.running.waitingCi + s.running.waitingYou;
const runState = s => (RUN_ORDER.find(([k]) => s.running[k] > 0) || [null, ''])[1];

/** The numbers of one box as short sentences (the tooltip says these). */
export function statsWords(s) {
  if (!s) return [];
  const out = [];
  if (!s.openEpics) out.push('No open epics.');
  else {
    const extra = [s.ready && `${s.ready} ready to run`, s.auto && `${s.auto} on Auto`].filter(Boolean);
    out.push(`${plural(s.openEpics, 'open epic')}${extra.length ? `: ${extra.join(', ')}` : ''}.`);
  }
  const run = RUN_ORDER.filter(([k]) => s.running[k] > 0).map(([k, w]) => `${s.running[k]} ${RUN_WORDS[w]}`);
  out.push(run.length ? `Running now: ${run.join(', ')} (tickets).` : 'Nothing running now.');
  if (s.stale) out.push(`${plural(s.stale, 'epic')} in progress but untouched for over a week.`);
  if (s.idle) out.push(`${plural(s.idle, 'epic')} in progress with nothing running.`);
  if (s.review) out.push(`${plural(s.review, 'ticket')} waiting for your review.`);
  out.push(`${plural(s.tickets.open, 'open ticket')}, ${s.tickets.done} done.`);
  return out;
}

/** "Timeline, 3 open epics, 1 running, 2 ready" (+ how to go in) for screen readers. */
export function shortLabel(name, s, kids, kidWord) {
  const parts = [name];
  if (s) {
    parts.push(plural(s.openEpics, 'open epic'));
    const run = runTotal(s);
    if (run) parts.push(`${run} running`);
    if (s.ready) parts.push(`${s.ready} ready`);
    if (s.review) parts.push(`${s.review} to review`);
    if (s.stale) parts.push(`${s.stale} stale`);
  }
  let text = parts.join(', ');
  if (kids) text += `. ${plural(kids, kidWord)} inside, Enter zooms in`;
  return text;
}

const KID_WORD = { system: 'area', group: 'part', area: '' };

function bookIcon() {
  const s = document.createElementNS(SVG, 'svg');
  s.setAttribute('viewBox', '0 0 16 16');
  s.setAttribute('aria-hidden', 'true');
  s.innerHTML = '<path d="M2.5 3.2c1.8-.6 3.6-.5 5.5.6v9.2c-1.9-1.1-3.7-1.2-5.5-.6zM13.5 3.2c-1.8-.6-3.6-.5-5.5.6v9.2c1.9-1.1 3.7-1.2 5.5-.6z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>';
  return s;
}

function px(node, r, origin = { x: 0, y: 0 }) {
  node.style.left = `${r.x - origin.x}px`;
  node.style.top = `${r.y - origin.y}px`;
  node.style.width = `${r.w}px`;
  node.style.height = `${r.h}px`;
}

/** PRO225: the shape of a box in the window layout, and the panel it stands for. */
function formClasses(b) {
  if (!b.form) return '';
  return ` hmm-f-${b.form}${b.compact ? ' hmm-compact' : ''}${b.panel ? ` hmm-p-${b.panel}` : ''}`;
}

/** PRO225: the outline of the app's window, and the line above what is never on screen in it. Decoration only. */
function windowFrame(win) {
  const frame = el('div', 'hmm-window');
  px(frame, win.frame);
  const out = [frame];
  if (win.rule) {
    const rule = el('div', 'hmm-rule', win.rule.w < 860 ? 'Not on screen' : 'Not on screen in the app');
    px(rule, { ...win.rule, h: 18 });
    out.push(rule);
  }
  for (const node of out) node.setAttribute('aria-hidden', 'true');
  return out;
}

function buildBox(b, kind, handlers) {
  const box = el('div', `hmm-box hmm-k-${kind}${kind === 'area' || !b.kids ? ' hmm-leaf' : ''}${b.box.rest ? ' hmm-rest' : ''}${b.chip ? ' hmm-chip' : ''}${formClasses(b)}`);
  box.dataset.id = b.id;
  px(box, b.rect);
  const hit = el('button', 'hmm-hit');
  hit.type = 'button';
  hit.tabIndex = -1;
  hit.dataset.box = b.id;
  hit.dataset.hmKey = `map-${b.id}`;
  hit.addEventListener('click', () => handlers.pick(b.id, b.rect));
  const head = el('div', 'hmm-head');
  const name = el('span', 'hmm-name', b.box.name);
  const book = el('span', 'hmm-book');
  book.appendChild(bookIcon());
  book.hidden = true;
  const run = el('span', 'hmm-run');
  run.append(el('i', 'hmm-dot'), el('span', 'hmm-run-n'));
  const health = el('i', 'hmm-health'); // AGE196: automations and services of this box (green, amber, red)
  health.hidden = true;
  head.append(name, health, book, run);
  const art = panelArt(b);
  box.append(hit, ...(art ? [art] : []), head);
  const refs = { el: box, hit, name, book, health, run, runN: run.lastChild, b, minis: new Map(), stats: null, what: null, lines: null };
  if (b.showWhat) box.appendChild(refs.what = el('div', 'hmm-what', b.box.what));
  refs.stats = el('div', `hmm-stats${b.side ? ' hmm-stats-side' : ''}`);
  if (b.side) head.insertBefore(refs.stats, run); else box.appendChild(refs.stats); // beside the name: it takes the room the name leaves
  if (kind === 'system' && b.kids) {
    box.appendChild(el('div', b.chip ? 'hmm-foot hmm-foot-chip' : 'hmm-foot', b.chip ? 'click to open' : `${plural(b.kids, 'area')} inside · click to open`));
  }
  for (const m of b.minis) {
    const mini = el('button', `hmm-mini${m.rect.h >= 40 ? ' hmm-mini-tall' : ''}`);
    mini.type = 'button';
    mini.tabIndex = -1;
    mini.dataset.box = m.id;
    px(mini, m.rect, b.rect);
    const mName = el('span', 'hmm-mini-name', m.box.name);
    const dot = el('i', 'hmm-dot');
    const n = el('span', 'hmm-mini-n');
    const mHealth = el('i', 'hmm-health');
    mHealth.hidden = true;
    mini.append(dot, mName, mHealth, n); // dot = running state, number = open epics (a number by the dot would read as "running")
    mini.addEventListener('pointerdown', e => e.preventDefault()); // keep the key focus on the map's own stop
    mini.addEventListener('click', (e) => { e.stopPropagation(); handlers.pick(m.id, m.rect); });
    refs.minis.set(m.id, { el: mini, dot, n, m, health: mHealth });
  }
  for (const r of refs.minis.values()) box.appendChild(r.el);
  if (b.more && b.moreRect) { // no place for it in a very low box: its label still says how many are inside
    const more = el('span', 'hmm-more', b.minis.length ? `+${b.more} more` : plural(b.more, 'part'));
    px(more, b.moreRect, b.rect);
    box.appendChild(more);
  }
  // A leaf lists its open epics in its body; a box with minis, in the room left under them (layout's `lines`).
  if (b.lines && b.lines.h >= EPIC_LINE) {
    refs.lines = el('ul', `hmm-epics${b.minis.length ? ' hmm-epics-under' : ''}`);
    px(refs.lines, b.lines, b.rect);
    refs.lineCount = Math.floor(b.lines.h / EPIC_LINE);
    box.appendChild(refs.lines);
  }
  return refs;
}

/** The id of the drawn box that holds `id` (a box of this level, or one of its minis); null when it is not here. */
function ownerOf(refs, id) {
  if (!id) return null;
  if (refs.boxes.has(id)) return id;
  for (const [bid, r] of refs.boxes) if (r.minis.has(id)) return bid;
  return null;
}

/**
 * AGE409: light a box and the boxes it talks to, dim the rest (id = null clears it). `id` may be a mini; the
 * box that holds it counts. A box with no arrows lights alone.
 */
export function highlight(refs, id, only = null) {
  if (!refs) return;
  const owner = ownerOf(refs, id);
  if (refs.litId === owner && !only) return;
  refs.litId = only ? undefined : owner;
  const near = new Set(owner ? (only ? [owner, only.a === owner ? only.b : only.a] : [owner, ...(refs.boxes.get(owner)?.talkIds || [])]) : []);
  refs.el.classList.toggle('hmm-focus', !!owner);
  for (const [bid, r] of refs.boxes) {
    r.el.classList.toggle('hmm-lit', near.has(bid));
    r.el.classList.toggle('hmm-dim', !!owner && !near.has(bid));
  }
  for (const arrow of refs.arrows) {
    const on = !!owner && (only ? arrow === only : arrow.a === owner || arrow.b === owner);
    for (const e of arrow.els) {
      e.classList.toggle('hmm-lit', on);
      e.classList.toggle('hmm-dim', !!owner && !on);
    }
  }
}

export function buildLayer(layout, config, handlers) {
  const layer = el('div', 'hmm-layer');
  layer.dataset.kind = layout.kind;
  const { svg, labels, arrows, talks } = buildCables(layout, config);
  if (layout.window) layer.append(...windowFrame(layout.window));
  layer.appendChild(svg);
  const boxes = new Map();
  for (const b of layout.boxes) {
    const refs = buildBox(b, layout.kind, handlers);
    const links = talks.get(b.id) || [];
    refs.talks = links.map(t => (t.label ? `${t.name} (${t.label})` : t.name));
    refs.talkIds = links.map(t => t.id);
    boxes.set(b.id, refs);
    layer.appendChild(refs.el);
  }
  const list = el('ul', 'hm-sr hmm-arrow-list'); // AGE411: the arrows in words, for screen readers (the drawing is aria-hidden)
  list.setAttribute('aria-label', 'Arrows between these boxes');
  for (const a of arrows) list.appendChild(el('li', '', a.words));
  if (arrows.length) layer.appendChild(list);
  for (const label of labels) layer.appendChild(label); // above the boxes, so a label that overhangs a gap stays readable
  return { el: layer, layout, boxes, arrows, litId: null };
}

function setText(node, text) { if (node && node.textContent !== text) node.textContent = text; }

function statsRow(s) {
  if (!s.openEpics && !s.review) return '<span class="hmm-s hmm-quiet">No open work</span>';
  const bits = [`<span class="hmm-s"><b>${s.openEpics}</b> open</span>`];
  if (s.ready) bits.push(`<span class="hmm-s hmm-s-ready"><b>${s.ready}</b> ready</span>`);
  if (s.review) bits.push(`<span class="hmm-s hmm-s-review"><b>${s.review}</b> to review</span>`);
  if (s.stale) bits.push(`<span class="hmm-s hmm-s-stale"><b>${s.stale}</b> stale</span>`);
  else if (s.idle) bits.push(`<span class="hmm-s hmm-s-idle"><b>${s.idle}</b> idle</span>`);
  return bits.join('');
}

function paintDot(dot, s) {
  const st = runState(s);
  if (dot.dataset.state !== st) dot.dataset.state = st;
}

const RANK = { 'waiting-you': 0, 'waiting-ci': 1, working: 2 };

function paintLines(refs, ctx, ready) {
  const list = boxEpics(ctx, refs.b.id).filter(({ epic }) => ['inbox', 'backlog', 'todo', 'in-progress'].includes(epic.status));
  const rows = list.map(({ epic }) => ({ epic, run: epicRun(epic.id), ready: !!ready.get(epic.id)?.ready }))
    .sort((a, b) => (RANK[a.run] ?? 3) - (RANK[b.run] ?? 3) || Number(b.ready) - Number(a.ready)
      || Number(b.epic.status === 'in-progress') - Number(a.epic.status === 'in-progress'));
  const cap = refs.lineCount;
  // Room for one line: the most urgent epic (the box's own count says how many). More room: "+N more" last.
  const shown = rows.length > cap ? rows.slice(0, cap > 1 ? cap - 1 : cap) : rows;
  const html = shown.map(r => `<li class="hmm-line"><i class="hmm-dot" data-state="${r.run ? { 'waiting-you': 'you', 'waiting-ci': 'ci', working: 'working' }[r.run] : r.ready ? 'ready' : ''}"></i><span class="hmm-line-id">${esc(r.epic.id)}</span><span class="hmm-line-t"></span></li>`);
  if (rows.length > shown.length && cap > 1) html.push(`<li class="hmm-line hmm-quiet">+${rows.length - shown.length} more open</li>`);
  const sig = `${html.join('')}|${shown.map(r => r.epic.title).join('|')}`;
  if (refs.linesSig === sig) return;
  refs.linesSig = sig;
  refs.lines.innerHTML = html.join('');
  [...refs.lines.querySelectorAll('.hmm-line-t')].forEach((t, i) => { t.textContent = shown[i].epic.title || ''; });
}

/** AGE196: the health dot of a box: its state and words, or hidden when nothing in it is monitored. */
function paintHealthDot(node, rec) {
  node.hidden = !rec;
  if (!rec) { delete node.dataset.state; return; } // no native title: the map's own tip says what the dot means
  if (node.dataset.state !== rec.state) node.dataset.state = rec.state;
}

export function paintLayer(refs, ctx, selectedId, showWork = true) {
  const stats = mapStats(ctx);
  const hb = getBoxHealth(ctx.config());
  const ready = readinessById(ctx);
  const kidWord = KID_WORD[refs.layout.kind];
  for (const [id, r] of refs.boxes) {
    const s = stats.get(id);
    if (!s) continue;
    const html = statsRow(s);
    if (r.statsHtml !== html) { r.statsHtml = html; r.stats.innerHTML = html; }
    paintDot(r.run.firstChild, s);
    const run = runTotal(s);
    r.run.classList.toggle('hmm-on', run > 0);
    setText(r.runN, run ? String(run) : '');
    const label = shortLabel(r.b.box.name, showWork ? s : null, refs.layout.kind === 'area' ? 0 : r.b.kids, kidWord);
    const bh = hb.get(id);
    const full = bh ? `${label}. ${boxHealthWords(bh)}` : label;
    if (r.hit.getAttribute('aria-label') !== full) r.hit.setAttribute('aria-label', full);
    r.words = showWork ? statsWords(s) : [];
    paintHealthDot(r.health, bh);
    if (bh) r.words.push(boxHealthWords(bh));
    const page = pageState(id);
    r.book.hidden = page !== 'ok' && page !== 'stale';
    r.book.classList.toggle('hmm-book-stale', page === 'stale');
    r.book.title = '';
    r.page = page;
    r.el.classList.toggle('hmm-sel', id === selectedId);
    r.hit.setAttribute('aria-pressed', id === selectedId ? 'true' : 'false');
    for (const [mid, m] of r.minis) {
      const ms = stats.get(mid);
      if (!ms) continue;
      paintDot(m.dot, ms);
      setText(m.n, ms.openEpics ? String(ms.openEpics) : '');
      m.el.classList.toggle('hmm-sel', mid === selectedId);
      const mh = hb.get(mid);
      const mLabel = shortLabel(m.m.box.name, showWork ? ms : null, 0, '');
      m.el.setAttribute('aria-label', mh ? `${mLabel}. ${boxHealthWords(mh)}` : mLabel);
      m.words = showWork ? statsWords(ms) : [];
      paintHealthDot(m.health, mh);
      if (mh) m.words.push(boxHealthWords(mh));
    }
    if (r.lines && showWork) paintLines(r, ctx, ready);
  }
}
