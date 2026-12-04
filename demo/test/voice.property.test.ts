import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
// @ts-expect-error plain .mjs module without type declarations
import { resolveVoice, voiceRequestFromEnv, DEFAULT_VOICE, FALLBACK_VOICE } from '../lib/voice.mjs';

interface VoiceResolution {
  ok: boolean;
  voice: string;
  tried: string[];
}
const resolve = resolveVoice as (i: string[], r: string, f: string) => VoiceResolution;
const fromEnv = voiceRequestFromEnv as (env: Record<string, string | undefined>) => {
  requested: string;
  fallback: string;
};

const voiceName = fc.stringMatching(/^[A-Za-z][A-Za-z0-9 ()]{0,19}$/);
const installedList = fc.array(voiceName, { maxLength: 12 });

// Distinct requested/fallback pair plus an installed list built from independent presence flags.
const scenario = fc
  .tuple(voiceName, voiceName, installedList, fc.boolean(), fc.boolean())
  .filter(([requested, fallback]) => requested !== fallback)
  .map(([requested, fallback, others, hasRequested, hasFallback]) => {
    const installed = others.filter((n) => n !== requested && n !== fallback);
    if (hasRequested) installed.push(requested);
    if (hasFallback) installed.push(fallback);
    return { requested, fallback, installed, hasRequested, hasFallback };
  });

describe('Property 1: voice resolution never substitutes an explicit request', () => {
  it('Feature: demo-video, Property 1: requested voice wins when installed; fallback only when requested is absent; otherwise ok false listing both', () => {
    // **Validates: Requirements 2.1, 2.2, 2.4**
    fc.assert(
      fc.property(scenario, ({ requested, fallback, installed, hasRequested, hasFallback }) => {
        const result = resolve(installed, requested, fallback);
        if (hasRequested) {
          expect(result).toEqual({ ok: true, voice: requested, tried: [requested] });
        } else if (hasFallback) {
          expect(result.ok).toBe(true);
          expect(result.voice).toBe(fallback);
          expect(result.tried).toEqual([requested, fallback]);
        } else {
          expect(result.ok).toBe(false);
          expect(result.tried).toEqual([requested, fallback]);
        }
      }),
      { numRuns: 200 },
    );
  });

  it('never substitutes when fallback equals requested (explicit request)', () => {
    // **Validates: Requirements 2.4**
    fc.assert(
      fc.property(voiceName, installedList, (requested, others) => {
        const installed = others.filter((n) => n !== requested);
        const result = resolve(installed, requested, requested);
        expect(result.ok).toBe(false);
        expect(result.voice).toBe('');
        expect(result.tried).toEqual([requested]);
      }),
      { numRuns: 200 },
    );
  });

  it('an explicit DEMO_VOICE never resolves to another voice, whatever is installed', () => {
    // **Validates: Requirements 2.1, 2.2, 2.4**
    fc.assert(
      fc.property(voiceName, installedList, (explicit, installed) => {
        const { requested, fallback } = fromEnv({ DEMO_VOICE: explicit });
        const result = resolve(installed, requested, fallback);
        if (result.ok) expect(result.voice).toBe(requested);
        expect(result.ok).toBe(installed.includes(requested));
      }),
      { numRuns: 200 },
    );
  });

  it('without DEMO_VOICE the defaults apply: Ava first, Zoe only as fallback', () => {
    // **Validates: Requirements 2.1, 2.2**
    fc.assert(
      fc.property(
        fc.constantFrom<Record<string, string | undefined>>(
          {},
          { DEMO_VOICE: '' },
          { DEMO_VOICE: '  ' },
        ),
        installedList,
        (env, others) => {
          const { requested, fallback } = fromEnv(env);
          expect(requested).toBe(DEFAULT_VOICE);
          expect(fallback).toBe(FALLBACK_VOICE);
          const installed = [...others, FALLBACK_VOICE];
          expect(resolve(installed, requested, fallback).voice).toBe(FALLBACK_VOICE);
          expect(resolve([...installed, DEFAULT_VOICE], requested, fallback).voice).toBe(
            DEFAULT_VOICE,
          );
        },
      ),
      { numRuns: 100 },
    );
  });
});
