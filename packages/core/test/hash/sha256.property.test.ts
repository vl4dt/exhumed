import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createSha256, sha256Hex } from '../../src/hash/sha256.js';
import { referenceSha256Hex } from '../oracle/node-crypto.js';

// Short inputs straddle the 64-byte block and 56-byte padding boundaries; longer ones span many blocks.
const arbBytes = fc.oneof(
  fc.uint8Array({ minLength: 0, maxLength: 130 }),
  fc.uint8Array({ minLength: 0, maxLength: 1500 }),
);

// Cut points in [0, length], sorted, giving consecutive chunks (empty chunks allowed).
const arbBytesAndCuts = arbBytes.chain((bytes) =>
  fc
    .array(fc.integer({ min: 0, max: bytes.length }), { maxLength: 12 })
    .map((cuts) => ({ bytes, cuts: [...cuts].sort((a, b) => a - b) })),
);

function chunked(bytes: Uint8Array, cuts: readonly number[]): string {
  const h = createSha256();
  let start = 0;
  for (const cut of cuts) {
    h.update(bytes.slice(start, cut));
    start = cut;
  }
  h.update(bytes.slice(start));
  return h.digestHex();
}

describe('sha256', () => {
  // Feature: verification-report, Property 10: SHA-256 is chunk-invariant, non-mutating, and matches a reference
  // **Validates: Requirements 8.3, 8.5, 8.6, 8.7**
  it('is chunk-invariant, non-mutating, and matches an independent reference', () => {
    fc.assert(
      fc.property(arbBytesAndCuts, ({ bytes, cuts }) => {
        const before = bytes.slice();
        const whole = createSha256();
        whole.update(bytes);
        const wholeHex = whole.digestHex();

        expect(chunked(bytes, cuts)).toBe(wholeHex);
        expect(whole.digestHex()).toBe(wholeHex);

        const first = sha256Hex(bytes);
        expect(sha256Hex(bytes)).toBe(first);
        expect(first).toBe(wholeHex);
        expect(bytes).toEqual(before);

        expect(first).toBe(referenceSha256Hex(bytes));
      }),
      { numRuns: 200 },
    );
  });
});
