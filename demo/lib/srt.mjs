// SRT caption formatting. Pure functions; no I/O.

const DEFAULT_MAX_LINE_LEN = 42;

/**
 * Format seconds as an SRT timestamp, HH:MM:SS,mmm.
 * Non-finite or negative input is clamped to zero.
 * @param {number} totalSeconds
 * @returns {string}
 */
export function formatSrtTimestamp(totalSeconds) {
  const ms = Number.isFinite(totalSeconds) ? Math.max(0, Math.round(totalSeconds * 1000)) : 0;
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  const milli = ms % 1000;
  const pad = (n, w) => String(n).padStart(w, '0');
  return `${pad(h, 2)}:${pad(m, 2)}:${pad(s, 2)},${pad(milli, 3)}`;
}

/**
 * Split caption text into lines of at most maxLineLen characters.
 * Breaks on whitespace; a single word longer than the limit is split hard.
 * Embedded `say` pause markers such as [[slnc 300]] are removed.
 * @param {string} text
 * @param {number} [maxLineLen]
 * @returns {string[]}
 */
export function splitCaptionLines(text, maxLineLen = DEFAULT_MAX_LINE_LEN) {
  const limit = Math.max(1, Math.floor(maxLineLen));
  const words = String(text)
    .replace(/\[\[[^\]]*\]\]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 0);

  const lines = [];
  let current = '';
  for (let word of words) {
    while (word.length > limit) {
      if (current) {
        lines.push(current);
        current = '';
      }
      lines.push(word.slice(0, limit));
      word = word.slice(limit);
    }
    if (current === '') {
      current = word;
    } else if (current.length + 1 + word.length <= limit) {
      current += ' ' + word;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/**
 * Build SRT text. Each scene's time span is divided evenly across its caption
 * lines, one cue per line. Scenes with no caption text produce no cues.
 * @param {Array<{id: string, startSec: number, durationSec: number}>} timeline
 * @param {Map<string, string>} textsById
 * @returns {string}
 */
export function buildSrt(timeline, textsById) {
  const blocks = [];
  let index = 1;
  for (const entry of timeline) {
    const lines = splitCaptionLines(textsById.get(entry.id) ?? '');
    if (lines.length === 0) continue;
    const startMs = Math.round(entry.startSec * 1000);
    const spanMs = Math.round((entry.startSec + entry.durationSec) * 1000) - startMs;
    const n = lines.length;
    let prevMs = startMs;
    for (let i = 0; i < n; i++) {
      // Boundaries are integer milliseconds, shared between neighbouring cues.
      const endMs = i === n - 1 ? startMs + spanMs : startMs + Math.round((spanMs * (i + 1)) / n);
      blocks.push(
        `${index}\n${formatSrtTimestamp(prevMs / 1000)} --> ${formatSrtTimestamp(endMs / 1000)}\n${lines[i]}\n`,
      );
      prevMs = endMs;
      index += 1;
    }
  }
  return blocks.join('\n');
}
