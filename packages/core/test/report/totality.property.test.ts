import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { parseDbf } from '../../src/dbf-parse.js';
import { buildReport } from '../../src/report/build.js';
import type { Report, ReportInput } from '../../src/report/types.js';
import type { ParseResult } from '../../src/result.js';
import type { DbfTable } from '../../src/dbf/types.js';
import {
  arbDamagedFile,
  arbHeaderPlusBody,
  arbHostileHeader,
  arbRandomBytes,
} from '../arbitraries.js';
import { arbHostileDiagnostic, arbInconsistentParseResult } from './arbitraries.js';

// Feature: verification-report, Property 4: Never throws, Report always produced
// Validates: Requirements 1.5, 13.5, 13.6, 16.1
//
// exhumeDbf does not exist yet (task 16), so the subjects here are buildReport called directly:
// once over parse results built to be mutually inconsistent, once over parseDbf output for
// random, header-plus-body, hostile-header and damaged input.

const RUNS = { numRuns: 200 };

/** Mirrors how an entry point would describe its inputs. */
function inputOf(bytes: Uint8Array, memo: Uint8Array | undefined): ReportInput {
  return memo === undefined
    ? { dbfByteLength: bytes.length }
    : { dbfByteLength: bytes.length, memoByteLength: memo.length };
}

const arbOptionalMemo: fc.Arbitrary<Uint8Array | undefined> = fc.option(
  fc.uint8Array({ maxLength: 2048 }),
  { nil: undefined },
);

/** A hostile input description: lengths that disagree with any real buffer. */
const arbHostileInput: fc.Arbitrary<ReportInput> = fc.record(
  {
    dbfByteLength: fc.oneof(fc.nat({ max: 5000 }), fc.constantFrom(-1, 0.5, 0xffffffff)),
    memoByteLength: fc.oneof(fc.nat({ max: 5000 }), fc.constantFrom(-1, 0, 0xffffffff)),
    dbfSha256: fc.string({ unit: fc.constantFrom(...'0123456789abcdef'), maxLength: 64 }),
    memoSha256: fc.string({ unit: fc.constantFrom(...'0123456789abcdef'), maxLength: 64 }),
  },
  { requiredKeys: ['dbfByteLength'] },
);

function expectReport(run: () => Report): void {
  let report: Report | undefined;
  expect(() => {
    report = run();
  }).not.toThrow();
  expect(report).toBeDefined();
  expect(report?.schemaVersion).toBe(1);
  expect(['RECOVERED', 'UNREADABLE']).toContain(report?.outcome);
  expect(typeof report?.statement).toBe('string');
  expect(Array.isArray(report?.checks)).toBe(true);
  expect(Array.isArray(report?.diagnostics)).toBe(true);
  expect(Array.isArray(report?.columns)).toBe(true);
  // A defect in assembly would surface as this check; none of these inputs may reach it.
  expect(report?.checks.some((c) => c.id === 'REPORT_CONSTRUCTION')).toBe(false);
}

describe('Property 4: Never throws, Report always produced', () => {
  it('buildReport returns a Report for mutually inconsistent parse results', () => {
    fc.assert(
      fc.property(arbInconsistentParseResult, arbHostileInput, (result, input) => {
        expectReport(() => buildReport(result, input));
      }),
      RUNS,
    );
  });

  it('buildReport returns a Report for hostile diagnostics in an unreadable result', () => {
    const arbUnreadable: fc.Arbitrary<ParseResult<DbfTable>> = fc
      .record({
        error: arbHostileDiagnostic,
        warnings: fc.array(arbHostileDiagnostic, { maxLength: 6 }),
      })
      .map(({ error, warnings }) => ({ ok: false, error, warnings }));
    fc.assert(
      fc.property(arbUnreadable, arbHostileInput, (result, input) => {
        expectReport(() => buildReport(result, input));
      }),
      RUNS,
    );
  });

  it('buildReport returns a Report for parseDbf output on random bytes', () => {
    fc.assert(
      fc.property(
        fc.oneof(arbRandomBytes, fc.constant(new Uint8Array(0))),
        arbOptionalMemo,
        (bytes, memo) => {
          expectReport(() => buildReport(parseDbf(bytes, memo), inputOf(bytes, memo)));
        },
      ),
      RUNS,
    );
  });

  it('buildReport returns a Report for parseDbf output on a valid header plus random body', () => {
    fc.assert(
      fc.property(arbHeaderPlusBody, arbOptionalMemo, (bytes, memo) => {
        expectReport(() => buildReport(parseDbf(bytes, memo), inputOf(bytes, memo)));
      }),
      RUNS,
    );
  });

  it('buildReport returns a Report for parseDbf output on hostile headers', () => {
    fc.assert(
      fc.property(arbHostileHeader, (hostile) => {
        const bytes = hostile.bytes;
        expectReport(() => buildReport(parseDbf(bytes), inputOf(bytes, undefined)));
      }),
      RUNS,
    );
  });

  it('buildReport returns a Report for parseDbf output on damaged files with a memo', () => {
    fc.assert(
      fc.property(arbDamagedFile, (file) => {
        expectReport(() =>
          buildReport(parseDbf(file.dbf, file.memo), inputOf(file.dbf, file.memo)),
        );
      }),
      RUNS,
    );
  });
});
