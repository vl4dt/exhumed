// Generators for the ReportView and DiagnosticList tests (web-app, task 28.1).
//
// Web tests cannot import core test files: they sit outside this package's tsconfig rootDir, and
// cross-package test imports break the package boundaries. The hostile-text and
// hostile-diagnostic generators are therefore mirrored from
// packages/core/test/report/arbitraries.ts (arbHostileText, arbHostileDiagnostic, the code and
// offset generators), as packages/mcp/test/access-arbitraries.ts mirrors core's Access shapes.
// Values are typed with the real core types. Built from fast-check combinators only, so
// shrinking works.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { exhumeAccess, exhumeDbf } from '@exhumed/core';
import type { AccessFileReport, Report } from '@exhumed/core';

type DiagnosticEntry = Report['diagnostics'][number];
type SummaryEntry = Report['diagnosticSummary'][number];
type ColumnEntry = Report['columns'][number];
type CheckEntry = Report['checks'][number];
type TableEntry = AccessFileReport['tables'][number];

/** Diagnostic_Page_Size from the requirements Glossary. */
export const DIAGNOSTIC_PAGE_SIZE = 100;

// ---- Strings ---------------------------------------------------------------------------------

const chr = (code: number): string => String.fromCharCode(code);

const arbC0: fc.Arbitrary<string> = fc.integer({ min: 0x00, max: 0x1f }).map(chr);
const arbC1: fc.Arbitrary<string> = fc.integer({ min: 0x80, max: 0x9f }).map(chr);
const arbLoneSurrogate: fc.Arbitrary<string> = fc.oneof(
  fc.integer({ min: 0xd800, max: 0xdbff }).map(chr),
  fc.integer({ min: 0xdc00, max: 0xdfff }).map(chr),
);
const arbValidPair: fc.Arbitrary<string> = fc
  .tuple(fc.integer({ min: 0xd800, max: 0xdbff }), fc.integer({ min: 0xdc00, max: 0xdfff }))
  .map(([hi, lo]) => chr(hi) + chr(lo));
const arbPlainChar: fc.Arbitrary<string> = fc.integer({ min: 0x20, max: 0x7e }).map(chr);

/** Markup, entities, quotes and bidirectional marks that must render as inert text. */
const MARKUP_FRAGMENTS: readonly string[] = [
  '<script>alert(1)</script>',
  '<img src=x onerror=alert(1)>',
  '<b>bold</b>',
  '</div><div>',
  '<!-- -->',
  '&amp;',
  '&lt;',
  '&#x3C;',
  '"',
  "'",
  '"\'',
  '`',
  '\u200e',
  '\u200f',
  '\u202a',
  '\u202b',
  '\u202c',
  '\u202d',
  '\u202e',
  '\u2066',
  '\u2067',
  '\u2068',
  '\u2069',
  '\ufffd',
  '\n',
  '\r\n',
  '\r',
  '\u2028',
  '\u2029',
  '\t',
];

const arbHostileFragment: fc.Arbitrary<string> = fc.oneof(
  { weight: 4, arbitrary: arbPlainChar },
  { weight: 2, arbitrary: arbC0 },
  { weight: 2, arbitrary: arbC1 },
  { weight: 2, arbitrary: arbLoneSurrogate },
  { weight: 1, arbitrary: arbValidPair },
  { weight: 4, arbitrary: fc.constantFrom(...MARKUP_FRAGMENTS) },
);

/** Controls, lone surrogates, markup, entities, quotes, bidi marks and newlines. */
export const arbHostileText: fc.Arbitrary<string> = fc
  .array(arbHostileFragment, { maxLength: 24 })
  .map((parts) => parts.join(''));

/** Very long text, built by repeating a short hostile fragment. Bounded at about 20 KiB. */
export const arbVeryLongText: fc.Arbitrary<string> = fc
  .tuple(arbHostileText, fc.integer({ min: 200, max: 1000 }))
  .map(([unit, times]) => (unit === '' ? 'x' : unit).repeat(times).slice(0, 20_000));

