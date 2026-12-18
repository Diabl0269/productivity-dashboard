// home-palette-sources.js — what the palette lists (no palette DOM): places, tickets, views and
// inspector tabs, commands (registered ones plus the built-ins), and the recents of a project.
// An item is { key, group, title, id?, hint, keywords?, run(mods), recent? }; `key` is stable (recents remember it).

import * as store from './ticket-store.js';
import {
  setView, inspectorTabList, hasSelection, clearSelection, setProject, getProject, homeCommands,
} from './home-state.js';
import { boxPath } from '../../shared/home-areas.js';
import { GO_KEYS } from '../../shared/home-keymap.js';
import { activeMainTab, switchMainTab } from './state.js';
import { NAV_ENTRIES, numberForPage } from './layout.js';
import { currentLayout } from './layout-mode.js';
import { openInspector } from './home-inspector.js';

/** The palette opens on every page; places, views and inspector tabs live on Home, so show it first. */
function onHome() { if (activeMainTab !== 'home') switchMainTab('home'); }

export const GROUPS = ['Places', 'Tickets', 'Views', 'Commands'];
const RECENT_MAX = 8;
const CLOSED = new Set(['done', 'archive']);
const LEVEL = { group: 'group', area: 'area', part: 'part' };
const ticketCache = new WeakMap(); // doc -> items; a new doc object (a refresh) starts empty

/** Every group, area and part of the map, with its path as the hint. */
export function placeItems(ctx) {
  const config = ctx.config();
  const out = [];
  for (const g of config?.groups || []) {
    for (const box of [g, ...g.areas.flatMap(a => [a, ...a.parts])]) {
      const path = boxPath(config, box.id);
      const names = path.map(p => p.name);
      out.push({
        key: `place:${box.id}`, group: 'Places', title: box.name,
        hint: names.length > 1 ? names.join(' › ') : LEVEL[path[0]?.level] || 'place',
        keywords: `${names.join(' ')} ${box.id}`, // the id is searchable but not shown
        run: (mods) => { onHome(); ctx.setSelection(box.id); if (mods?.meta) setView('map'); },
      });
    }
  }
  return out;
}

/** Every ticket (epics too), with its section and type as the hint. Built once per task refresh. */
export function ticketItems(ctx) {
  const doc = ctx.doc(); // the refresh token: the cache lives until the next task refresh
  const sections = store.sections();
  const hit = ticketCache.get(doc);
  if (hit) return hit;
  const names = new Map(sections.map(s => [s.id, s.name || s.id]));
  const items = [];
  for (const s of sections) {
    for (const t of store.list({ section: s.id, filter: r => r.taskId })) {
      items.push({
        key: `ticket:${t.taskId}`, group: 'Tickets', title: t.title || t.taskId, id: t.taskId,
        hint: `${names.get(s.id) || s.id}${t.type ? ` · ${t.type}` : ''}`,
        bias: CLOSED.has(s.id) ? -12 : 0, // open tickets first at equal match quality
        run: () => ctx.openTicket(t.taskId),
      });
    }
  }
  ticketCache.set(doc, items);
  return items;
}

/** Click an inspector tab button (opening the panel first when it is collapsed): its module stays untouched. The panel is on every page (AGE483). */
function showInspectorTab(id) {
  const body = document.getElementById('appMain');
  if (body?.dataset.inspector === 'closed') openInspector();
  document.querySelector(`[data-hm-key="insp-${CSS.escape(id)}"]`)?.click();
}

/** " · ⌘3" for a page with a number in the look drawn now (AGE488), else "". */
function numberHint(id) {
  const n = numberForPage(currentLayout(), id);
  return n == null ? '' : ` · ${navigator.platform.includes('Mac') ? '⌘' : 'Ctrl+'}${n}`;
}

export function viewItems() {
  const out = [];
  // Every page of the navigation, so the ones past Cmd+9 (Memory, Settings, and Metrics in the top bar's More) are here too.
  for (const e of NAV_ENTRIES) {
    const go = e.view && GO_KEYS.find(g => g.view === e.view);
    out.push({
      key: e.view ? `view:${e.view}` : `page:${e.id}`, group: 'Views', title: e.label,
      hint: `${e.view ? 'view' : 'page'}${numberHint(e.id)}${go ? ` or g ${go.letter}` : ''}`,
      keywords: 'view page go', run: () => { if (e.view) { onHome(); setView(e.view); } else switchMainTab(e.tab); },
    });
  }
  for (const t of inspectorTabList()) {
    out.push({
      key: `insp:${t.id}`, group: 'Views', title: t.label, hint: 'inspector tab', keywords: 'inspector tab',
      run: () => showInspectorTab(t.id),
    });
  }
  return out;
}

