// Test-only generators for the CLI package. Never shipped.
import * as fc from 'fast-check';
import type { DbfColumn, DbfTable, DbfValue } from '@exhumed/core';

/** Characters that force RFC 4180 quoting, mixed with ordinary ones. */
const arbHostileChar = fc.constantFrom(
  ',',
  '"',
  '\r',
  '\n',
  'a',
  'Z',
  '0',
  ' ',
  '-',
  '=',
  'é',
  '€',
);

/** Strings built mostly from CSV-significant characters; includes the empty string. */
export const arbHostileString: fc.Arbitrary<string> = fc
  .array(arbHostileChar, { maxLength: 12 })
  .map((chars) => chars.join(''));

/** Byte arrays: the empty array, arbitrary arrays, and one array covering every byte 0-255. */
export const arbByteArray: fc.Arbitrary<Uint8Array> = fc.oneof(
  fc.constant(new Uint8Array(0)),
  fc.uint8Array({ maxLength: 32 }),
  fc.shuffledSubarray(Array.from({ length: 256 }, (_, i) => i)).map((a) => Uint8Array.from(a)),
  fc.constant(Uint8Array.from({ length: 256 }, (_, i) => i)),
);

/** One generator over the five `DbfValue` variants. */
export const arbDbfValue: fc.Arbitrary<DbfValue> = fc.oneof(
  fc.constant(null),
  fc.oneof(
    fc.constantFrom(0, -0, 1, -1),
    fc.integer(),
    fc.double({ noNaN: true, noDefaultInfinity: true }),
  ),
  fc.boolean(),
  fc.oneof(arbHostileString, fc.string({ maxLength: 16 })),
  arbByteArray,
);

const arbColumnName: fc.Arbitrary<string> = fc.oneof(
  fc.stringMatching(/^[A-Z_][A-Z0-9_]{0,9}$/),
  arbHostileString,
);

function makeColumn(index: number, name: string): DbfColumn {
  return {
    index,
    name,
    sourceType: 'C',
    type: 'string',
    length: 10,
    decimals: 0,
    nullable: true,
  };
}

/** Arbitrary table: any column count (including zero), any row count, `deleted` flags. */
export const arbDbfTable: fc.Arbitrary<DbfTable> = fc
  .array(arbColumnName, { maxLength: 6 })
  .chain((names) =>
    fc
      .array(
        fc.record({
          deleted: fc.boolean(),
          values: fc.array(arbDbfValue, { minLength: names.length, maxLength: names.length }),
        }),
        { maxLength: 8 },
      )
      .map((rows): DbfTable => ({
        version: { byte: 0x03, family: 'DBASE_III' },
        header: {
          declared: { recordCount: rows.length, headerLength: 32, recordLength: 1 },
          computed: { recordCount: rows.length, headerLength: 32, recordLength: 1 },
          languageDriver: 0,
          codepage: 'CP437',
        },
        columns: names.map((name, i) => makeColumn(i, name)),
        rows,
      })),
  );

/** Characters valid in a file name on every common filesystem. */
const arbNameChar = fc.constantFrom(
  ...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-'.split(''),
);
const arbNameSegment = fc.array(arbNameChar, { minLength: 1, maxLength: 8 }).map((c) => c.join(''));

/**
 * File name with a base name and a final extension. The base may itself contain dots
 * (multi-dot names), so only the final extension is the stem boundary.
 */
export const arbSafeFileNameSegment: fc.Arbitrary<{
  base: string;
  ext: string;
  fileName: string;
}> = fc
  .record({
    parts: fc.array(arbNameSegment, { minLength: 1, maxLength: 3 }),
    ext: arbNameSegment,
  })
  .map(({ parts, ext }) => {
    const base = parts.join('.');
    return { base, ext, fileName: `${base}.${ext}` };
  });

// ---- Exhumation, Report, and run-outcome generators ------------------------------------------

import { buildReport } from '@exhumed/core';
import type { Exhumation, ParseResult, Report, ReportInput } from '@exhumed/core';

const arbReportInput: fc.Arbitrary<ReportInput> = fc.oneof(
  fc.record({ dbfByteLength: fc.nat({ max: 1 << 20 }) }),
  fc.record({
    dbfByteLength: fc.nat({ max: 1 << 20 }),
    memoByteLength: fc.nat({ max: 1 << 20 }),
  }),
);

const arbFailedParse: fc.Arbitrary<ParseResult<DbfTable>> = fc.record({
  ok: fc.constant(false as const),
  error: fc.record({
    code: fc.constantFrom('DBF_HEADER_TRUNCATED', 'DBF_INTERNAL_ERROR'),
    message: fc.string({ maxLength: 16 }),
    offset: fc.nat({ max: 64 }),
    expected: fc.string({ maxLength: 16 }),
    found: fc.string({ maxLength: 16 }),
  }),
  warnings: fc.constant([]),
});