/** Plain printable ASCII, with no markup. */
const arbPlainText: fc.Arbitrary<string> = fc
  .array(arbPlainChar, { maxLength: 24 })
  .map((chars) => chars.join(''));

/** Any text a report field may hold. */
export const arbReportText: fc.Arbitrary<string> = fc.oneof(
  { weight: 3, arbitrary: arbPlainText },
  { weight: 4, arbitrary: arbHostileText },
  { weight: 1, arbitrary: fc.constant('') },
  { weight: 1, arbitrary: arbVeryLongText },
);

// ---- Diagnostics -----------------------------------------------------------------------------

/** A sample of codes registered in core's codes.ts (the real list is not exported from core). */
export const REGISTERED_CODES: readonly string[] = [
  'DBF_VERSION_UNKNOWN',
  'DBF_HEADER_TRUNCATED',
  'DBF_NUMERIC_INVALID',
  'DBF_DATE_INVALID',
  'DBF_RECORD_COUNT_MISMATCH',
  'DBF_RECORD_TRUNCATED',
  'DBF_EOF_MARKER_MISSING',
  'DBF_CODEPAGE_UNMAPPABLE_BYTE',
  'MEMO_FILE_MISSING',
  'MEMO_POINTER_OUT_OF_RANGE',
  'MDB_HEADER_TRUNCATED',
  'MDB_DATABASE_ENCRYPTED',
  'MDB_TABLE_HIDDEN',
  'MDB_TDEF_UNREADABLE',
  'MDB_TEXT_UNPAIRED_SURROGATE',
];

/** Codes that no registry holds, so explanationFor has nothing specific to say. */
export const UNREGISTERED_CODES: readonly string[] = [
  'DBF_NOT_A_CODE',
  'MDB_UNREGISTERED',
  'ZZZ_FUTURE_CODE',
  'X',
  '',
  '<script>',
];

const arbRegisteredCode: fc.Arbitrary<string> = fc.constantFrom(...REGISTERED_CODES);
const arbUnregisteredCode: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom(...UNREGISTERED_CODES),
  // Lower case never matches a SCREAMING_SNAKE registered code.
  fc
    .array(fc.constantFrom('a', 'b', 'c', '-', ' ', '<', '&'), { maxLength: 12 })
    .map((a) => a.join('')),
  arbHostileText.map((s) => `x${s}`),
);

/** Offsets as the report builder emits them, including out-of-range and negative values. */
const arbOffset: fc.Arbitrary<number> = fc.oneof(
  { weight: 3, arbitrary: fc.integer({ min: 0, max: 4096 }) },
  {
    weight: 2,
    arbitrary: fc.constantFrom(-1, 0, 2 ** 32, 0xffffffff, Number.MAX_SAFE_INTEGER),
  },
  { weight: 1, arbitrary: fc.nat() },
);

function arbDiagnosticWith(
  code: fc.Arbitrary<string>,
  registered: boolean,
): fc.Arbitrary<DiagnosticEntry> {
  return fc.record({
    code,
    registered: fc.constant(registered),
    severity: fc.constantFrom<DiagnosticEntry['severity']>('error', 'warning'),
    buffer: fc.constantFrom<DiagnosticEntry['buffer']>('dbf', 'memo', 'unknown'),
    offset: arbOffset,
    record: fc.option(fc.integer({ min: 1, max: 100_000 }), { nil: null }),
    message: arbReportText,
    expected: arbReportText,
    found: arbReportText,
  });
}

/** A diagnostic whose code is registered (`registered: true`). */
export const arbRegisteredDiagnostic: fc.Arbitrary<DiagnosticEntry> = arbDiagnosticWith(
  arbRegisteredCode,
  true,
);

/** A diagnostic whose code is unregistered (`registered: false`). */
export const arbUnregisteredDiagnostic: fc.Arbitrary<DiagnosticEntry> = arbDiagnosticWith(
  arbUnregisteredCode,
  false,
);

