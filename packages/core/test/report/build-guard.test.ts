import { describe, expect, it } from 'vitest';
import type { DbfTable } from '../../src/dbf/types.js';
import type { Diagnostic, ParseResult } from '../../src/result.js';
import { buildReport } from '../../src/report/build.js';

// Validates: Requirements 1.6

const WARNING: Diagnostic = {
  code: 'DBF_NO_FIELDS',
  message: 'No field descriptors were found.',
  offset: 32,
  expected: 'at least one field descriptor',
  found: 'no field descriptors',
};

const ERROR: Diagnostic = {
  code: 'DBF_HEADER_TRUNCATED',
  message: 'The header is shorter than required.',
  offset: 0,
  expected: '32 bytes',
  found: '4 bytes',
};

/** Reading any property of this object fails with a TypeError raised by the runtime. */
function hostile<T>(): T {
  const target: object = {};
  return new Proxy(target, {
    get(_target, key) {
      return Reflect.get(null as unknown as object, key);
    },
  }) as T;
}

const INPUT = { dbfByteLength: 10 };

describe('buildReport defect guard', () => {
  it('reports an ok:true result with an unreadable table as UNREADABLE with its warnings', () => {
    const result: ParseResult<DbfTable> = {
      ok: true,
      value: hostile<DbfTable>(),
      warnings: [WARNING],
    };
    const report = buildReport(result, INPUT);
    expect(report.outcome).toBe('UNREADABLE');
    expect(report.columns).toEqual([]);
    expect(report.checks.map((c) => [c.id, c.outcome])).toEqual([
      ['REPORT_CONSTRUCTION', 'failed'],
    ]);
    expect(report.checks[0]?.detail.length).toBeGreaterThan(0);
    expect(report.diagnostics.map((d) => d.code)).toEqual(['DBF_NO_FIELDS']);
    expect(report.summary).toEqual({
      checksPassed: 0,
      checksFailed: 1,
      checksNotRun: 0,
      errorCount: 0,
      warningCount: 1,
    });
    expect(report.source.inputs.dbf.byteLength).toBe(10);
  });

  it('reports the error before the warnings of an ok:false result that fails to build', () => {
    const result: ParseResult<DbfTable> = { ok: false, error: ERROR, warnings: [WARNING] };
    const report = buildReport(result, hostile<{ dbfByteLength: number }>());
    expect(report.outcome).toBe('UNREADABLE');
    expect(report.checks.map((c) => [c.id, c.outcome])).toEqual([
      ['REPORT_CONSTRUCTION', 'failed'],
    ]);
    expect(report.diagnostics.map((d) => d.code)).toEqual([
      'DBF_HEADER_TRUNCATED',
      'DBF_NO_FIELDS',
    ]);
    expect(report.summary.checksFailed).toBe(1);
    expect(report.summary.errorCount).toBe(1);
    expect(report.summary.warningCount).toBe(1);
    expect(report.source.inputs.dbf.byteLength).toBe(0);
  });

  it('returns an empty diagnostics list when the parse result cannot be read at all', () => {
    const report = buildReport(
      hostile<ParseResult<DbfTable>>(),
      hostile<{ dbfByteLength: number }>(),
    );
    expect(report.outcome).toBe('UNREADABLE');
    expect(report.diagnostics).toEqual([]);
    expect(report.diagnosticSummary).toEqual([]);
    expect(report.checks.map((c) => [c.id, c.outcome])).toEqual([
      ['REPORT_CONSTRUCTION', 'failed'],
    ]);
    expect(report.summary.checksFailed).toBe(1);
  });
});