/**
 * A full `Report`, built through core's public `buildReport`: either from a generated
 * recovered table or from a failed parse (outcome UNREADABLE).
 */
export const arbReport: fc.Arbitrary<Report> = fc.oneof(
  fc
    .tuple(arbDbfTable, arbReportInput)
    .map(([table, input]) => buildReport({ ok: true, value: table, warnings: [] }, input)),
  fc.tuple(arbFailedParse, arbReportInput).map(([parse, input]) => buildReport(parse, input)),
);

const stubReport: Report = buildReport(
  {
    ok: false,
    error: { code: 'DBF_HEADER_TRUNCATED', message: '', offset: 0, expected: '', found: '' },
    warnings: [],
  },
  { dbfByteLength: 0 },
);

/**
 * A lightweight `Exhumation`: `ok`, a minimal table or `null`, and a report whose only
 * meaningful field is `summary.warningCount`. `warningCount` is generated independently of `ok`.
 */
export const arbExhumationStub: fc.Arbitrary<Exhumation> = fc
  .tuple(fc.boolean(), fc.nat({ max: 5 }))
  .map(([ok, warningCount]): Exhumation => {
    const report: Report = { ...stubReport, summary: { ...stubReport.summary, warningCount } };
    if (ok) {
      const table: DbfTable = {
        version: { byte: 0x03, family: 'DBASE_III' },
        header: {
          declared: { recordCount: 0, headerLength: 32, recordLength: 1 },
          computed: { recordCount: 0, headerLength: 32, recordLength: 1 },
          languageDriver: 0,
          codepage: 'CP437',
        },
        columns: [],
        rows: [],
      };
      return { ok: true, table, report };
    }
    return { ok: false, table: null, report };
  });

export type RunOutcomeInput =
  { kind: 'usage-error' } | { kind: 'exhumation'; exhumation: Exhumation };

/** The `resolveOutcome` input union; `warningCount` of 0 and above both occur often. */
export const arbRunOutcomeInput: fc.Arbitrary<RunOutcomeInput> = fc.oneof(
  fc.constant<RunOutcomeInput>({ kind: 'usage-error' }),
  arbExhumationStub.map((exhumation): RunOutcomeInput => ({ kind: 'exhumation', exhumation })),
);

// ---- Synthetic AccessExhumation ---------------------------------------------------------------
//
// Construction choice: the cli tests may not import `packages/core/test` (the test-only .mdb
// writer lives there), and core does not export `buildAccessFileReport`. So values are built
// from public core APIs plus typed literals: each table's `Report` comes from the public
// `buildReport`, and the `AccessFileReport` is a structurally valid literal typed against
// `AccessFileReport`. Table-level and file-level counts agree with the lists they summarize.

import type {
  AccessDatabase,
  AccessExhumation,
  AccessFileReport,
  AccessTable,
  Diagnostic,
} from '@exhumed/core';

/** Names that exercise the slug rules: reserved, case-only variants, Unicode, hostile, empty. */
const slugNamePool: readonly string[] = [
  '',
  ' ',
  'Table1',
  'table1',
  'TABLE1',
  'Customers',
  'customers',
  'CON',
  'con',
  'Nul',
  'COM1',
  'lpt9',
  'a-1',
  'a',
  'Café',
  'Größe',
  '顧客',
  '😀',
  'a/b',
  '..',
  'a:b*c?',
  'x'.repeat(130),
];

/** Table names: pool entries (so duplicates and case-only variants are common) or arbitrary text. */
export const arbAccessTableName: fc.Arbitrary<string> = fc.oneof(
  { arbitrary: fc.constantFrom(...slugNamePool), weight: 3 },
  { arbitrary: fc.string({ unit: 'binary', maxLength: 12 }), weight: 1 },
  { arbitrary: fc.string({ maxLength: 12 }), weight: 1 },
);

const arbAccessDiagnostic: fc.Arbitrary<Diagnostic> = fc.record({
  code: fc.constant('MDB_VERSION_UNKNOWN'),
  message: fc.string({ maxLength: 12 }),
  offset: fc.nat({ max: 64 }),
  expected: fc.string({ maxLength: 12 }),
  found: fc.string({ maxLength: 12 }),
});

const arbAccessCell: fc.Arbitrary<string | null> = fc.oneof(
  fc.constant(null),
  fc.string({ maxLength: 8 }),
);

const arbAccessTable: fc.Arbitrary<AccessTable> = fc
  .record({
    name: arbAccessTableName,
    tableDefPage: fc.nat({ max: 1000 }),
    rows: fc.array(fc.record({ deleted: fc.boolean(), values: arbAccessCell.map((v) => [v]) }), {
      maxLength: 4,
    }),
    diagnostics: fc.array(arbAccessDiagnostic, { maxLength: 3 }),
  })
  .map(({ name, tableDefPage, rows, diagnostics }): AccessTable => ({
    name,
    tableDefPage,
    columns: [
      {
        index: 0,
        name: 'C0',
        sourceType: 10,
        type: 'string',
        length: 8,
        decimals: 0,
        nullable: true,
      },
    ],
    rows,
    header: { declared: { recordCount: rows.length }, computed: { recordCount: rows.length } },
    diagnostics,
  }));

