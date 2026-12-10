// home-api-credits.js — the Overview's "Runs on API credits" card (AGE290): every run autorun started on API credits:
// its tickets, account, start, working, finished or ended, cost so far and how to open it (`claude attach <id>`, or its
// name in the Claude desktop sidebar). The settings that go with it (the switch, the weekly cap, each account's budget)
// live on the Autorun card (home-autorun-card.js) so every autorun setting is configured in one place (PRO172).
// The answer comes from home-api-credits-data.js (shared with that card; rules and money rounding are
// shared/api-credits.js). No apiMode: no card at all. The card is the Overview's card (makeCard), so it looks like its siblings.

import { el, makeCard, reveal, tick } from './home-overview-cards.js';
import { howLong } from './home-running-rows.js';
import { onCredits, loadCredits, loadCreditsIfStale } from './home-api-credits-data.js';

const usd = n => `$${Number(n).toFixed(2).replace(/\.00$/, '')}`;
function setText(node, text) { if (node.textContent !== text) node.textContent = text; }

function build() {
  const c = makeCard({ id: 'api-credits', title: 'Runs on API credits', follow: () => document.getElementById('hmArApiOn')?.focus(), label: 'Runs on API credits: go to the API credit settings on the Autorun card' });
  const p = { ...c, ctx: null, dead: false, offs: [] };
  p.card.classList.add('hm-ac-card');
  p.runs = el('ul', 'hm-ac-runs');
  p.runs.setAttribute('aria-label', 'Runs on API credits');
  p.howTo = el('p', 'hm-ac-howto', 'Open a run: paste its claude attach line in a terminal, or find its name in the Claude desktop sidebar. They are background sessions on this Mac.');
  c.list.replaceWith(p.runs);
  p.card.insertBefore(p.howTo, p.more);
  p.card.insertBefore(p.empty, p.more);
  return p;
}

function runRow(p, r, now) {
  const li = el('li', 'hm-ac-run');
  li.dataset.id = r.id;
  const top = el('div', 'hm-ac-run-top');
  const ids = el('span', 'hm-ac-ids');
  for (const t of r.tickets.slice(0, 4)) ids.appendChild(p.ctx?.idButton ? p.ctx.idButton(t, 'rp-link rp-chip-id') : el('span', 'hm-ac-id', t));
  if (r.tickets.length > 4) ids.appendChild(el('span', 'hm-ac-more', `+${r.tickets.length - 4}`));
  const state = el('span', `hm-ac-state ${r.live ? 'is-live' : ''}`, r.state === 'working' ? 'Working' : r.state === 'finished' ? 'Finished' : 'Ended');
  const spend = el('span', 'hm-ac-spend', r.counted ? usd(r.spentUsd) : `~${usd(r.spentUsd)} reserved`);
  spend.title = r.counted ? 'Cost from the tracker\'s session metrics' : 'Not in the tracker\'s metrics yet; autorun counts this reserve until it is';
  top.append(ids, state, spend);
  const started = r.startedAt ? new Date(r.startedAt) : null;
  const meta = el('div', 'hm-ac-run-meta', [
    r.account ? `on ${r.account}` : 'account not recorded',
    started ? `started ${started.toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })} (${howLong(started.toISOString(), now)} ago)` : '',
    !r.live && r.endedAt ? `ended ${howLong(new Date(r.endedAt).toISOString(), now)} ago` : '',
    r.name ? `sidebar: ${r.name}` : '',
  ].filter(Boolean).join(' · '));
  const open = el('div', 'hm-ac-open');
  const code = el('code', 'hm-ac-cmd', r.attach);
  const copy = el('button', 'hm-ac-btn hm-ac-copy', 'Copy');
  copy.type = 'button';
  copy.title = `Copy "${r.attach}"`;
  copy.addEventListener('click', () => {
    navigator.clipboard?.writeText(r.attach).then(() => { setText(copy, 'Copied'); setTimeout(() => setText(copy, 'Copy'), 1500); }, () => setText(copy, 'Copy failed'));
  });
  open.append(code, copy);
  li.append(top, meta, open);
  return li;
}

function paint(p, m) {
  tick(p.count, m.live);
  setText(p.sub, `${m.live} working · ${usd(m.spentWeekUsd)} spent this week${m.weekLeftUsd === null ? '' : `, ${usd(m.weekLeftUsd)} left`}${m.enabled ? '' : ' · API credits off'}`);
  const now = Date.now();
  p.runs.replaceChildren(...m.runs.slice(0, 8).map(r => runRow(p, r, now)));
  setText(p.empty, 'No runs on API credits yet.');
  reveal(p.empty, m.runs.length === 0);
  p.howTo.hidden = m.runs.length === 0;
  p.more.hidden = m.runs.length <= 8;
  if (m.runs.length > 8) setText(p.more, `and ${m.runs.length - 8} older runs`);
}

/** Mount the card into the Overview grid before `before`. `sync(ctx)` refreshes it (every 30 s at most). */
export function mountApiCredits(grid, before) {
  const p = build();
  p.card.hidden = true; // until the server says autorun.json has an apiMode section
  grid.insertBefore(p.card, before);
  p.offs.push(onCredits((m) => { p.card.hidden = !m?.present; if (m?.present) paint(p, m); }));
  loadCredits().catch(() => { /* no server answer: the card stays hidden */ });
  return {
    sync(ctx) { p.ctx = ctx; loadCreditsIfStale(); },
    dispose() { p.dead = true; p.offs.forEach(off => off()); p.card.remove(); },
  };
}
