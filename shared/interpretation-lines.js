/**
 * shared/interpretation-lines.js — reading the `Interpretation:` lines of one ticket (PRO96). Apart from
 * interpretations.js so shared/review.js can ask about them without an import cycle. No imports.
 */

const LINE_RE = /^\s*(?:[-*]\s+)?(?:\*\*)?interpretation(?:\*\*)?\s*:\s*(?:\*\*)?\s*(\S.*?)\s*$/i;

/** The reading on one line (`Interpretation: ...`), or '' when it is not such a line. */
export function parseInterpretationLine(line) {
  const m = LINE_RE.exec(String(line ?? ''));
  return m ? m[1].replace(/\*\*$/, '').trim() : '';
}

/** Every reading in a block of text, in order, without repeats. */
export function interpretationsIn(text) {
  const out = [];
  for (const line of String(text ?? '').split(/\r?\n/)) {
    const r = parseInterpretationLine(line);
    if (r && !out.includes(r)) out.push(r);
  }
  return out;
}

/** Readings on a ticket: its description, then its result's left lines. */
export function taskInterpretations(task) {
  const out = interpretationsIn(task?.description);
  for (const line of task?.result?.left || []) {
    const r = parseInterpretationLine(line);
    if (r && !out.includes(r)) out.push(r);
  }
  return out;
}

export function resolvedReadings(task) {
  return new Set((task?.resolvedAsks || []).filter(x => x && x.kind === 'interpretation').map(x => x.text));
}

/** The readings on `task` that nobody has answered yet. */
export function unresolvedInterpretations(task) {
  const done = resolvedReadings(task);
  return taskInterpretations(task).filter(r => !done.has(r));
}
