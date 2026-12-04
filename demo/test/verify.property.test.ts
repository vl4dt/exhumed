import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
// @ts-expect-error plain .mjs module without type declarations
import { checkStreams, checkDuration, parseProbe } from '../lib/verify.mjs';

interface Stream {
  codecType: string;
  codecName: string;
  width?: number;
  height?: number;
}

const streamArb: fc.Arbitrary<Stream> = fc.record(
  {
    codecType: fc.constantFrom('video', 'audio', 'subtitle', 'data', ''),
    codecName: fc.constantFrom('h264', 'hevc', 'vp8', 'vp9', 'aac', 'opus', ''),
    width: fc.constantFrom(1920, 1280, 1080, 0, 3840),
    height: fc.constantFrom(1080, 720, 1920, 0, 2160),
  },
  { requiredKeys: ['codecType', 'codecName'] },
);
const streamsArb = fc.array(streamArb, { maxLength: 8 });

// Oracle written as three independent boolean conditions, not a copy of the module's filter chain.
function predictFailures(streams: Stream[]): string[] {
  let hasH264Video = false;
  let hasAudio = false;
  let hasFullHd = false;
  for (const s of streams) {
    if (s.codecType === 'video' && s.codecName === 'h264') hasH264Video = true;
    if (s.codecType === 'audio') hasAudio = true;
    if (s.codecType === 'video' && s.width === 1920 && s.height === 1080) hasFullHd = true;
  }
  const out: string[] = [];
  if (!hasH264Video) out.push('h264-video-stream');
  if (!hasAudio) out.push('audio-stream');
  if (!hasFullHd) out.push('resolution-1920x1080');
  return out;
}

describe('checkStreams', () => {
  // Feature: demo-video, Property 6: Stream checks correctly classify any probe result
  // **Validates: Requirements 7.2, 1.2**
  it('returns exactly the failed checks the oracle predicts', () => {
    fc.assert(
      fc.property(
        streamsArb,
        fc.double({ min: 0, max: 400, noNaN: true }),
        (streams, durationSec) => {
          expect(checkStreams({ durationSec, streams })).toEqual(predictFailures(streams));
        },
      ),
      { numRuns: 300 },
    );
  });

  // **Validates: Requirements 7.2, 1.2**
  it('returns an empty list when a 1920x1080 h264 video and an audio stream are present', () => {
    fc.assert(
      fc.property(streamsArb, streamsArb, streamsArb, (before, middle, after) => {
        const streams = [
          ...before,
          { codecType: 'video', codecName: 'h264', width: 1920, height: 1080 },
          ...middle,
          { codecType: 'audio', codecName: 'aac' },
          ...after,
        ];
        expect(checkStreams({ durationSec: 10, streams })).toEqual([]);
      }),
      { numRuns: 100 },
    );
  });

  // **Validates: Requirements 7.2, 1.2**
  it('reports all three checks for an empty stream list', () => {
    expect(checkStreams({ durationSec: 0, streams: [] })).toEqual([
      'h264-video-stream',
      'audio-stream',
      'resolution-1920x1080',
    ]);
  });
});

describe('checkDuration', () => {
  // **Validates: Requirements 1.4**
  it('fails at or above the limit and passes below it', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 1000, noNaN: true }), (durationSec) => {
        const result = checkDuration(durationSec);
        if (durationSec >= 180) expect(typeof result).toBe('string');
        else expect(result).toBeNull();
      }),
      { numRuns: 300 },
    );
  });

  // **Validates: Requirements 1.4**
  it('treats exactly 180 as a failure and the next lower double as a pass', () => {
    expect(checkDuration(180)).not.toBeNull();
    expect(checkDuration(179.99999999999997)).toBeNull();
  });

  // **Validates: Requirements 1.4**
  it('honours a custom limit with the same boundary', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 1, max: 500, noNaN: true }),
        fc.double({ min: 0, max: 600, noNaN: true }),
        (limit, durationSec) => {
          const result = checkDuration(durationSec, limit);
          expect(result === null).toBe(durationSec < limit);
        },
      ),
      { numRuns: 200 },
    );
  });
});

describe('parseProbe', () => {
  // **Validates: Requirements 7.2**
  it('never throws on arbitrary JSON values and always returns a finite duration and a streams array', () => {
    fc.assert(
      fc.property(fc.jsonValue(), (raw) => {
        const probe = parseProbe(raw);
        expect(Number.isFinite(probe.durationSec)).toBe(true);
        expect(Array.isArray(probe.streams)).toBe(true);
      }),
      { numRuns: 300 },
    );
  });

  // **Validates: Requirements 7.2**
  it('never throws on ffprobe-shaped objects with hostile field types', () => {
    const junk = fc.oneof(fc.jsonValue(), fc.constant(undefined));
    const rawArb = fc.record(
      {
        format: fc.oneof(junk, fc.record({ duration: junk }, { requiredKeys: [] })),
        streams: fc.oneof(
          junk,
          fc.array(
            fc.oneof(
              junk,
              fc.record(
                { codec_type: junk, codec_name: junk, width: junk, height: junk },
                { requiredKeys: [] },
              ),
            ),
            { maxLength: 6 },
          ),
        ),
      },
      { requiredKeys: [] },
    );
    fc.assert(
      fc.property(rawArb, (raw) => {
        const probe = parseProbe(raw);
        expect(Number.isFinite(probe.durationSec)).toBe(true);
        for (const s of probe.streams) {
          expect(typeof s.codecType).toBe('string');
          expect(typeof s.codecName).toBe('string');
        }
      }),
      { numRuns: 300 },
    );
  });

  // Regression: seed 464657764. String(obj) on an object with a "toString" own property throws.
  // **Validates: Requirements 7.2**
  it('codec_name object with own toString property (seed 464657764)', () => {
    const probe = parseProbe(JSON.parse('{"streams":[{"codec_name":{"toString":""}}]}'));
    expect(probe).toEqual({ durationSec: 0, streams: [{ codecType: '', codecName: '' }] });
    expect(parseProbe(JSON.parse('{"format":{"duration":{"toString":""}}}')).durationSec).toBe(0);
  });

  // **Validates: Requirements 7.2**
  it('maps well-formed ffprobe output to the same streams and duration', () => {
    fc.assert(
      fc.property(
        streamsArb,
        fc.double({ min: 0, max: 400, noNaN: true }),
        (streams, durationSec) => {
          const raw = {
            format: { duration: String(durationSec) },
            streams: streams.map((s) => ({
              codec_type: s.codecType,
              codec_name: s.codecName,
              ...(s.width !== undefined ? { width: s.width } : {}),
              ...(s.height !== undefined ? { height: s.height } : {}),
            })),
          };
          const probe = parseProbe(raw);
          expect(probe.streams).toEqual(streams);
          expect(probe.durationSec).toBe(durationSec);
        },
      ),
      { numRuns: 200 },
    );
  });
});