/** A diagnostic entry with a registered or unregistered code and hostile text. */
export const arbDiagnosticEntry: fc.Arbitrary<DiagnosticEntry> = fc.oneof(
  { weight: 2, arbitrary: arbRegisteredDiagnostic },
  { weight: 1, arbitrary: arbUnregisteredDiagnostic },
);

/** Small diagnostic lists: zero, one or a few. */
export const arbDiagnosticList: fc.Arbitrary<DiagnosticEntry[]> = fc.array(arbDiagnosticEntry, {
  maxLength: 8,
});

/** Counts around the page boundaries, bounded so runs stay fast. */
export const PAGING_COUNTS: readonly number[] = [0, 1, 99, 100, 101, 199, 200, 201, 250];

const arbPagingCount: fc.Arbitrary<number> = fc.oneof(
  fc.constantFrom(...PAGING_COUNTS),
  fc.integer({ min: 0, max: 350 }),
);

/**
 * Diagnostic lists of paging-relevant length (up to 350). Entries are cheap: short text, since
 * the paging property cares about counts and not about string content.
 */
export const arbPagingDiagnosticList: fc.Arbitrary<DiagnosticEntry[]> = arbPagingCount.chain((n) =>
  fc.array(
    fc.record({
      code: fc.oneof(arbRegisteredCode, arbUnregisteredCode),
      registered: fc.boolean(),
      severity: fc.constantFrom<DiagnosticEntry['severity']>('error', 'warning'),
      buffer: fc.constantFrom<DiagnosticEntry['buffer']>('dbf', 'memo', 'unknown'),
      offset: fc.integer({ min: 0, max: 4096 }),
      record: fc.option(fc.integer({ min: 1, max: 1000 }), { nil: null }),
      message: arbPlainText,
      expected: arbPlainText,
      found: arbPlainText,
    }),
    { minLength: n, maxLength: n },
  ),
);

// ---- Report parts ----------------------------------------------------------------------------

const arbSha: fc.Arbitrary<string | null> = fc.option(fc.stringMatching(/^[0-9a-f]{64}$/), {
  nil: null,
});

const arbCount: fc.Arbitrary<number> = fc.oneof(
  fc.integer({ min: 0, max: 50 }),
  fc.constantFrom(0, 65535, 0xffffffff),
);

const arbOutcome: fc.Arbitrary<Report['outcome']> = fc.constantFrom<Report['outcome']>(
  'RECOVERED',
  'UNREADABLE',
);

const arbSourceType: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom('C', 'N', 'F', 'L', 'D', 'M', 'I', 'O', 'Y', 'T', '?', 'TEXT', 'LONG'),
  arbReportText,
);

const arbNormalizedType: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom(
    'string',
    'number',
    'float',
    'boolean',
    'date',
    'datetime',
    'memo',
    'integer',
    'double',
    'currency',
    'unknown',
  ),
  arbReportText,
);

const arbColumn: fc.Arbitrary<ColumnEntry> = fc
  .record({
    index: fc.integer({ min: 0, max: 40 }),
    name: arbReportText,
    sourceType: arbSourceType,
    normalizedType: arbNormalizedType,
    length: fc.integer({ min: 0, max: 254 }),
    decimals: fc.integer({ min: 0, max: 8 }),
    lossReasons: fc.array(arbReportText, { maxLength: 3 }),
    replacementCharacterValues: arbCount,
    valueCount: arbCount,
    nullCount: arbCount,
    emptyCount: arbCount,
    presentCount: arbCount,
    checksum: fc.record({
      algorithm: fc.constant<'SHA-256/exhumed-column-v1'>('SHA-256/exhumed-column-v1'),
      value: fc.stringMatching(/^[0-9a-f]{64}$/),
      encodingNote: arbReportText,
    }),
  })
  .map((c): ColumnEntry => ({ ...c, lossy: c.lossReasons.length > 0 }));

/** Zero, one or many columns, each carrying a type mapping (sourceType to normalizedType). */
export const arbColumns: fc.Arbitrary<ColumnEntry[]> = fc.oneof(
  fc.constant<ColumnEntry[]>([]),
  fc.array(arbColumn, { minLength: 1, maxLength: 1 }),
  fc.array(arbColumn, { minLength: 2, maxLength: 24 }),
);

