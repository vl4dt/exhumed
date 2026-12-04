import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
// @ts-expect-error plain .mjs module without type declarations
import { computeTimeline } from '../lib/timeline.mjs';
// @ts-expect-error plain .mjs module without type declarations
import { buildAdelayArgs, buildFfmpegArgs } from '../lib/assemble.mjs';

interface Entry {
  id: string;
  startSec: number;
  durationSec: number;
}

const scenesArb = fc.array(
  fc.record({
    id: fc.uuid(),
    durationSec: fc.double({ min: 0.1, max: 12, noNaN: true }),
  }),
  { minLength: 1, maxLength: 12 },
);
const gapArb = fc.double({ min: 0, max: 3, noNaN: true });

describe('buildAdelayArgs', () => {
  // Feature: demo-video, Property 5: The adelay filter argument always matches the timeline it was built from
  // **Validates: Requirements 6.2**
  it('emits one adelay per entry equal to the rounded start in milliseconds', () => {
    fc.assert(
      fc.property(scenesArb, gapArb, (scenes, gap) => {
        const timeline: Entry[] = computeTimeline(scenes, gap);
        const delays: string[] = buildAdelayArgs(timeline);

        expect(delays).toHaveLength(timeline.length);
        timeline.forEach((entry, i) => {
          const match = /^adelay=(\d+)(?::all=1)?$/.exec(delays[i]);
          expect(match).not.toBeNull();
          expect(Number(match?.[1])).toBe(Math.round(entry.startSec * 1000));
        });
      }),
      { numRuns: 100 },
    );
  });
});

describe('buildFfmpegArgs', () => {
  // Feature: demo-video, Property 5: The adelay filter argument always matches the timeline it was built from
  // **Validates: Requirements 6.2**
  it('lists each audio path as an -i input and one adelay per clip, in order', () => {
    fc.assert(
      fc.property(scenesArb, gapArb, (scenes, gap) => {
        const timeline: Entry[] = computeTimeline(scenes, gap);
        const audioPaths = new Map<string, string>(
          timeline.map((e, i) => [e.id, `/tmp/clip-${i}-${e.id}.aiff`]),
        );
        const args: string[] = buildFfmpegArgs(
          '/tmp/in.webm',
          timeline,
          audioPaths,
          '/tmp/out.mp4',
        );

        // inputs: webm first, then every clip in timeline order
        const inputs = args.flatMap((a, i) => (a === '-i' ? [args[i + 1]] : []));
        expect(inputs).toEqual(['/tmp/in.webm', ...timeline.map((e) => audioPaths.get(e.id))]);

        const graph = args[args.indexOf('-filter_complex') + 1];
        const found = [...graph.matchAll(/\[(\d+):a\]adelay=(\d+)(?::all=1)?\[d(\d+)\]/g)];
        expect(found).toHaveLength(timeline.length);
        timeline.forEach((entry, i) => {
          expect(Number(found[i][1])).toBe(i + 1);
          expect(Number(found[i][2])).toBe(Math.round(entry.startSec * 1000));
          expect(Number(found[i][3])).toBe(i);
        });
        // no adelay beyond the per-clip ones
        expect(graph.match(/adelay=/g)).toHaveLength(timeline.length);
        // output ends 2.5 s after the last clip ends
        const last = timeline[timeline.length - 1];
        expect(Number(args[args.indexOf('-t') + 1])).toBeCloseTo(
          last.startSec + last.durationSec + 2.5,
          3,
        );
      }),
      { numRuns: 100 },
    );
  });
});
