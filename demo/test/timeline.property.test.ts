import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
// @ts-expect-error plain .mjs module without type declarations
import { computeTimeline } from '../lib/timeline.mjs';

interface Entry {
  id: string;
  startSec: number;
  durationSec: number;
}

const EPS = 1e-6;
const LIMIT_SEC = 180;
const DEFAULT_GAP = 0.4;

// Up to 12 scenes of 0.1 to 12 s: worst case 144 s of audio plus 11 gaps of up to 3 s stays under 180 s.
const scenesArb = fc.array(
  fc.record({
    id: fc.uuid(),
    durationSec: fc.double({ min: 0.1, max: 12, noNaN: true }),
  }),
  { minLength: 1, maxLength: 12 },
);
const gapArb = fc.double({ min: 0, max: 3, noNaN: true });

describe('computeTimeline', () => {
  // Feature: demo-video, Property 2: Timeline entries never overlap and the total stays under the limit
  // **Validates: Requirements 6.1, 1.3**
  it('keeps order, never overlaps, and ends at the sum of durations and gaps', () => {
    fc.assert(
      fc.property(scenesArb, fc.option(gapArb, { nil: undefined }), (scenes, gapOpt) => {
        const gap = gapOpt ?? DEFAULT_GAP;
        const timeline: Entry[] =
          gapOpt === undefined ? computeTimeline(scenes) : computeTimeline(scenes, gapOpt);

        expect(timeline).toHaveLength(scenes.length);

        let expectedStart = 0;
        timeline.forEach((entry, i) => {
          expect(entry.id).toBe(scenes[i].id);
          expect(entry.durationSec).toBe(scenes[i].durationSec);
          // start equals the sum of all earlier durations and gaps
          expect(Math.abs(entry.startSec - expectedStart)).toBeLessThan(EPS);
          expectedStart += scenes[i].durationSec + gap;
        });

        // [start, start + duration) intervals do not intersect
        for (let i = 0; i < timeline.length; i++) {
          for (let j = i + 1; j < timeline.length; j++) {
            const a = timeline[i];
            const b = timeline[j];
            expect(a.startSec + a.durationSec).toBeLessThanOrEqual(b.startSec + EPS);
          }
        }

        // end of last entry = every duration plus the gaps between scenes
        const last = timeline[timeline.length - 1];
        const total = scenes.reduce((sum, s) => sum + s.durationSec, 0) + gap * (scenes.length - 1);
        expect(Math.abs(last.startSec + last.durationSec - total)).toBeLessThan(EPS);

        // total stays under the 180 s limit for inputs that fit it
        expect(last.startSec + last.durationSec).toBeLessThan(LIMIT_SEC);
      }),
      { numRuns: 100 },
    );
  });
});
