// buildReportFromGeneric (access-parser task 23.1): the format-neutral report entry point.

import { describe, expect, it } from 'vitest';
import { buildReportFromGeneric } from '../../src/report/build.js';
import type { GenericTable } from '../../src/report/generic-table.js';

const table: GenericTable = {
  columns: [
    {
      name: 'A',
      sourceType: 'Text',
      normalizedType: 'string',
      length: 10,
      decimals: 0,
      values: ['x', null],
    },
  ],
  deleted: [false, true],
  declaredRowCount: 2,
  computedRowCount: 2,
  hasDeletionConcept: true,
};

const source = {
  format: 'ACCESS',
  version: { byte: '01', family: 'JET4', note: null },
  codepage: null,
} as const;

describe('buildReportFromGeneric', () => {
  it('writes the supplied source metadata and diagnostics', () => {
    const diagnostic = {
      code: 'MDB_TABLE_HIDDEN',
      message: 'm',
      offset: 0,
      expected: 'e',
      found: 'f',
    };
    const report = buildReportFromGeneric(
      table,
      { dbfByteLength: 10 },
      {
        source,
        diagnostics: [diagnostic],
      },
    );
    expect(report.outcome).toBe('RECOVERED');
    expect(report.source.format).toBe('ACCESS');
    expect(report.source.version).toEqual(source.version);
    expect(report.source.codepage).toBeNull();
    expect(report.rows.returned).toBe(2);
    expect(report.rows.deleted).toBe(1);
    expect(report.diagnostics.map((d) => d.code)).toEqual(['MDB_TABLE_HIDDEN']);
    expect(report.diagnostics[0]?.record).toBeNull();
  });

  it('returns an UNREADABLE report with a failed REPORT_CONSTRUCTION check on a defect', () => {
    const broken = { ...table, columns: null } as unknown as GenericTable;
    const report = buildReportFromGeneric(
      broken,
      { dbfByteLength: 10 },
      { source, diagnostics: [] },
    );
    expect(report.outcome).toBe('UNREADABLE');
    expect(report.source.format).toBe('ACCESS');
    expect(report.checks.map((c) => [c.id, c.outcome])).toEqual([
      ['REPORT_CONSTRUCTION', 'failed'],
    ]);
  });
});
