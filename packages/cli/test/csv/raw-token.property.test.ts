import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { decodeRawToken, encodeRawToken } from '../../src/csv/raw-token.js';

/** Arbitrary byte sequences, including the empty array and every byte value 0-255. */
const arbBytes = fc.oneof(
  fc.uint8Array({ minLength: 0, maxLength: 64 }),
  fc.uint8Array({ minLength: 0, maxLength: 1024 }),
  fc.constant(new Uint8Array(Array.from({ length: 256 }, (_, i) => i))),
  fc.constant(new Uint8Array(0)),
);

describe('raw-bytes token', () => {
  // Feature: cli, Property 7: The raw-bytes token is lossless for any byte sequence
  // **Validates: Requirements 3.7**
  it('decodes back to the original bytes and contains no CSV-special characters', () => {
    fc.assert(
      fc.property(arbBytes, (bytes) => {
        const copy = new Uint8Array(bytes);
        const token = encodeRawToken(bytes);
        expect(bytes).toEqual(copy);
        expect(token.startsWith('=RAW:')).toBe(true);
        expect(token).not.toMatch(/[,"\r\n]/);
        const decoded = decodeRawToken(token);
        expect(decoded).not.toBeNull();
        expect(decoded).toEqual(bytes);
      }),
      { numRuns: 200 },
    );
  });

  // Feature: cli, Property 7: The raw-bytes token is lossless for any byte sequence
  // **Validates: Requirements 3.7**
  it('returns null for text lacking the prefix', () => {
    fc.assert(
      fc.property(
        fc.string().filter((s) => !s.startsWith('=RAW:')),
        (text) => {
          expect(decodeRawToken(text)).toBeNull();
        },
      ),
    );
  });
});