const arbCheck: fc.Arbitrary<CheckEntry> = fc.record({
  id: fc.oneof(fc.constantFrom('ROW_COUNT', 'COLUMN_CHECKSUMS', 'DELETION_FLAGS'), arbReportText),
  description: arbReportText,
  outcome: fc.constantFrom<CheckEntry['outcome']>('passed', 'failed', 'not_run'),
  detail: arbReportText,
});

const arbSummaryEntry: fc.Arbitrary<SummaryEntry> = fc.record({
  code: fc.oneof(arbRegisteredCode, arbUnregisteredCode),
  severity: fc.constantFrom<SummaryEntry['severity']>('error', 'warning'),
  count: fc.integer({ min: 1, max: 1000 }),
  meaning: arbReportText,
  effect: arbReportText,
  action: arbReportText,
});

const arbNullableCount: fc.Arbitrary<number | null> = fc.option(arbCount, { nil: null });

const arbRows: fc.Arbitrary<Report['rows']> = fc.record({
  declared: arbNullableCount,
  computed: arbNullableCount,
  returned: arbCount,
  deleted: arbNullableCount,
  live: arbNullableCount,
  declaredMatchesComputed: fc.constantFrom<boolean | null>(true, false, null),
  deletionFlagsChecksum: arbSha,
});

const arbSource: fc.Arbitrary<Report['source']> = fc.record({
  format: fc.constantFrom<Report['source']['format']>('DBF', 'ACCESS'),
  inputs: fc.record({
    dbf: fc.record({ byteLength: arbCount, sha256: arbSha }),
    memo: fc.option(fc.record({ byteLength: arbCount, sha256: arbSha }), { nil: null }),
  }),
  version: fc.option(
    fc.record({
      byte: fc.stringMatching(/^[0-9A-F]{2}$/),
      family: arbReportText,
      note: fc.option(arbReportText, { nil: null }),
    }),
    { nil: null },
  ),
  codepage: fc.option(
    fc.record({
      name: arbReportText,
      languageDriverByte: fc.option(fc.integer({ min: 0, max: 255 }), { nil: null }),
      selection: fc.constantFrom<NonNullable<Report['source']['codepage']>['selection']>(
        'LANGUAGE_DRIVER',
        'DEFAULT_DRIVER_ABSENT',
        'DEFAULT_DRIVER_UNSUPPORTED',
        'ACCESS_HEADER',
        'ACCESS_UCS2',
      ),
      note: fc.option(arbReportText, { nil: null }),
    }),
    { nil: null },
  ),
});

function summaryFor(
  checks: CheckEntry[],
  diagnostics: DiagnosticEntry[],
): { checks: Report['summary'] } {
  return {
    checks: {
      checksPassed: checks.filter((c) => c.outcome === 'passed').length,
      checksFailed: checks.filter((c) => c.outcome === 'failed').length,
      checksNotRun: checks.filter((c) => c.outcome === 'not_run').length,
      errorCount: diagnostics.filter((d) => d.severity === 'error').length,
      warningCount: diagnostics.filter((d) => d.severity === 'warning').length,
    },
  };
}

// ---- Report ----------------------------------------------------------------------------------

/**
 * A DBF-shaped `Report`, either outcome (the unreadable case still carries whatever the
 * generators produce), with diagnostics from the given arbitrary.
 */
export function arbReportWith(diagnostics: fc.Arbitrary<DiagnosticEntry[]>): fc.Arbitrary<Report> {
  return fc
    .record({
      statement: arbReportText,
      outcome: arbOutcome,
      source: arbSource,
      rows: arbRows,
      columns: arbColumns,
      checks: fc.array(arbCheck, { maxLength: 6 }),
      diagnosticSummary: fc.array(arbSummaryEntry, { maxLength: 6 }),
      diagnostics,
    })
    .map((r): Report => ({
      schemaVersion: 1,
      statement: r.statement,
      outcome: r.outcome,
      source: r.source,
      rows: r.rows,
      columns: r.columns,
      lossyColumnCount: r.columns.filter((c) => c.lossy).length,
      checks: r.checks,
      diagnosticSummary: r.diagnosticSummary,
      diagnostics: r.diagnostics,
      summary: summaryFor(r.checks, r.diagnostics).checks,
    }));
}

