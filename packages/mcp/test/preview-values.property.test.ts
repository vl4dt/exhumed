import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import type { DbfValue } from '@exhumed/core';
import { encodePreviewValue } from '../src/preview.js';
import type { PreviewValue } from '../src/preview.js';

/** Test-only inverse of `encodePreviewValue`. */
function decodePreviewValue(value: PreviewValue): DbfValue {
  switch (value.kind) {
    case 'null':
      return null;
    case 'string':
      return value.value;
    case 'number':
      return value.value;
    case 'boolean':
      return value.value;
    case 'bytes': {
      const out = new Uint8Array(value.hex.length / 2);
      for (let i = 0; i < out.length; i++) {
        out[i] = parseInt(value.hex.slice(i * 2, i * 2 + 2), 16);
      }
      return out;
    }
  }
}

function sameValue(a: DbfValue, b: DbfValue): boolean {
  if (a instanceof Uint8Array || b instanceof Uint8Array) {
    return (
      a instanceof Uint8Array &&
      b instanceof Uint8Array &&
      a.length === b.length &&
      a.every((byte, i) => byte === b[i])
    );
  }
  return Object.is(a, b);
}

const arbBytes: fc.Arbitrary<Uint8Array> = fc.oneof(
  fc.constant(new Uint8Array(0)),
  fc.uint8Array({ maxLength: 32 }),
);

const arbDbfValue: fc.Arbitrary<DbfValue> = fc.oneof(
  fc.constant(null),
  fc.constantFrom(0, -0, 1, -1),
  fc.integer(),
  fc.double({ noNaN: true, noDefaultInfinity: true }),
  fc.boolean(),
  fc.constant(''),
  fc.string({ maxLength: 16 }),
  // Strings that look like another kind's encoding.
  fc.constantFrom('null', '0', 'true', 'false', '00', 'ff', '=RAW:00'),
  arbBytes,
);

// Feature: mcp, Property 7: Preview value encoding round-trips the DBF value kind
describe('encodePreviewValue', () => {
  it('round-trips every DbfValue through the test-only decoder', () => {
    // **Validates: Requirements 3.5**
    fc.assert(
      fc.property(arbDbfValue, (value) => {
        const decoded = decodePreviewValue(encodePreviewValue(value));
        expect(sameValue(decoded, value)).toBe(true);
      }),
      { numRuns: 200 },
    );
  });

  it('round-trips through JSON serialization (sign of zero excepted)', () => {
    // **Validates: Requirements 3.5**
    fc.assert(
      fc.property(arbDbfValue, (value) => {
        const wire = JSON.parse(JSON.stringify(encodePreviewValue(value))) as PreviewValue;
        const decoded = decodePreviewValue(wire);
        const expected = Object.is(value, -0) ? 0 : value;
        expect(sameValue(decoded, expected)).toBe(true);
      }),
      { numRuns: 200 },
    );
  });

  it('keeps null, 0, "", false and empty bytes pairwise distinguishable on the wire', () => {
    // **Validates: Requirements 3.5**
    const values: DbfValue[] = [null, 0, '', false, new Uint8Array(0)];
    const wires = values.map((v) => JSON.stringify(encodePreviewValue(v)));
    expect(new Set(wires).size).toBe(values.length);
  });

  it('never confuses bytes with a string of the same hex text', () => {
    // **Validates: Requirements 3.5**
    fc.assert(
      fc.property(arbBytes, (bytes) => {
        const encodedBytes = encodePreviewValue(bytes);
        expect(encodedBytes.kind).toBe('bytes');
        const hex = encodedBytes.kind === 'bytes' ? encodedBytes.hex : '';
        expect(hex).toMatch(/^(?:[0-9a-f]{2})*$/);
        expect(hex.length).toBe(bytes.length * 2);
        expect(JSON.stringify(encodePreviewValue(hex))).not.toBe(JSON.stringify(encodedBytes));
      }),
      { numRuns: 100 },
    );
  });
});
