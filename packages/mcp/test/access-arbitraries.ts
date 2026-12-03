// Generators for the Access schema tests (access-surfaces, task 13.1).
//
// packages/mcp/tsconfig.json has rootDir ".", so core's test arbitraries cannot be imported.
// This file mirrors the real shape of AccessFileReport and ExhumeAccessOutput locally, built
// from fast-check combinators only so that shrinking works.

import type { AccessFileReport } from '@exhumed/core';
import * as fc from 'fast-check';

import type { TablePreview } from '../src/preview.js';

type DiagnosticEntry = AccessFileReport['diagnostics'][number];
type TableEntry = AccessFileReport['tables'][number];

/** Mirrors the design's ExhumeAccessOutput (design.md, Data Models). */
export interface ExhumeAccessOutputShape {
  outcome: 'recovered_clean' | 'recovered_with_warnings' | 'unreadable';
  fileReport: AccessFileReport;
  naming: Array<{ index: number; name: string; slug: string }>;
  notes: string[];
  preview: TablePreview | null;
  writtenFiles: { count: number; bytes: number } | null;
}

const arbText: fc.Arbitrary<string> = fc.oneof(
  fc.string({ maxLength: 20 }),
  fc.stringMatching(/^[A-Za-z][A-Za-z0-9 _]{0,15}$/),
  fc.constantFrom('', '\u0000', '\u202e', 'caf\u00e9', '"quoted"', '<b>&</b>'),
);

const arbCount: fc.Arbitrary<number> = fc.oneof(
  fc.integer({ min: 0, max: 50 }),
  fc.constantFrom(0, 65535, 0xffffffff),
);

const arbSha: fc.Arbitrary<string | null> = fc.option(fc.stringMatching(/^[0-9a-f]{64}$/), {
  nil: null,
});

/** Offsets as serialized: non-finite values appear as -1 in JSON-bound reports. */
const arbOffset: fc.Arbitrary<number> = fc.oneof(
  fc.integer({ min: 0, max: 0xffffff }),
  fc.constant(-1),
  fc.constant(0),
);

const arbEntry: fc.Arbitrary<DiagnosticEntry> = fc.record({
  code: fc.oneof(fc.constantFrom('MDB_HEADER_TRUNCATED', 'MDB_TABLE_SKIPPED'), arbText),
  registered: fc.boolean(),
  severity: fc.constantFrom<'error' | 'warning'>('error', 'warning'),
  buffer: fc.constantFrom<'dbf' | 'memo' | 'unknown'>('dbf', 'memo', 'unknown'),
  offset: arbOffset,
  record: fc.option(fc.integer({ min: 1, max: 1000 }), { nil: null }),
  message: arbText,
  expected: arbText,
  found: arbText,
});

const arbTableEntry: fc.Arbitrary<TableEntry> = fc.record({
  index: fc.integer({ min: 0, max: 20 }),
  name: arbText,
  tableDefPage: fc.integer({ min: 0, max: 0xffffff }),
  rowCount: arbCount,
  diagnosticCount: arbCount,
});

const arbSkipped = fc.record({
  name: arbText,
  type: fc.constantFrom<'QUERY' | 'LINKED_TABLE' | 'LINKED_ODBC_TABLE' | 'SYSTEM_TABLE' | 'OTHER'>(
    'QUERY',
    'LINKED_TABLE',
    'LINKED_ODBC_TABLE',
    'SYSTEM_TABLE',
    'OTHER',
  ),
});

const arbEncoding = fc.record({
  // languageDriverByte does not exist in the file report; codepage may be null.
  codepage: fc.option(fc.integer({ min: 0, max: 65535 }), { nil: null }),
  textEncoding: arbText,
});

