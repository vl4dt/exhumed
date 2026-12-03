import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import type { DbfValue } from '../../src/dbf/types.js';
import { columnChecksum } from '../../src/report/checksum.js';

// Validates: Requirements 7.1, 7.11, 7.12, 7.13

const RUNS = { numRuns: 100 };

// Local arbitraries. Numbers exclude NaN and -0, which the canonical encoding folds on purpose.
const finiteNumber = fc.double({ noNaN: true }).map((n) => (n === 0 ? 0 : n));
const confusable: fc.Arbitrary<DbfValue> = fc.constantFrom<DbfValue>(
  null,
  0,
  '',
  false,
  true,
  '0',
  new Uint8Array(0),
);
const valueArb: fc.Arbitrary<DbfValue> = fc.oneof(
  { weight: 3, arbitrary: confusable },
  fc.constant<DbfValue>(null),
  finiteNumber,
  fc.boolean(),
  fc.string({ unit: 'binary' }),
  fc.uint8Array({ maxLength: 16 }),
);
const typeArb = fc.constantFrom('string', 'number', 'boolean', 'bytes', 'date', 'datetime');
const valuesArb = fc.array(valueArb, { minLength: 1, maxLength: 12 });

function same(a: DbfValue, b: DbfValue): boolean {
  if (a instanceof Uint8Array || b instanceof Uint8Array) {
    return (
      a instanceof Uint8Array &&
      b instanceof Uint8Array &&
      a.length === b.length &&
      a.every((byte, i) => byte === b[i])
    );
  }
  return a === b;
}

interface ColumnMeta {
  name: string;
  sourceType: string;
  length: number;
  decimals: number;
}

// The checksum API takes no metadata. This helper makes the independence claim explicit:
// metadata is built and discarded, and only type and values reach columnChecksum.
function checksumOf(type: string, values: readonly DbfValue[], _meta?: ColumnMeta): string {
  return columnChecksum(type, values);
}

const metaArb: fc.Arbitrary<ColumnMeta> = fc.record({
  name: fc.string({ maxLength: 12 }),
  sourceType: fc.string({ maxLength: 8 }),
  length: fc.nat(255),
  decimals: fc.nat(15),
});

describe('columnChecksum sensitivity and independence', () => {
  it('Feature: verification-report, Property 9: Column checksum sensitivity and independence', () => {
    // Feature: verification-report, Property 9: Column checksum sensitivity and independence
    // Output format: 64 lowercase hex characters.
    fc.assert(
      fc.property(typeArb, fc.array(valueArb, { maxLength: 12 }), (type, values) => {
        expect(columnChecksum(type, values)).toMatch(/^[0-9a-f]{64}$/);
      }),
      RUNS,
    );
  });

  it('changing any single value to a different one changes the checksum', () => {
    // Feature: verification-report, Property 9: Column checksum sensitivity and independence
    fc.assert(
      fc.property(typeArb, valuesArb, fc.nat(), valueArb, (type, values, rawIndex, replacement) => {
        const index = rawIndex % values.length;
        const original = values[index] as DbfValue;
        fc.pre(!same(original, replacement));
        const changed = values.slice();
        changed[index] = replacement;
        const before = columnChecksum(type, values);
        const after = columnChecksum(type, changed);
        expect(before).toMatch(/^[0-9a-f]{64}$/);
        expect(after).toMatch(/^[0-9a-f]{64}$/);
        expect(after).not.toBe(before);
      }),
      RUNS,
    );
  });

  it('distinguishes null, 0, empty string, and false in every position', () => {
    // Feature: verification-report, Property 9: Column checksum sensitivity and independence
    const group: DbfValue[] = [null, 0, '', false];
    fc.assert(
      fc.property(
        typeArb,
        valuesArb,
        fc.nat(),
        fc.constantFrom(...group),
        fc.constantFrom(...group),
        (type, values, rawIndex, from, to) => {
          fc.pre(from !== to);
          const index = rawIndex % values.length;
          const a = values.slice();
          const b = values.slice();
          a[index] = from;
          b[index] = to;
          expect(columnChecksum(type, a)).not.toBe(columnChecksum(type, b));
        },
      ),
      RUNS,
    );
  });

  it('depends only on normalized type, row count, and values', () => {
    // Feature: verification-report, Property 9: Column checksum sensitivity and independence
    fc.assert(
      fc.property(typeArb, valuesArb, metaArb, metaArb, (type, values, metaA, metaB) => {
        // Deep copy of values, so equality is by content, not identity.
        const copy = values.map((v) => (v instanceof Uint8Array ? v.slice() : v));
        expect(checksumOf(type, copy, metaB)).toBe(checksumOf(type, values, metaA));
      }),
      RUNS,
    );
  });

  it('changes when the normalized type or the row count changes', () => {
    // Feature: verification-report, Property 9: Column checksum sensitivity and independence
    fc.assert(
      fc.property(typeArb, typeArb, valuesArb, (typeA, typeB, values) => {
        fc.pre(typeA !== typeB);
        expect(columnChecksum(typeA, values)).not.toBe(columnChecksum(typeB, values));
        expect(columnChecksum(typeA, values)).not.toBe(columnChecksum(typeA, values.slice(1)));
      }),
      RUNS,
    );
  });

  it('swapping two differing values in different rows changes the checksum', () => {
    // Feature: verification-report, Property 9: Column checksum sensitivity and independence
    fc.assert(
      fc.property(
        typeArb,
        fc.array(valueArb, { minLength: 2, maxLength: 12 }),
        fc.nat(),
        fc.nat(),
        (type, values, rawI, rawJ) => {
          const i = rawI % values.length;
          const j = rawJ % values.length;
          fc.pre(i !== j);
          const a = values[i] as DbfValue;
          const b = values[j] as DbfValue;
          fc.pre(!same(a, b));
          const swapped = values.slice();
          swapped[i] = b;
          swapped[j] = a;
          expect(columnChecksum(type, swapped)).not.toBe(columnChecksum(type, values));
        },
      ),
      RUNS,
    );
  });
});
