import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { parseDbf } from '../../src/dbf-parse.js';
import type { DbfTable } from '../../src/dbf/types.js';
import { buildReport } from '../../src/report/build.js';
import { STATEMENT } from '../../src/report/statement.js';
import type { Report, ReportInput } from '../../src/report/types.js';
import type { Diagnostic, ParseResult } from '../../src/result.js';
import {
  arbDamagedFile,
  arbHeaderPlusBody,
  arbHostileHeader,
  arbRandomBytes,
  arbValidFile,
} from '../arbitraries.js';
import { arbHostileDiagnostic } from './arbitraries.js';

// Validates: Requirements 1.1, 1.2, 1.3, 12.3

const RUNS = { numRuns: 100 };

const CHECK_IDS = [
  'ROWS_RETURNED_EQUALS_COMPUTED',
  'ROWS_DECLARED_EQUALS_COMPUTED',
  'EVERY_ROW_HAS_ONE_VALUE_PER_COLUMN',
  'VALUES_MATCH_NORMALIZED_TYPE',
  'DIAGNOSTIC_OFFSETS_WITHIN_BUFFER',
  'DIAGNOSTIC_CODES_REGISTERED',
  'DELETED_ROWS_RETAINED',
];

interface Case {
  result: ParseResult<DbfTable>;
  input: ReportInput;
}

function parsed(dbf: Uint8Array, memo?: Uint8Array): Case {
  const input: ReportInput = { dbfByteLength: dbf.length };
  if (memo !== undefined) input.memoByteLength = memo.length;
  return { result: parseDbf(dbf, memo), input };
}

const arbParsed: fc.Arbitrary<Case> = fc.oneof(
  arbValidFile.map((f) => parsed(f.dbf, f.memo)),
  arbDamagedFile.map((f) => parsed(f.dbf, f.memo)),
  arbRandomBytes.map((b) => parsed(b)),
  arbHeaderPlusBody.map((b) => parsed(b)),
  arbHostileHeader.map((h) => parsed(h.bytes)),
);

/** An ok:false result built directly, with an arbitrary error and warnings. */
const arbUnreadable: fc.Arbitrary<Case> = fc
  .record({
    error: arbHostileDiagnostic,
    warnings: fc.array(arbHostileDiagnostic, { maxLength: 6 }),
    dbfByteLength: fc.integer({ min: 0, max: 4096 }),
    memoByteLength: fc.option(fc.integer({ min: 0, max: 4096 }), { nil: undefined }),
  })
  .map(({ error, warnings, dbfByteLength, memoByteLength }): Case => {
    const input: ReportInput = { dbfByteLength };
    if (memoByteLength !== undefined) input.memoByteLength = memoByteLength;
    return { result: { ok: false, error, warnings }, input };
  });

function expectUnreadable(
  report: Report,
  error: Diagnostic,
  warnings: readonly Diagnostic[],
): void {
  expect(report.outcome).toBe('UNREADABLE');
  expect(report.columns).toEqual([]);
  expect(report.lossyColumnCount).toBe(0);
  expect(report.source.version).toBeNull();
  expect(report.source.codepage).toBeNull();
  expect(report.rows).toEqual({
    declared: null,
    computed: null,
    returned: 0,
    deleted: null,
    live: null,
    declaredMatchesComputed: null,
    deletionFlagsChecksum: null,
  });

  const expected = [error, ...warnings];
  expect(report.diagnostics.map((d) => d.code)).toEqual(expected.map((d) => d.code));
  // Finite offsets are carried through unchanged. A non-finite offset (NaN, ±Infinity) cannot be
  // represented in JSON, so the report writes -1 for it (R2.2).
  expect(report.diagnostics.map((d) => d.offset)).toEqual(
    expected.map((d) => (Number.isFinite(d.offset) ? d.offset : -1)),
  );
  expect(report.diagnostics.every((d) => d.record === null)).toBe(true);

  // Checks that need a table are not run; the two diagnostic checks still run.
  expect(report.checks.map((c) => c.id)).toEqual(CHECK_IDS);
  for (const check of report.checks) {
    if (
      check.id === 'DIAGNOSTIC_OFFSETS_WITHIN_BUFFER' ||
      check.id === 'DIAGNOSTIC_CODES_REGISTERED'
    ) {
      expect(check.outcome).not.toBe('not_run');
    } else {
      expect(check.outcome).toBe('not_run');
    }
  }
}

describe('buildReport outcome', () => {
  // Feature: verification-report, Property 1: Outcome reflects parse result
  it('is RECOVERED exactly when the parse result is ok, and UNREADABLE defaults hold otherwise', () => {
    fc.assert(
      fc.property(arbParsed, ({ result, input }) => {
        const report = buildReport(result, input);
        expect(['RECOVERED', 'UNREADABLE']).toContain(report.outcome);
        expect(report.statement).toBe(STATEMENT);
        if (result.ok) {
          expect(report.outcome).toBe('RECOVERED');
          expect(report.checks.map((c) => c.id)).toEqual(CHECK_IDS);
          expect(report.diagnostics.map((d) => d.code)).toEqual(result.warnings.map((d) => d.code));
        } else {
          expectUnreadable(report, result.error, result.warnings);
        }
      }),
      RUNS,
    );
  });

  // Feature: verification-report, Property 1: Outcome reflects parse result
  it('reports every ok:false result as UNREADABLE with the error first, then the warnings in order', () => {
    fc.assert(
      fc.property(arbUnreadable, ({ result, input }) => {
        if (result.ok) return false;
        const report = buildReport(result, input);
        expectUnreadable(report, result.error, result.warnings);
        expect(report.diagnostics).toHaveLength(1 + result.warnings.length);
        expect(report.source.inputs.dbf.byteLength).toBe(input.dbfByteLength);
        return true;
      }),
      RUNS,
    );
  });
});