/** Every outcome, zero tables (UNREADABLE) included, with nullable fields in both states. */
export const arbAccessFileReport: fc.Arbitrary<AccessFileReport> = fc
  .record({
    outcome: fc.constantFrom<AccessFileReport['outcome']>('RECOVERED', 'UNREADABLE'),
    engine: fc.constantFrom<AccessFileReport['source']['engine']>(
      'JET3',
      'JET4',
      'ACE_2007',
      'ACE_2010',
      'ACE_2016',
      'ACE_2019',
      'UNKNOWN',
    ),
    formatByte: fc.option(fc.stringMatching(/^[0-9A-F]{2}$/), { nil: null }),
    pageSize: fc.constantFrom<2048 | 4096 | null>(2048, 4096, null),
    encrypted: fc.constantFrom<boolean | null>(true, false, null),
    byteLength: arbCount,
    sha256: arbSha,
    encoding: fc.option(arbEncoding, { nil: null }),
    tables: fc.array(arbTableEntry, { maxLength: 6 }),
    skippedObjects: fc.array(arbSkipped, { maxLength: 6 }),
    diagnostics: fc.array(arbEntry, { maxLength: 8 }),
    statement: arbText,
  })
  .map((r): AccessFileReport => ({
    schemaVersion: 2,
    statement: r.statement,
    outcome: r.outcome,
    source: {
      format: 'ACCESS',
      engine: r.engine,
      formatByte: r.formatByte,
      pageSize: r.pageSize,
      encrypted: r.encrypted,
      input: { byteLength: r.byteLength, sha256: r.sha256 },
    },
    encoding: r.encoding,
    tables: r.tables,
    skippedObjects: r.skippedObjects,
    diagnostics: r.diagnostics,
    summary: {
      tableCount: r.tables.length,
      skippedObjectCount: r.skippedObjects.length,
      errorCount: r.diagnostics.filter((d) => d.severity === 'error').length,
      warningCount: r.diagnostics.filter((d) => d.severity === 'warning').length,
    },
  }));

/** The report as the CLI writes it: each tables[i] gains a `slug: string` (Naming_Manifest). */
export const arbCliWrittenAccessFileReport: fc.Arbitrary<unknown> = arbAccessFileReport.chain(
  (report) =>
    fc
      .array(arbText, { minLength: report.tables.length, maxLength: report.tables.length })
      .map((slugs) => ({
        ...report,
        tables: report.tables.map((t, i) => ({ ...t, slug: slugs[i] ?? '' })),
      })),
);

const arbPreviewValue = fc.oneof(
  fc.constant({ kind: 'null' as const }),
  arbText.map((value) => ({ kind: 'string' as const, value })),
  fc.double({ noNaN: true, noDefaultInfinity: true }).map((value) => ({
    kind: 'number' as const,
    value,
  })),
  fc.boolean().map((value) => ({ kind: 'boolean' as const, value })),
  fc.stringMatching(/^([0-9a-f]{2}){0,8}$/).map((hex) => ({ kind: 'bytes' as const, hex })),
);

const arbPreview: fc.Arbitrary<TablePreview> = fc
  .record({
    columns: fc.array(fc.record({ name: arbText, type: arbText }), { maxLength: 4 }),
    extra: fc.nat({ max: 20 }),
    omitted: fc.boolean(),
  })
  .chain(({ columns, extra, omitted }) =>
    fc
      .array(fc.array(arbPreviewValue, { minLength: columns.length, maxLength: columns.length }), {
        maxLength: 5,
      })
      .map((rows): TablePreview => ({
        columns: columns.map((c, index) => ({ index, name: c.name, type: c.type })),
        rows,
        totalRows: rows.length + extra,
        includedRows: rows.length,
        rowsOmitted: omitted,
      })),
  );

const arbNaming = fc.array(
  fc.record({ index: fc.nat({ max: 20 }), name: arbText, slug: arbText }),
  { maxLength: 6 },
);

export const arbExhumeAccessOutput: fc.Arbitrary<ExhumeAccessOutputShape> = fc
  .record({
    outcome: fc.constantFrom<ExhumeAccessOutputShape['outcome']>(
      'recovered_clean',
      'recovered_with_warnings',
      'unreadable',
    ),
    fileReport: arbAccessFileReport,
    naming: arbNaming,
    notes: fc.array(arbText, { maxLength: 4 }),
    preview: fc.option(arbPreview, { nil: null }),
    writtenFiles: fc.option(fc.record({ count: fc.nat({ max: 100 }), bytes: fc.nat() }), {
      nil: null,
    }),
  })
  .map((o): ExhumeAccessOutputShape => o);

/** The `table` selector: a string, or a non-negative integer. */
export const arbTableSelector: fc.Arbitrary<string | number> = fc.oneof(
  arbText,
  fc.nat({ max: 1000 }),
);
