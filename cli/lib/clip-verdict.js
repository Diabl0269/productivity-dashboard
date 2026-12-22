/**
 * cli/lib/clip-verdict.js — FRO2979: a listening check reaches Tal only after something else judged its clips.
 *
 * Either every clip of the check has `<clip>.verdict.json` beside it saying "pass" (written by the project's clip
 * judge; tied to the clip by sha256, so a re-rendered clip needs a new verdict), or the check carries a measured
 * number (`--check-measured N="<what was measured, with the number>"`). A "fail" verdict is never overruled by a number.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';

const MIN_MEASURED = 15;

/** Why a --check-measured text is no measurement, or null. */
export function measuredError(text) {
  const t = String(text ?? '').trim();
  if (t.length < MIN_MEASURED || !/\d/.test(t)) return `--check-measured needs what was measured and the number (at least ${MIN_MEASURED} characters with a digit), e.g. "brightness 0.9 to 3.4 kHz over the four bars", got "${t}"`;
  return null;
}

/** The verdict beside a clip: { verdict, reason, by } or { missing: "<why>" }. */
export function readClipVerdict(file) {
  let v;
  try { v = JSON.parse(fs.readFileSync(`${file}.verdict.json`, 'utf8')); } catch { return { missing: 'no verdict' }; }
  const sha = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  if (v?.sha256 !== sha) return { missing: 'the verdict is for an earlier render of this clip' };
  if (!['pass', 'fail'].includes(v.verdict)) return { missing: 'the verdict file says neither pass nor fail' };
  return { verdict: v.verdict, reason: String(v.reason || ''), by: String(v.by || 'judge') };
}

/**
 * One check's clips against the rule: { problem } or { line } (what goes in the result's tests), {} without clips.
 * `clips`: [{ label, file }] with absolute paths; `measured`: the --check-measured text, if any.
 */
export function clipVerdict({ where, clips, measured }) {
  if (!clips.length) return {};
  const found = clips.map(c => ({ ...c, ...readClipVerdict(c.file) }));
  const failed = found.find(c => c.verdict === 'fail');
  if (failed) return { problem: `${where}: the clip judge failed "${failed.label}" (${failed.reason}). Fix the sound or the clip and judge it again; do not hand it to Tal.` };
  const missing = found.filter(c => c.missing);
  if (!missing.length) return { line: `Clip judge (${found[0].by}, from measurements, not by ear), ${where}: pass. ${found[0].reason}` };
  if (measured) return { line: `Measured before the listening check, ${where}: ${measured}` };
  return { problem: `${where}: ${missing.map(c => `"${c.label}" has ${c.missing === 'no verdict' ? 'no verdict' : `an old one (${c.missing})`}`).join(', ')}. Judge the clips first `
    + '(AgentSynth: node analytics/ai-evals/judge/judge-clip.mjs --ticket <id> --check "<this text>" --clip <label>=<path>), or pass --check-measured N="<what you measured, with the number>". (--allow-check-owner overrides.)' };
}
