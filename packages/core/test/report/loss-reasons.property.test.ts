import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { GenericColumn } from '../../src/report/generic-table.js';
import { computeLossReasons, type LossReason } from '../../src/report/loss.js';
import { arbGenericColumn } from './arbitraries.js';

// Validates: Requirements 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9

const RUNS = { numRuns: 200 };
const ORDER: readonly LossReason[] = [
  'UNINTERPRETED_BYTES',
  'POSSIBLE_NUMERIC_PRECISION_LOSS',
  'REPLACEMENT_CHARACTERS_PRESENT',
  'MEMO_RETURNED_AS_BYTES',
  'MEMO_NOT_PROVIDED',
];

/**
 * Expected result, written from the requirement text (5.3 to 5.8) and not from loss.ts.
 * Conditions are evaluated independently, then emitted in the order the requirement lists them.
 */
function expectedFor(
  column: GenericColumn,
  hasMemoInput: boolean,
): { reasons: LossReason[]; replacementCharacterValues: number } {
  const isMemo = column.normalizedType === 'memo';
  const isText = column.normalizedType === 'string' || isMemo;

  const uninterpreted = column.normalizedType === 'unknown'; // 5.3
  const numericSource = column.sourceType === 'N' || column.sourceType === 'F';
  const significantDigits = column.length - (column.decimals > 0 ? 1 : 0);
  const precision = numericSource && significantDigits > 15; // 5.4

  const replacementCount = isText
    ? column.values.filter((v) => typeof v === 'string' && /\ufffd/.test(v)).length
    : 0;
  const replacement = replacementCount >= 1; // 5.5
  const bytes = isMemo && column.values.some((v) => ArrayBuffer.isView(v)); // 5.6
  const notProvided = isMemo && !hasMemoInput; // 5.7

  const flags: ReadonlyArray<readonly [boolean, LossReason]> = [
    [uninterpreted, 'UNINTERPRETED_BYTES'],
    [precision, 'POSSIBLE_NUMERIC_PRECISION_LOSS'],
    [replacement, 'REPLACEMENT_CHARACTERS_PRESENT'],
    [bytes, 'MEMO_RETURNED_AS_BYTES'],
    [notProvided, 'MEMO_NOT_PROVIDED'],
  ];
  return {
    reasons: flags.filter(([hit]) => hit).map(([, reason]) => reason),
    replacementCharacterValues: replacementCount,
  };
}

// Columns whose source type, length and decimals are pushed to the 15/16 precision boundary,
// and whose values may hold U+FFFD whatever the normalized type is.
const arbBoundaryColumn: fc.Arbitrary<GenericColumn> = fc
  .tuple(
    arbGenericColumn(),
    fc.constantFrom('N', 'F', 'C', 'M', 'I', '?'),
    fc.oneof(fc.constantFrom(14, 15, 16, 17, 18), fc.integer({ min: 0, max: 40 })),
    fc.oneof(fc.constantFrom(0, 1, 2), fc.integer({ min: 0, max: 8 })),
    fc.boolean(),
  )
  .map(([column, sourceType, length, decimals, plantReplacement]): GenericColumn => {
    const values = plantReplacement
      ? column.values.map((v, i) => (i % 2 === 0 ? `a\ufffdb${i}` : v))
      : column.values;
    return { ...column, sourceType, length, decimals, values };
  });