function tableReportFor(table: AccessTable, byteLength: number): Report {
  const generic: DbfTable = {
    version: { byte: 0x03, family: 'DBASE_III' },
    header: {
      declared: { recordCount: table.rows.length, headerLength: 32, recordLength: 1 },
      computed: { recordCount: table.rows.length, headerLength: 32, recordLength: 1 },
      languageDriver: 0,
      codepage: 'CP437',
    },
    columns: [
      {
        index: 0,
        name: 'C0',
        sourceType: 'C',
        type: 'string',
        length: 8,
        decimals: 0,
        nullable: true,
      },
    ],
    rows: table.rows,
  };
  return buildReport(
    { ok: true, value: generic, warnings: [...table.diagnostics] },
    { dbfByteLength: byteLength },
  );
}

function fileEntries(diagnostics: readonly Diagnostic[]): AccessFileReport['diagnostics'] {
  return diagnostics.map((d) => ({
    code: d.code,
    registered: true,
    severity: 'warning' as const,
    buffer: 'dbf' as const,
    offset: d.offset,
    record: null,
    message: d.message,
    expected: d.expected,
    found: d.found,
  }));
}

const statementText: string = stubReport.statement;

function recovered(
  tables: AccessTable[],
  fileDiagnostics: Diagnostic[],
  byteLength: number,
): AccessExhumation {
  const database: AccessDatabase = {
    version: { formatByte: 1, subVersionByte: 0, engine: 'JET4' },
    pageSize: 4096,
    encoding: { codepage: null, textEncoding: 'UCS2' },
    encrypted: false,
    tables,
    skippedObjects: [],
  };
  const entries = fileEntries(fileDiagnostics);
  const fileReport: AccessFileReport = {
    schemaVersion: 2,
    statement: statementText,
    outcome: 'RECOVERED',
    source: {
      format: 'ACCESS',
      engine: 'JET4',
      formatByte: '01',
      pageSize: 4096,
      encrypted: false,
      input: { byteLength, sha256: null },
    },
    encoding: { codepage: null, textEncoding: 'UCS2' },
    tables: tables.map((t, index) => ({
      index,
      name: t.name,
      tableDefPage: t.tableDefPage,
      rowCount: t.rows.length,
      diagnosticCount: t.diagnostics.length,
    })),
    skippedObjects: [],
    diagnostics: entries,
    summary: {
      tableCount: tables.length,
      skippedObjectCount: 0,
      errorCount: 0,
      warningCount: entries.length,
    },
  };
  return {
    ok: true,
    database,
    fileReport,
    tableReports: tables.map((t) => tableReportFor(t, byteLength)),
  };
}

const unreadableExhumation = (byteLength: number): AccessExhumation => ({
  ok: false,
  database: null,
  fileReport: {
    schemaVersion: 2,
    statement: statementText,
    outcome: 'UNREADABLE',
    source: {
      format: 'ACCESS',
      engine: 'UNKNOWN',
      formatByte: null,
      pageSize: null,
      encrypted: null,
      input: { byteLength, sha256: null },
    },
    encoding: null,
    tables: [],
    skippedObjects: [],
    diagnostics: [
      {
        code: 'MDB_HEADER_TRUNCATED',
        registered: true,
        severity: 'error',
        buffer: 'dbf',
        offset: 0,
        record: null,
        message: 'The header is shorter than required.',
        expected: 'at least 19 bytes',
        found: `${byteLength} bytes`,
      },
    ],
    summary: { tableCount: 0, skippedObjectCount: 0, errorCount: 1, warningCount: 0 },
  },
  tableReports: [],
});

/**
 * Synthetic `AccessExhumation`: `ok: true` with 0 to 5 tables (slug-stressing names, per-table
 * warnings or none) and file-level warnings or none, or `ok: false` with `database: null` and
 * `tableReports: []`.
 */
export const arbAccessExhumation: fc.Arbitrary<AccessExhumation> = fc.oneof(
  { arbitrary: fc.nat({ max: 1 << 20 }).map(unreadableExhumation), weight: 1 },
  {
    arbitrary: fc
      .tuple(
        fc.array(arbAccessTable, { maxLength: 5 }),
        fc.array(arbAccessDiagnostic, { maxLength: 3 }),
        fc.nat({ max: 1 << 20 }),
      )
      .map(([tables, fileDiagnostics, byteLength]) =>
        recovered(tables, fileDiagnostics, byteLength),
      ),
    weight: 4,
  },
);
