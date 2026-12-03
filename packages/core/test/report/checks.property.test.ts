import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { CODES, isDiagnosticCode } from '../../src/codes.js';
import type { DbfValue } from '../../src/dbf/types.js';
import {
  checkDeletedRowsRetained,
  checkDiagnosticCodesRegistered,
  checkDiagnosticOffsetsWithinBuffer,
  checkEveryRowHasOneValuePerColumn,
  checkRowsDeclaredEqualsComputed,
  checkRowsReturnedEqualsComputed,
  checkValuesMatchNormalizedType,
} from '../../src/report/checks.js';
import type { CheckResult } from '../../src/report/checks.js';
import type { GenericColumn, GenericTable } from '../../src/report/generic-table.js';
import type { Diagnostic } from '../../src/result.js';
import {
  NORMALIZED_TYPES,
  arbGenericColumn,
  arbGenericTable,
  arbGenericValue,
  arbHostileDiagnostic,
} from './arbitraries.js';

// Validates: Requirements 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 9.8, 9.10, 16.3
//
// Requirement 9.9 (`not_run` for an unreadable file) is decided by `build.ts`, not by the check
// functions, which never return `not_run`. It is covered with the builder properties.

const RUNS = { numRuns: 100 };

const REGISTERED: readonly (keyof typeof CODES)[] = Object.keys(CODES).filter(isDiagnosticCode);
const MEMO_CODES = REGISTERED.filter((c) => CODES[c].buffer === 'memo');

function diag(code: string, offset: number): Diagnostic {
  return { code, message: 'm', offset, expected: 'e', found: 'f' };
}

function tableWith(columns: readonly GenericColumn[], rows: number): GenericTable {
  return {
    columns,
    deleted: Array.from({ length: rows }, () => false),
    declaredRowCount: rows,
    computedRowCount: rows,
    hasDeletionConcept: true,
  };
}

function expectOutcome(result: CheckResult, outcome: 'passed' | 'failed'): void {
  expect(result.outcome).toBe(outcome);
  expect(typeof result.detail).toBe('string');
  expect(result.detail.length).toBeGreaterThan(0);
}

