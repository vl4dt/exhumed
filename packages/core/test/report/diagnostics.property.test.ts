import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { CODES, isDiagnosticCode, severityOf } from '../../src/codes.js';
import { parseDbf } from '../../src/dbf-parse.js';
import type { DbfTable } from '../../src/dbf/types.js';
import { buildReport } from '../../src/report/build.js';
import { explanationFor, UNREGISTERED_EXPLANATION } from '../../src/report/explanations.js';
import type { ReportInput } from '../../src/report/types.js';
import type { Diagnostic, ParseResult } from '../../src/result.js';
import {
  arbDamagedFile,
  arbHeaderPlusBody,
  arbHostileHeader,
  arbRandomBytes,
  arbValidFile,
} from '../arbitraries.js';
import { arbHostileDiagnostic, arbInconsistentParseResult } from './arbitraries.js';

// Validates: Requirements 10.1-10.9, 11.6, 11.7, 17.4, 17.5, 17.6

const RUNS = { numRuns: 100 };

interface Case {
  result: ParseResult<DbfTable>;
  input: ReportInput;
}

function parsed(dbf: Uint8Array, memo?: Uint8Array): Case {
  const input: ReportInput = { dbfByteLength: dbf.length };
  if (memo !== undefined) input.memoByteLength = memo.length;
  return { result: parseDbf(dbf, memo), input };
}

const DBF_CODES: readonly string[] = Object.keys(CODES).filter(
  (code) => isDiagnosticCode(code) && CODES[code].buffer === 'dbf',
);

/**
 * A valid file's parse result with extra dbf-buffer warnings whose offsets straddle the record
 * region, so the R10.6 formula is exercised on both sides of its boundaries.
 */
const arbParsedWithRecordWarnings: fc.Arbitrary<Case> = arbValidFile.chain((file) => {
  const base = parsed(file.dbf, file.memo);
  if (!base.result.ok) return fc.constant(base);
  const { headerLength, recordLength } = base.result.value.header.computed;
  const end = headerLength + base.result.value.rows.length * recordLength;
  const arbExtra: fc.Arbitrary<Diagnostic> = fc.record({
    code: fc.constantFrom(...DBF_CODES),
    message: fc.constant('m'),
    offset: fc.integer({ min: Math.max(0, headerLength - 2), max: end + 2 }),
    expected: fc.constant('e'),
    found: fc.constant('f'),
  });
  const ok = base.result;
  return fc.array(arbExtra, { minLength: 1, maxLength: 8 }).map((extra): Case => ({
    result: { ok: true, value: ok.value, warnings: [...ok.warnings, ...extra] },
    input: base.input,
  }));
});

/** An ok:false result built directly, with a hostile error and warnings. */
const arbUnreadable: fc.Arbitrary<Case> = fc
  .record({
    error: arbHostileDiagnostic,
    warnings: fc.array(arbHostileDiagnostic, { maxLength: 6 }),
    dbfByteLength: fc.integer({ min: 0, max: 4096 }),
  })
  .map(({ error, warnings, dbfByteLength }): Case => ({
    result: { ok: false, error, warnings },
    input: { dbfByteLength },
  }));

/** Many diagnostics, with repeated codes, to catch any cap or deduplication. */
const arbManyDiagnostics: fc.Arbitrary<Case> = fc
  .record({
    error: arbHostileDiagnostic,
    warnings: fc.array(arbHostileDiagnostic, { minLength: 30, maxLength: 120 }),
    repeat: fc.integer({ min: 1, max: 3 }),
  })
  .map(({ error, warnings, repeat }): Case => {
    const all = Array.from({ length: repeat }, () => warnings).flat();
    return {
      result: { ok: false, error, warnings: all },
      input: { dbfByteLength: 0 },
    };
  });

