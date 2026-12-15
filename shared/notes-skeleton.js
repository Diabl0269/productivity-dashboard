/**
 * shared/notes-skeleton.js (PRO185) — the ticket `notes send` files is a ready-made skeleton: both headings, the
 * original note quoted verbatim, the source line, the model label, area, route and duplicate hints are written by
 * the script; four marked empty slots are left for the model's wording:
 *
 *   [[notice]] [[why]] [[check]]   the three "In plain words" lines (after their fixed labels)
 *   [[technical]]                  what it found in the code (first line of "Technical detail (for Claude)")
 *
 * `ch tasks notes fill <id> --json <file>` fills them (fillSkeleton) and sets the title; the quote, the source line and
 * the fixed text stay byte for byte. A ticket with any slot still empty is "title still raw" in `notes report`.
 * A slot only counts on a line of its own shape (`**Label:** [[slot]]`, `[[technical]]` alone), so a quoted note that
 * mentions `[[notice]]` never reads as an empty slot.
 *
 * Pure (no fs, no DOM).
 */

export const SLOTS = ['notice', 'why', 'check', 'technical'];
export const FILL_KEYS = ['title', ...SLOTS];

const LABELS = { notice: "What you'll notice", why: 'Why it matters', check: 'How to check it' };
const slotRe = (slot) => slot === 'technical'
  ? /^\[\[technical\]\]$/m
  : new RegExp(`^\\*\\*${LABELS[slot]}:\\*\\* \\[\\[${slot}\\]\\]$`, 'm');

/** Slots still empty in a description, in skeleton order. */
export function unfilledSlots(description) {
  const d = String(description || '');
  return SLOTS.filter(s => slotRe(s).test(d));
}

const quote = (text) => String(text).split('\n').map(l => (l ? `> ${l}` : '>')).join('\n');

/**
 * The skeleton description. `quoteLabel`/`quoted`: the verbatim original; `source`: the line after it (no trailing dot
 * added); `facts`: extra fixed lines (place, question, options); `route`: { area, epic, epicIsNew, model, kind };
 * `dupes`: prep's hints ([{ kind: 'ticket'|'note', id|handle, title, score }]).
 */
export function buildSkeleton({ quoteLabel = 'Original note', quoted, source, facts = [], route = {}, dupes = [] }) {
  const lines = [
    '## In plain words',
    `**${LABELS.notice}:** [[notice]]`,
    `**${LABELS.why}:** [[why]]`,
    `**${LABELS.check}:** [[check]]`,
    '',
    '## Technical detail (for Claude)',
    '[[technical]]',
    '',
    `${quoteLabel}:`,
    quote(quoted),
    '',
    `Source: ${source}.`,
    ...facts,
  ];
  const where = [];
  if (route.kind) where.push(`kind ${route.kind}`);
  if (route.area) where.push(`area ${route.area}`);
  if (route.epic) where.push(`route ${route.epicIsNew ? 'new epic ' : ''}${route.epic}`);
  if (route.model) where.push(`model:${route.model} (judge it)`);
  if (where.length) lines.push(`Filed as: ${where.join(', ')}.`);
  if (dupes.length) lines.push(`Possible duplicates (word overlap, a hint only): ${dupes.map(d => `${d.kind === 'ticket' ? d.id : d.handle} "${d.title}" (${d.score})`).join('; ')}.`);
  return lines.join('\n');
}

/**
 * Fill every slot of `task`'s skeleton from `fill` ({ title, notice, why, check, technical }). Refuses, changing
 * nothing, when the ticket has no empty slot, a key is unknown or missing, or a value is not a non-empty string.
 * Returns the task.
 */
export function fillSkeleton(task, fill, { today } = {}) {
  const id = task?.id || '?';
  if (!fill || typeof fill !== 'object' || Array.isArray(fill)) throw new Error(`${id}: the fill must be a JSON object with ${FILL_KEYS.join(', ')}`);
  const open = unfilledSlots(task.description);
  if (!open.length) throw new Error(`${id} has no empty slot (already filled, or not a notes skeleton)`);
  const unknown = Object.keys(fill).filter(k => !FILL_KEYS.includes(k) && k !== 'id');
  if (unknown.length) throw new Error(`${id}: unknown slot(s) ${unknown.join(', ')}; the slots are ${FILL_KEYS.join(', ')}`);
  const missing = FILL_KEYS.filter(k => fill[k] === undefined);
  if (missing.length) throw new Error(`${id}: missing ${missing.join(', ')}`);
  const blank = FILL_KEYS.filter(k => typeof fill[k] !== 'string' || !fill[k].trim());
  if (blank.length) throw new Error(`${id}: ${blank.join(', ')} must be non-empty text`);
  const bad = SLOTS.filter(k => /^\[\[(notice|why|check|technical)\]\]$/m.test(fill[k]));
  if (bad.length) throw new Error(`${id}: ${bad.join(', ')} still holds a slot marker`);
  let d = String(task.description);
  for (const s of SLOTS) {
    const re = slotRe(s);
    const value = fill[s].trim();
    d = d.replace(re, (m) => m.replace(`[[${s}]]`, () => value));
  }
  task.title = fill.title.trim();
  task.description = d;
  if (today) task.updated = today;
  return task;
}