async function copyLink(ctx) {
  const url = location.href;
  try {
    await navigator.clipboard.writeText(url);
    ctx.toast('Link to this view copied');
  } catch {
    ctx.toast('Could not copy; the address bar holds the link');
  }
}

/** The built-in commands (names and what they do are in docs/home-page.md). */
export function builtinCommands(ctx, { openHelp }) {
  const list = [
    { id: 'note', title: 'Add a note', hint: 'N', keywords: 'new write', run: (c) => document.dispatchEvent(new CustomEvent('hm:note', { detail: { where: c.selection() } })) },
    { id: 'clear-selection', title: 'Clear the selected place', hint: 'Esc', keywords: 'deselect everything', when: () => hasSelection(), run: (c) => c.clearSelection() },
    { id: 'copy-link', title: 'Copy link to this view', hint: 'the address of this view and place', keywords: 'url share', run: (c) => copyLink(c) },
    { id: 'how-it-works', title: 'Show how it works for this place', hint: 'inspector', keywords: 'explain docs page', when: () => hasSelection() && !!document.querySelector('[data-hm-key="insp-how"]'), run: () => showInspectorTab('how') },
    { id: 'usage', title: 'Open usage', hint: 'top bar', keywords: 'limit week cost meter', when: () => !!document.querySelector('[data-hm-key="usage"]'), run: () => document.querySelector('[data-hm-key="usage"]')?.click() },
    { id: 'help', title: 'Open keyboard help', hint: '?', keywords: 'keys shortcuts', run: () => openHelp() },
  ];
  if (document.getElementById('themeToggle')) {
    list.push({ id: 'theme', title: 'Toggle theme', hint: 'light, dark, system', keywords: 'dark light mode', run: () => document.getElementById('themeToggle')?.click() });
  }
  const projects = new Map((ctx.state()?.meta?.projects || []).map(p => [p.id, p.name || p.id]));
  for (const id of ctx.home()?.projects || []) if (!projects.has(id)) projects.set(id, id);
  for (const [id, name] of projects) {
    if (id === getProject()) continue;
    list.push({ id: `project-${id}`, title: `Switch project to ${name}`, hint: 'project', keywords: 'project change', run: () => setProject(id) });
  }
  return list;
}

/** Registered and built-in commands that apply now, as palette items. */
export function commandItems(ctx, opts) {
  const all = [...homeCommands(), ...builtinCommands(ctx, opts)];
  const out = [];
  for (const c of all) {
    let ok = true;
    try { ok = !c.when || c.when(ctx) !== false; } catch { ok = false; }
    if (!ok) continue;
    out.push({
      key: `cmd:${c.id}`, group: 'Commands', title: c.title, hint: c.hint || (c.keys?.length ? c.keys.join(' / ') : ''),
      keywords: c.keywords, run: () => c.run(ctx),
    });
  }
  return out;
}

// ===== recents (per project; storage may be off) =====

const recentKey = () => `home.palette.recents.${getProject() || '-'}`;

export function loadRecents() {
  try {
    const v = JSON.parse(localStorage.getItem(recentKey()) || '[]');
    return Array.isArray(v) ? v.filter(k => typeof k === 'string').slice(0, RECENT_MAX) : [];
  } catch { return []; }
}

export function rememberRecent(key) {
  try {
    const list = [key, ...loadRecents().filter(k => k !== key)].slice(0, RECENT_MAX);
    localStorage.setItem(recentKey(), JSON.stringify(list));
  } catch { /* storage off: no recents, everything else works */ }
}

/** Give each item `recent` (bigger = newer) from the remembered keys. */
export function markRecents(items, recents) {
  const at = new Map(recents.map((k, i) => [k, recents.length - i]));
  for (const it of items) it.recent = at.get(it.key) || 0;
  return items;
}