describe('loss reasons', () => {
  // Feature: verification-report, Property 8: Loss reasons trigger exactly on their stated condition, in fixed order
  it('triggers exactly the reasons whose condition holds, in the fixed order', () => {
    fc.assert(
      fc.property(arbBoundaryColumn, fc.boolean(), (column, hasMemoInput) => {
        const before = JSON.stringify(
          column.values.map((v) => (v instanceof Uint8Array ? [...v] : v)),
        );
        const actual = computeLossReasons(column, hasMemoInput);
        const expected = expectedFor(column, hasMemoInput);

        expect(actual.reasons).toEqual(expected.reasons);
        expect(actual.replacementCharacterValues).toBe(expected.replacementCharacterValues);

        // Order follows the fixed union order and has no duplicates (5.8).
        const positions = actual.reasons.map((r) => ORDER.indexOf(r));
        expect(positions.every((p) => p >= 0)).toBe(true);
        expect(positions).toEqual([...positions].sort((a, b) => a - b));
        expect(new Set(actual.reasons).size).toBe(actual.reasons.length);

        // `lossy` is true exactly when the list is non-empty (5.2).
        expect(actual.reasons.length > 0).toBe(expected.reasons.length > 0);

        // The column is not modified.
        expect(
          JSON.stringify(column.values.map((v) => (v instanceof Uint8Array ? [...v] : v))),
        ).toBe(before);
      }),
      RUNS,
    );
  });

  // Feature: verification-report, Property 8: Loss reasons trigger exactly on their stated condition, in fixed order
  it('applies the 15-digit precision rule at the boundary for N and F, with and without decimals', () => {
    fc.assert(
      fc.property(
        arbGenericColumn({ normalizedType: 'number', rowCount: 0 }),
        fc.constantFrom('N', 'F'),
        fc.integer({ min: 12, max: 20 }),
        fc.integer({ min: 0, max: 4 }),
        (column, sourceType, length, decimals) => {
          const result = computeLossReasons({ ...column, sourceType, length, decimals }, true);
          const digits = decimals === 0 ? length : length - 1;
          const expected: LossReason[] = digits > 15 ? ['POSSIBLE_NUMERIC_PRECISION_LOSS'] : [];
          expect(result.reasons).toEqual(expected);
        },
      ),
      RUNS,
    );
  });

  // Feature: verification-report, Property 8: Loss reasons trigger exactly on their stated condition, in fixed order
  it('never applies the precision rule to a non-numeric source type', () => {
    fc.assert(
      fc.property(
        arbGenericColumn({ normalizedType: 'string', rowCount: 0 }),
        fc.constantFrom('C', 'M', 'I', 'O', 'Y', 'D', 'L', 'n', 'f', ''),
        fc.integer({ min: 16, max: 254 }),
        fc.integer({ min: 0, max: 8 }),
        (column, sourceType, length, decimals) => {
          const result = computeLossReasons({ ...column, sourceType, length, decimals }, true);
          expect(result.reasons).toEqual([]);
        },
      ),
      RUNS,
    );
  });

  describe('15-digit precision boundary', () => {
    const base: GenericColumn = {
      name: 'AMOUNT',
      sourceType: 'N',
      normalizedType: 'number',
      length: 15,
      decimals: 0,
      values: [],
    };
    const reasonsFor = (patch: Partial<GenericColumn>): LossReason[] =>
      computeLossReasons({ ...base, ...patch }, true).reasons;
    const flagged: LossReason[] = ['POSSIBLE_NUMERIC_PRECISION_LOSS'];

    it.each([
      ['N', 15, 0, []],
      ['N', 16, 0, flagged],
      ['F', 15, 0, []],
      ['F', 16, 0, flagged],
      ['N', 16, 2, []],
      ['N', 17, 2, flagged],
      ['F', 16, 1, []],
      ['F', 17, 1, flagged],
    ] as const)('source %s, length %i, decimals %i', (sourceType, length, decimals, expected) => {
      expect(reasonsFor({ sourceType, length, decimals })).toEqual(expected);
    });
  });

  describe('replacementCharacterValues', () => {
    it('counts values, not occurrences, and ignores non-text types', () => {
      const text: GenericColumn = {
        name: 'T',
        sourceType: 'C',
        normalizedType: 'string',
        length: 10,
        decimals: 0,
        values: ['\ufffd\ufffd', 'ok', '', null, 'x\ufffd'],
      };
      expect(computeLossReasons(text, true)).toEqual({
        reasons: ['REPLACEMENT_CHARACTERS_PRESENT'],
        replacementCharacterValues: 2,
      });
      expect(computeLossReasons({ ...text, normalizedType: 'unknown' }, true)).toEqual({
        reasons: ['UNINTERPRETED_BYTES'],
        replacementCharacterValues: 0,
      });
    });
  });
});