const arbCase: fc.Arbitrary<Case> = fc.oneof(
  arbDamagedFile.map((f) => parsed(f.dbf, f.memo)),
  arbHostileHeader.map((h) => parsed(h.bytes)),
  arbRandomBytes.map((b) => parsed(b)),
  arbHeaderPlusBody.map((b) => parsed(b)),
  arbParsedWithRecordWarnings,
  arbInconsistentParseResult.map((result): Case => ({ result, input: { dbfByteLength: 0 } })),
  arbUnreadable,
  arbManyDiagnostics,
);

/** The diagnostics a parse result carries: the error first, then the warnings. */
function expectedDiagnostics(result: ParseResult<DbfTable>): Diagnostic[] {
  return result.ok ? [...result.warnings] : [result.error, ...result.warnings];
}

/** R10.6, written out independently of build.ts. */
function expectedRecord(d: Diagnostic, result: ParseResult<DbfTable>): number | null {
  if (!result.ok) return null;
  if (!isDiagnosticCode(d.code) || CODES[d.code].buffer !== 'dbf') return null;
  const { headerLength, recordLength } = result.value.header.computed;
  const end = headerLength + result.value.rows.length * recordLength;
  if (!Number.isFinite(d.offset)) return null;
  if (d.offset >= headerLength && d.offset < end) {
    return Math.floor((d.offset - headerLength) / recordLength) + 1;
  }
  return null;
}

describe('buildReport diagnostics and diagnosticSummary', () => {
  // Feature: verification-report, Property 12: Diagnostics and diagnosticSummary are a faithful, grouped view
  it('lists one faithful entry per diagnostic, in order, with no dedupe and no cap', () => {
    fc.assert(
      fc.property(arbCase, ({ result, input }) => {
        const report = buildReport(result, input);
        const expected = expectedDiagnostics(result);

        expect(report.diagnostics).toHaveLength(expected.length);
        expected.forEach((d, i) => {
          const entry = report.diagnostics[i];
          if (entry === undefined) return expect.unreachable();
          const registered = isDiagnosticCode(d.code);
          expect(entry.code).toBe(d.code);
          expect(entry.registered).toBe(registered);
          expect(entry.severity).toBe(registered ? severityOf(d.code) : 'error');
          expect(entry.buffer).toBe(isDiagnosticCode(d.code) ? CODES[d.code].buffer : 'unknown');
          expect(entry.message).toBe(d.message);
          expect(entry.expected).toBe(d.expected);
          expect(entry.found).toBe(d.found);
          // R10.5: the offset is copied unchanged. JSON cannot represent NaN or +/-Infinity
          // (R2.2), so build.ts deliberately writes a non-finite offset as -1.
          expect(entry.offset).toBe(Number.isFinite(d.offset) ? d.offset : -1);
          expect(entry.record).toBe(expectedRecord(d, result));
        });
      }),
      RUNS,
    );
  });

  // Feature: verification-report, Property 12: Diagnostics and diagnosticSummary are a faithful, grouped view
  it('groups diagnostics by code, sorted ascending, with explanations and counts that sum', () => {
    fc.assert(
      fc.property(arbCase, ({ result, input }) => {
        const report = buildReport(result, input);
        const expected = expectedDiagnostics(result);

        const distinct = [...new Set(expected.map((d) => d.code))].sort((a, b) =>
          a < b ? -1 : a > b ? 1 : 0,
        );
        expect(report.diagnosticSummary.map((s) => s.code)).toEqual(distinct);

        let total = 0;
        for (const entry of report.diagnosticSummary) {
          const registered = isDiagnosticCode(entry.code);
          const explanation = registered ? explanationFor(entry.code) : UNREGISTERED_EXPLANATION;
          expect(entry.count).toBe(expected.filter((d) => d.code === entry.code).length);
          expect(entry.severity).toBe(registered ? severityOf(entry.code) : 'error');
          expect(entry.meaning).toBe(explanation.meaning);
          expect(entry.effect).toBe(explanation.effect);
          expect(entry.action).toBe(explanation.action);
          total += entry.count;
        }
        expect(total).toBe(report.diagnostics.length);
        expect(total).toBe(expected.length);
      }),
      RUNS,
    );
  });
});