/** A `Report` with a small diagnostic list. */
export const arbReport: fc.Arbitrary<Report> = arbReportWith(arbDiagnosticList);

/** A `Report` whose diagnostic count is around the page boundaries (0 to 350). */
export const arbPagedReport: fc.Arbitrary<Report> = arbReportWith(arbPagingDiagnosticList);

// ---- AccessFileReport ------------------------------------------------------------------------

const arbTableEntry: fc.Arbitrary<TableEntry> = fc.record({
  index: fc.integer({ min: 0, max: 20 }),
  name: arbReportText,
  tableDefPage: fc.integer({ min: 0, max: 0xffffff }),
  rowCount: arbCount,
  diagnosticCount: arbCount,
});

const arbSkipped: fc.Arbitrary<AccessFileReport['skippedObjects'][number]> = fc.record({
  name: arbReportText,
  type: fc.constantFrom<AccessFileReport['skippedObjects'][number]['type']>(
    'QUERY',
    'LINKED_TABLE',
    'LINKED_ODBC_TABLE',
    'SYSTEM_TABLE',
    'OTHER',
  ),
});

/** An `AccessFileReport` with 0 to `maxTables` tables, either outcome, and the given diagnostics. */
export function arbAccessFileReportWith(
  diagnostics: fc.Arbitrary<DiagnosticEntry[]>,
  maxTables = 8,
): fc.Arbitrary<AccessFileReport> {
  return fc
    .record({
      statement: arbReportText,
      outcome: arbOutcome,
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
      pageSize: fc.constantFrom<AccessFileReport['source']['pageSize']>(2048, 4096, null),
      encrypted: fc.constantFrom<boolean | null>(true, false, null),
      byteLength: arbCount,
      sha256: arbSha,
      encoding: fc.option(
        fc.record({
          codepage: fc.option(fc.integer({ min: 0, max: 65535 }), { nil: null }),
          textEncoding: arbReportText,
        }),
        { nil: null },
      ),
      tables: fc.array(arbTableEntry, { maxLength: maxTables }),
      skippedObjects: fc.array(arbSkipped, { maxLength: 6 }),
      diagnostics,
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
}

/** An `AccessFileReport` with 0 to 8 tables and a small diagnostic list. */
export const arbAccessFileReport: fc.Arbitrary<AccessFileReport> =
  arbAccessFileReportWith(arbDiagnosticList);

/** An `AccessFileReport` whose diagnostic count is around the page boundaries (0 to 350). */
export const arbPagedAccessFileReport: fc.Arbitrary<AccessFileReport> =
  arbAccessFileReportWith(arbPagingDiagnosticList);

// ---- Real reports ----------------------------------------------------------------------------

const samplesDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'samples');
const sample = (...parts: string[]): Uint8Array =>
  new Uint8Array(readFileSync(join(samplesDir, ...parts)));

/** Real DBF report from core exhumeDbf on samples/dbf/standalone/SAMPLE.DBF. */
export const realDbfReport: Report = exhumeDbf(sample('dbf', 'standalone', 'SAMPLE.DBF')).report;

/** Real Access file report from core exhumeAccess on samples/access/jackcess/testV2007.accdb. */
export const realAccessFileReport: AccessFileReport = exhumeAccess(
  sample('access', 'jackcess', 'testV2007.accdb'),
).fileReport;

/** Real unreadable reports: bytes that are no dBase or Access file at all. */
export const realUnreadableDbfReport: Report = exhumeDbf(new Uint8Array(4)).report;
export const realUnreadableAccessFileReport: AccessFileReport = exhumeAccess(
  new Uint8Array(4),
).fileReport;
