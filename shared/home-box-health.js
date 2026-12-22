/**
 * AGE196: the health dot of a map box. Pure (no DOM). Every automation and service names the boxes it belongs to
 * (`usedBy`); a part's dot is the worst state among them, and an area or group rolls up the parts inside it.
 *
 *   boxHealth(config, automations, services) -> Map(box id -> { state, counts, names })
 *
 * `state` is 'failed' | 'off' | 'late' | 'ok'. A box with nothing monitored (only "link only", "never run", "unknown",
 * "checking", "waiting" or "not rebuilt" rows) gets no entry, so the map shows no dot instead of a false green.
 */
import { healthState } from './home-config-runs.js';

const WORST = ['failed', 'off', 'late', 'ok']; // most urgent first
const COUNTED = new Set(WORST);

/** Ids of a box and every box above it (part -> area -> group). */
function ancestry(config) {
  const up = new Map();
  for (const g of config?.groups || []) {
    up.set(g.id, [g.id]);
    for (const a of g.areas || []) {
      up.set(a.id, [a.id, g.id]);
      for (const p of a.parts || []) up.set(p.id, [p.id, a.id, g.id]);
    }
  }
  return up;
}

export function boxHealth(config, automations = [], services = []) {
  const up = ancestry(config);
  const out = new Map();
  for (const e of [...(automations || []), ...(services || [])]) {
    const state = healthState(e.result);
    if (!COUNTED.has(state)) continue;
    const seen = new Set();
    for (const own of e.usedBy || []) for (const id of up.get(own) || []) {
      if (seen.has(id)) continue;
      seen.add(id);
      let rec = out.get(id);
      if (!rec) out.set(id, rec = { state: 'ok', counts: { failed: 0, off: 0, late: 0, ok: 0 }, names: [] });
      rec.counts[state] += 1;
      rec.names.push({ name: e.name, state });
    }
  }
  for (const rec of out.values()) {
    rec.state = WORST.find(k => rec.counts[k]) || 'ok';
    rec.names.sort((a, b) => WORST.indexOf(a.state) - WORST.indexOf(b.state)); // the ones that need a look come first
  }
  return out;
}

const DOT_WORD = { ok: 'Green', late: 'Amber', failed: 'Red', off: 'Red' };
const NAME_CAP = 4;

/**
 * PRO214: the tooltip line for a box's health dot. It starts with what the dot means ("Green dot: all 5 fine"), then
 * names the automations and services counted, the ones that need a look first, ok ones included (four names at most).
 */
export function boxHealthWords(rec) {
  if (!rec) return '';
  const total = WORST.reduce((n, k) => n + rec.counts[k], 0);
  const sum = rec.state === 'ok' ? `all ${total} fine` : WORST.filter(k => rec.counts[k]).map(k => `${rec.counts[k]} ${k}`).join(', ');
  const names = rec.names.slice(0, NAME_CAP).map(n => (n.state === 'ok' ? n.name : `${n.name}: ${n.state}`)).join('; ');
  const more = rec.names.length > NAME_CAP ? `; +${rec.names.length - NAME_CAP} more` : '';
  return `${DOT_WORD[rec.state]} dot: ${sum}. Counted from its automations and services: ${names}${more}.`;
}
