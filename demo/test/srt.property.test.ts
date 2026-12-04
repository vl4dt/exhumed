import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
// @ts-expect-error plain .mjs module without type declarations
import { buildSrt, formatSrtTimestamp, splitCaptionLines } from '../lib/srt.mjs';
// @ts-expect-error plain .mjs module without type declarations
import { computeTimeline } from '../lib/timeline.mjs';

interface TimelineEntry {
  id: string;
  startSec: number;
  durationSec: number;
}
const build = buildSrt as (t: TimelineEntry[], m: Map<string, string>) => string;
const fmt = formatSrtTimestamp as (s: number) => string;
const split = splitCaptionLines as (t: string, n?: number) => string[];
const timelineOf = computeTimeline as (
  s: Array<{ id: string; durationSec: number }>,
  gap?: number,
) => TimelineEntry[];

const TS = /^(\d{2,}):([0-5]\d):([0-5]\d),(\d{3})$/;
const toMs = (ts: string): number => {
  const m = TS.exec(ts);
  if (!m) throw new Error(`malformed timestamp: ${ts}`);
  return Number(m[1]) * 3_600_000 + Number(m[2]) * 60_000 + Number(m[3]) * 1000 + Number(m[4]);
};

// Assumption: scene durations are at least 0.5 s, as for real narration clips.
// A scene shorter than a millisecond per caption line would collapse cues to
// zero length; that sub-millisecond case is deliberately out of scope.
const sceneDuration = fc.double({ min: 0.5, max: 60, noNaN: true });
const word = fc.stringMatching(/^[A-Za-z0-9.,'-]{1,50}$/);
const pause = fc.integer({ min: 1, max: 900 }).map((n) => `[[slnc ${n}]]`);
const sceneText = fc
  .array(fc.oneof({ weight: 8, arbitrary: word }, { weight: 1, arbitrary: pause }), {
    minLength: 1,
    maxLength: 60,
  })
  .map((parts) => parts.join(' '))
  .filter((t) => split(t).length > 0);

const scenario = fc
  .array(fc.tuple(sceneDuration, sceneText), { minLength: 1, maxLength: 8 })
  .map((rows) => {
    const scenes = rows.map(([durationSec], i) => ({ id: `scene-${i}`, durationSec }));
    const texts = new Map(rows.map(([, text], i) => [`scene-${i}`, text] as const));
    return { timeline: timelineOf(scenes), texts };
  });

interface Cue {
  number: number;
  startMs: number;
  endMs: number;
  lines: string[];
}
const parse = (srt: string): Cue[] =>
  srt
    .split('\n\n')
    .map((b) => b.replace(/\n$/, ''))
    .filter((b) => b.length > 0)
    .map((block) => {
      const [num, range, ...lines] = block.split('\n');
      const m = /^(\S+) --> (\S+)$/.exec(range ?? '');
      if (!m) throw new Error(`malformed cue range: ${range}`);
      return {
        number: Number(num),
        startMs: toMs(m[1] as string),
        endMs: toMs(m[2] as string),
        lines,
      };
    });

describe('Property 3: SRT timestamps and cues are well-formed', () => {
  /** **Validates: Requirements 6.4, 6.5** */
  it('formats timestamps as HH:MM:SS,mmm and round-trips to milliseconds', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 400_000_000 }), (ms) => {
        const ts = fmt(ms / 1000);
        expect(ts).toMatch(TS);
        expect(toMs(ts)).toBe(ms);
      }),
      { numRuns: 100 },
    );
  });

  /** **Validates: Requirements 6.4, 6.5** */
  it('formats timestamps monotonically', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 400_000, noNaN: true }),
        fc.double({ min: 0, max: 400_000, noNaN: true }),
        (a, b) => {
          const [lo, hi] = a <= b ? [a, b] : [b, a];
          expect(toMs(fmt(lo))).toBeLessThanOrEqual(toMs(fmt(hi)));
        },
      ),
      { numRuns: 100 },
    );
  });

  /** **Validates: Requirements 6.4, 6.5** */
  it('builds sequential, ordered, non-overlapping cues inside their scene spans', () => {
    fc.assert(
      fc.property(scenario, ({ timeline, texts }) => {
        const cues = parse(build(timeline, texts));

        // One cue per caption line, numbered from 1 without gaps.
        const expectedLines = timeline.flatMap((e) => split(texts.get(e.id) ?? ''));
        expect(cues.map((c) => c.number)).toEqual(cues.map((_, i) => i + 1));
        expect(cues.map((c) => c.lines)).toEqual(expectedLines.map((l) => [l]));

        cues.forEach((cue, i) => {
          expect(cue.startMs).toBeLessThan(cue.endMs);
          const prev = cues[i - 1];
          if (prev) expect(prev.endMs).toBeLessThanOrEqual(cue.startMs);
          for (const line of cue.lines) expect(line.length).toBeLessThanOrEqual(42);
        });

        // Each scene's cues stay within [start, start + duration].
        let at = 0;
        for (const entry of timeline) {
          const count = split(texts.get(entry.id) ?? '').length;
          const startMs = Math.round(entry.startSec * 1000);
          const endMs = Math.round((entry.startSec + entry.durationSec) * 1000);
          for (const cue of cues.slice(at, at + count)) {
            expect(cue.startMs).toBeGreaterThanOrEqual(startMs);
            expect(cue.endMs).toBeLessThanOrEqual(endMs);
          }
          at += count;
        }
        expect(at).toBe(cues.length);
      }),
      { numRuns: 100 },
    );
  });
});