describe('checks', () => {
  // Feature: verification-report, Property 11: Checks reflect their stated condition, including constructed mismatches
  describe('ROWS_RETURNED_EQUALS_COMPUTED', () => {
    it('passes exactly when returned equals computed, and names both numbers on failure', () => {
      fc.assert(
        fc.property(
          arbGenericTable(),
          fc.nat({ max: 30 }),
          fc.boolean(),
          (table, returned, useSame) => {
            const computed = table.computedRowCount ?? 0;
            const withCount: GenericTable = { ...table, computedRowCount: computed };
            const r = useSame ? computed : returned;
            const result = checkRowsReturnedEqualsComputed(withCount, r);
            if (r === computed) {
              expectOutcome(result, 'passed');
            } else {
              expectOutcome(result, 'failed');
              expect(result.detail).toContain(String(computed));
              expect(result.detail).toContain(String(r));
            }
          },
        ),
        RUNS,
      );
    });

    it('fails when no computed count is available', () => {
      fc.assert(
        fc.property(arbGenericTable(), fc.nat({ max: 30 }), (table, returned) => {
          const result = checkRowsReturnedEqualsComputed(
            { ...table, computedRowCount: null },
            returned,
          );
          expectOutcome(result, 'failed');
          expect(result.detail).toContain(String(returned));
        }),
        RUNS,
      );
    });
  });

  // Feature: verification-report, Property 11: Checks reflect their stated condition, including constructed mismatches
  describe('ROWS_DECLARED_EQUALS_COMPUTED', () => {
    it('passes exactly when both counts exist and are equal, and names both on failure', () => {
      const count = fc.oneof(fc.constant(null), fc.integer({ min: 0, max: 12 }));
      fc.assert(
        fc.property(arbGenericTable(), count, count, (table, declared, computed) => {
          const result = checkRowsDeclaredEqualsComputed({
            ...table,
            declaredRowCount: declared,
            computedRowCount: computed,
          });
          if (declared !== null && declared === computed) {
            expectOutcome(result, 'passed');
          } else {
            expectOutcome(result, 'failed');
            if (declared !== null) expect(result.detail).toContain(String(declared));
            if (computed !== null) expect(result.detail).toContain(String(computed));
          }
        }),
        RUNS,
      );
    });
  });

  // Feature: verification-report, Property 11: Checks reflect their stated condition, including constructed mismatches
  describe('EVERY_ROW_HAS_ONE_VALUE_PER_COLUMN', () => {
    it('passes on a table whose columns all match the row count', () => {
      fc.assert(
        fc.property(arbGenericTable(), (table) => {
          expectOutcome(checkEveryRowHasOneValuePerColumn(table), 'passed');
        }),
        RUNS,
      );
    });

    it('fails on a ragged column and names the column length and the row count', () => {
      fc.assert(
        fc.property(
          arbGenericTable().filter((t) => t.columns.length > 0),
          fc.nat(),
          fc.boolean(),
          (table, pick, grow) => {
            const index = pick % table.columns.length;
            const rows = table.deleted.length;
            const target = table.columns[index] as GenericColumn;
            const values: DbfValue[] =
              grow || target.values.length === 0
                ? [...target.values, null]
                : target.values.slice(0, -1);
            const columns = table.columns.map((c, i) => (i === index ? { ...c, values } : c));
            const result = checkEveryRowHasOneValuePerColumn({ ...table, columns });
            expectOutcome(result, 'failed');
            expect(result.detail).toContain(String(values.length));
            expect(result.detail).toContain(String(rows));
          },
        ),
        RUNS,
      );
    });
  });

  // Feature: verification-report, Property 11: Checks reflect their stated condition, including constructed mismatches
  describe('VALUES_MATCH_NORMALIZED_TYPE', () => {
    it('passes on columns whose values suit their normalized type', () => {
      fc.assert(
        fc.property(arbGenericTable(), (table) => {
          expectOutcome(checkValuesMatchNormalizedType(table), 'passed');
        }),
        RUNS,
      );
    });

    it('fails when one value has a type not permitted for its column, and names that type', () => {
      const wrongFor = (type: string): DbfValue => {
        if (type === 'unknown') return 'text';
        if (type === 'memo') return 42;
        return new Uint8Array([1]);
      };
      const wrongName = (type: string): string =>
        type === 'unknown' ? 'string' : type === 'memo' ? 'number' : 'Uint8Array';
      fc.assert(
        fc.property(
          arbGenericColumn().filter((c) => c.values.length > 0),
          fc.nat(),
          (column, pick) => {
            const row = pick % column.values.length;
            const values = column.values.map((v, i) =>
              i === row ? wrongFor(column.normalizedType) : v,
            );
            // Earlier rows may be null or valid; the mutated row is the first bad one only if
            // nothing before it is wrong, which holds because the column was valid.
            const result = checkValuesMatchNormalizedType(
              tableWith([{ ...column, values }], values.length),
            );
            expectOutcome(result, 'failed');
            expect(result.detail).toContain(wrongName(column.normalizedType));
            expect(result.detail).toContain(String(row + 1));
          },
        ),
        RUNS,
      );
    });

    it('fails on a non-null value in a normalized type the check does not recognize', () => {
      fc.assert(
        fc.property(
          fc.constantFrom('__proto__', 'constructor', 'toString', 'blob', ''),
          arbGenericValue().filter((v) => v !== null),
          (normalizedType, value) => {
            const column: GenericColumn = {
              name: 'c',
              sourceType: '?',
              normalizedType,
              length: 1,
              decimals: 0,
              values: [value],
            };
            expectOutcome(checkValuesMatchNormalizedType(tableWith([column], 1)), 'failed');
          },
        ),
        RUNS,
      );
    });

    it('passes on any column of only nulls, whatever its normalized type', () => {
      fc.assert(
        fc.property(fc.string(), fc.nat({ max: 8 }), (normalizedType, n) => {
          const column: GenericColumn = {
            name: 'c',
            sourceType: '?',
            normalizedType,
            length: 1,
            decimals: 0,
            values: Array.from({ length: n }, () => null),
          };
          expectOutcome(checkValuesMatchNormalizedType(tableWith([column], n)), 'passed');
        }),
        RUNS,
      );
    });
  });

  // Feature: verification-report, Property 11: Checks reflect their stated condition, including constructed mismatches
  describe('DIAGNOSTIC_OFFSETS_WITHIN_BUFFER', () => {
    const arbConsistent = fc.record({
      dbf: fc.nat({ max: 5000 }),
      memo: fc.nat({ max: 5000 }),
      picks: fc.array(
        fc.record({
          code: fc.constantFrom(...REGISTERED),
          t: fc.double({ min: 0, max: 1, noNaN: true }),
        }),
        { maxLength: 8 },
      ),
    });
    const lengthOf = (code: keyof typeof CODES, dbf: number, memo: number): number =>
      CODES[code].buffer === 'dbf' ? dbf : memo;

    it('passes when every offset lies within 0..length of its own buffer, end included', () => {
      fc.assert(
        fc.property(arbConsistent, ({ dbf, memo, picks }) => {
          const diagnostics = picks.map((p) =>
            diag(p.code, Math.floor(p.t * lengthOf(p.code, dbf, memo))),
          );
          diagnostics.push(diag(REGISTERED[0] as string, dbf));
          expectOutcome(checkDiagnosticOffsetsWithinBuffer(diagnostics, { dbf, memo }), 'passed');
        }),
        RUNS,
      );
    });

    it('fails on one offset past the end or below zero, and names the offset and the length', () => {
      fc.assert(
        fc.property(
          arbConsistent,
          fc.constantFrom(...REGISTERED),
          fc.nat({ max: 1000 }),
          fc.boolean(),
          (base, code, k, below) => {
            const { dbf, memo } = base;
            const length = lengthOf(code, dbf, memo);
            const offset = below ? -(1 + k) : length + 1 + k;
            const good = base.picks.map((p) =>
              diag(p.code, Math.floor(p.t * lengthOf(p.code, dbf, memo))),
            );
            const result = checkDiagnosticOffsetsWithinBuffer([...good, diag(code, offset)], {
              dbf,
              memo,
            });
            expectOutcome(result, 'failed');
            expect(result.detail).toContain(String(offset));
            expect(result.detail).toContain(String(length));
          },
        ),
        RUNS,
      );
    });

    it('fails on a diagnostic that names the memo buffer when no memo input exists', () => {
      fc.assert(
        fc.property(fc.constantFrom(...MEMO_CODES), fc.nat({ max: 100 }), (code, dbf) => {
          expectOutcome(
            checkDiagnosticOffsetsWithinBuffer([diag(code, 0)], { dbf, memo: null }),
            'failed',
          );
        }),
        RUNS,
      );
    });

    it('fails on a non-integer or non-finite offset for any registered code', () => {
      fc.assert(
        fc.property(
          fc.constantFrom(...REGISTERED),
          fc.constantFrom(NaN, Infinity, -Infinity, 1.5, 0.25),
          (code, offset) => {
            expectOutcome(
              checkDiagnosticOffsetsWithinBuffer([diag(code, offset)], { dbf: 10, memo: 10 }),
              'failed',
            );
          },
        ),
        RUNS,
      );
    });

    it('agrees with an independent oracle on hostile diagnostics', () => {
      fc.assert(
        fc.property(
          fc.array(arbHostileDiagnostic, { maxLength: 8 }),
          fc.nat({ max: 5000 }),
          fc.option(fc.nat({ max: 5000 }), { nil: null }),
          (diagnostics, dbf, memo) => {
            const expected = diagnostics.every((d) => {
              if (!isDiagnosticCode(d.code)) return false;
              const length = CODES[d.code].buffer === 'dbf' ? dbf : memo;
              return (
                length !== null && Number.isInteger(d.offset) && d.offset >= 0 && d.offset <= length
              );
            });
            const result = checkDiagnosticOffsetsWithinBuffer(diagnostics, { dbf, memo });
            expectOutcome(result, expected ? 'passed' : 'failed');
          },
        ),
        RUNS,
      );
    });
  });

  // Feature: verification-report, Property 11: Checks reflect their stated condition, including constructed mismatches
  describe('DIAGNOSTIC_CODES_REGISTERED', () => {
    it('passes when every code is registered', () => {
      fc.assert(
        fc.property(fc.array(fc.constantFrom(...REGISTERED), { maxLength: 10 }), (codes) => {
          expectOutcome(checkDiagnosticCodesRegistered(codes.map((c) => diag(c, 0))), 'passed');
        }),
        RUNS,
      );
    });

    it('fails when any code is unregistered, and names the quoted code', () => {
      fc.assert(
        fc.property(
          fc.array(fc.constantFrom(...REGISTERED), { maxLength: 6 }),
          fc.oneof(
            fc.constantFrom('', 'X', 'DBF_NOT_A_CODE', 'MDB_UNREGISTERED', '__proto__', 'toString'),
            fc.string().filter((s) => !isDiagnosticCode(s)),
          ),
          fc.nat(),
          (codes, bad, at) => {
            const all: string[] = [...codes];
            all.splice(at % (all.length + 1), 0, bad);
            const result = checkDiagnosticCodesRegistered(all.map((c) => diag(c, 0)));
            expectOutcome(result, 'failed');
            expect(result.detail).toContain(JSON.stringify(bad));
          },
        ),
        RUNS,
      );
    });
  });

  // Feature: verification-report, Property 11: Checks reflect their stated condition, including constructed mismatches
  describe('DELETED_ROWS_RETAINED', () => {
    it('passes exactly when deleted plus live equals returned, and names all three on failure', () => {
      fc.assert(
        fc.property(
          fc.nat({ max: 50 }),
          fc.nat({ max: 50 }),
          fc.nat({ max: 100 }),
          fc.boolean(),
          (deleted, live, other, consistent) => {
            const returned = consistent ? deleted + live : other;
            const result = checkDeletedRowsRetained({ deleted, live, returned });
            if (deleted + live === returned) {
              expectOutcome(result, 'passed');
            } else {
              expectOutcome(result, 'failed');
              expect(result.detail).toContain(String(deleted));
              expect(result.detail).toContain(String(live));
              expect(result.detail).toContain(String(returned));
            }
          },
        ),
        RUNS,
      );
    });
  });

  // Feature: verification-report, Property 11: Checks reflect their stated condition, including constructed mismatches
  describe('returns a result on hostile input', () => {
    const arbHostileColumn: fc.Arbitrary<GenericColumn> = fc.record({
      name: fc.string(),
      sourceType: fc.string(),
      normalizedType: fc.oneof(
        fc.constantFrom(...NORMALIZED_TYPES),
        fc.constantFrom('__proto__', 'constructor', 'hasOwnProperty'),
        fc.string(),
      ),
      length: fc.integer(),
      decimals: fc.integer(),
      values: fc.array(arbGenericValue(), { maxLength: 8 }),
    });
    const arbHostileCount = fc.oneof(
      fc.constant(null),
      fc.integer(),
      fc.constantFrom(NaN, Infinity, -Infinity, -0, 0.5),
    );
    const arbHostileTable: fc.Arbitrary<GenericTable> = fc.record({
      columns: fc.array(arbHostileColumn, { maxLength: 6 }),
      deleted: fc.array(fc.boolean(), { maxLength: 10 }),
      declaredRowCount: arbHostileCount,
      computedRowCount: arbHostileCount,
      hasDeletionConcept: fc.boolean(),
    });

    it('returns passed or failed with a text detail for every check', () => {
      const arbNumber = fc.oneof(fc.integer(), fc.constantFrom(NaN, Infinity, -Infinity, -0));
      fc.assert(
        fc.property(
          arbHostileTable,
          fc.array(arbHostileDiagnostic, { maxLength: 8 }),
          arbNumber,
          arbNumber,
          arbNumber,
          fc.oneof(fc.constant(null), fc.nat(), arbNumber),
          (table, diagnostics, a, b, c, memo) => {
            const results = [
              checkRowsReturnedEqualsComputed(table, a),
              checkRowsDeclaredEqualsComputed(table),
              checkEveryRowHasOneValuePerColumn(table),
              checkValuesMatchNormalizedType(table),
              checkDiagnosticOffsetsWithinBuffer(diagnostics, { dbf: b, memo }),
              checkDiagnosticCodesRegistered(diagnostics),
              checkDeletedRowsRetained({ deleted: a, live: b, returned: c }),
            ];
            for (const result of results) {
              expect(['passed', 'failed']).toContain(result.outcome);
              expect(typeof result.detail).toBe('string');
            }
          },
        ),
        RUNS,
      );
    });
  });
});
