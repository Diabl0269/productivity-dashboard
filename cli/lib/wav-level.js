/**
 * cli/lib/wav-level.js — FRO2816: the RMS level of a WAV clip, so two clips of one A/B listening check can be
 * refused when they are not level-matched. Pure Node, no dependencies.
 *
 * Level = 10*log10(mean of sample^2) over every sample of every channel, full scale = 0 dB (a sine of peak
 * amplitude A reads 20*log10(A) - 3.01). Reads PCM 16/24/32-bit (8-bit too) and IEEE float32/64, format tags
 * 1, 3 and 0xFFFE (extensible). Anything else (mp3, m4a, ogg, flac, truncated, unreadable, all silent) is null.
 */
import fs from 'node:fs';

/** RMS dB of a WAV held in a Buffer, or null when it is not a WAV this can read or it is silent. */
export function wavRmsDb(buf) {
  if (!buf || buf.length < 12 || buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WAVE') return null;
  let fmt = null;
  let pos = 12;
  while (pos + 8 <= buf.length) {
    const id = buf.toString('latin1', pos, pos + 4);
    const size = buf.readUInt32LE(pos + 4);
    const body = pos + 8;
    if (id === 'fmt ') {
      if (size < 16 || body + 16 > buf.length) return null;
      let tag = buf.readUInt16LE(body);
      const bits = buf.readUInt16LE(body + 14);
      if (tag === 0xFFFE) {
        if (size < 40 || body + 26 > buf.length) return null;
        tag = buf.readUInt16LE(body + 24); // the sub-format GUID starts with the real tag
      }
      fmt = { tag, bits };
    } else if (id === 'data') {
      if (!fmt) return null;
      const streaming = size === 0xFFFFFFFF;
      if (!streaming && body + size > buf.length) return null; // truncated
      return levelOf(buf, body, streaming ? buf.length : body + size, fmt);
    }
    pos = body + size + (size % 2);
  }
  return null;
}

function levelOf(buf, start, end, { tag, bits }) {
  let read;
  let bytes;
  if (tag === 1 && bits === 8) { bytes = 1; read = (o) => (buf[o] - 128) / 128; }
  else if (tag === 1 && bits === 16) { bytes = 2; read = (o) => buf.readInt16LE(o) / 32768; }
  else if (tag === 1 && bits === 24) { bytes = 3; read = (o) => buf.readIntLE(o, 3) / 8388608; }
  else if (tag === 1 && bits === 32) { bytes = 4; read = (o) => buf.readInt32LE(o) / 2147483648; }
  else if (tag === 3 && bits === 32) { bytes = 4; read = (o) => buf.readFloatLE(o); }
  else if (tag === 3 && bits === 64) { bytes = 8; read = (o) => buf.readDoubleLE(o); }
  else return null;
  const n = Math.floor((end - start) / bytes);
  if (n < 1) return null;
  let sum = 0;
  for (let i = 0, o = start; i < n; i++, o += bytes) { const v = read(o); sum += v * v; }
  const ms = sum / n;
  if (!(ms > 0) || !Number.isFinite(ms)) return null;
  return 10 * Math.log10(ms);
}

/** RMS dB of a WAV file on disk, or null (unreadable, not a WAV, silent). */
export function wavFileRmsDb(file) {
  let buf;
  try { buf = fs.readFileSync(file); } catch { return null; }
  return wavRmsDb(buf);
}

/** The most two clips of one check may differ in RMS level. */
export const MAX_CLIP_SPREAD_DB = 1.0;

/**
 * Problem text when the measurable clips of one check are more than MAX_CLIP_SPREAD_DB apart, else null.
 * clips: [{ label, db }] where db is null for a clip that could not be measured (skipped, never refused).
 */
export function clipLevelProblem(clips, where) {
  if (!clips || clips.length < 2) return null;
  const m = clips.filter(c => typeof c.db === 'number');
  if (m.length < 2) return null;
  const spread = Math.max(...m.map(c => c.db)) - Math.min(...m.map(c => c.db));
  if (spread <= MAX_CLIP_SPREAD_DB) return null;
  const list = m.map(c => `"${c.label}" ${c.db.toFixed(1)} dB`).join(', ');
  return `${where}: the clips are not level-matched (RMS ${list}; ${spread.toFixed(1)} dB apart, at most ${MAX_CLIP_SPREAD_DB.toFixed(1)} dB). Level-match them first (gain one clip so its RMS matches the other), then attach. (--allow-check-owner overrides.)`;
}
