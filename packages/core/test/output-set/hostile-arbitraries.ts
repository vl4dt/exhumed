// Hostile and malformed `OutputSetInput`-shaped generators for the totality property
// (Property 6) and the table/report-count mismatch property (Property 5) of the web-app spec.
//
// Extends the hostile-value patterns of `../report/arbitraries.ts`. Composed from fast-check
// combinators only, so shrinking works. No Buffer, no node:*.
//
// The values are typed as the design's `OutputSetInput`, restated below from `Exhumation` and
// `AccessExhumation` until `src/output-set.ts` exports it (web-app task 5.5). The two
// declarations are structurally identical, so switching to the exported type is a one-line change.
import fc from 'fast-check';
import type { AccessColumn, AccessTable, AccessDatabase } from '../../src/access/types.js';
import type { DbfColumn, DbfTable, DbfValue } from '../../src/dbf/types.js';
import type { OutputSetInput } from '../../src/output-set.js';
import type {
  AccessExhumation,
  AccessFileReport,
  Exhumation,
  Report,
} from '../../src/report/types.js';
import { arbHostileAccessFileReport } from '../report/access-report-arbitraries.js';
import {
  arbHostileDiagnostic,
  arbHostileText,
  arbSafeAlphabetString,
  NORMALIZED_TYPES,
} from '../report/arbitraries.js';

// ---- Strings ---------------------------------------------------------------------------------

/** Upper bound on any generated string, in UTF-16 code units. */
export const HUGE_STRING_LIMIT = 20_000;

const arbSpecialFragment: fc.Arbitrary<string> = fc.constantFrom(
  '=RAW:',
  '=RAW:AAAA',
  '=RAW:!!',
  '=RAW:',
  ',',
  '"',
  '""',
  '\r',
  '\n',
  '\r\n',
  '\0',
  '\ud800',
  '\udc00',
  '\udc00\ud800',
  '\ufeff',
  '\u2028',
  ' ',
);

/** Fragments of controls, lone surrogates, `=RAW:` prefixes, commas, quotes, CR and LF. */
const arbSpecialText: fc.Arbitrary<string> = fc
  .array(fc.oneof(arbSpecialFragment, arbHostileText), { maxLength: 8 })
  .map((parts) => parts.join(''));

/** A long string: one fragment repeated, never beyond `HUGE_STRING_LIMIT` code units. */
export const arbHugeString: fc.Arbitrary<string> = fc
  .tuple(
    fc.oneof(arbSpecialFragment, fc.constantFrom('a', 'ab', 'é', '\ud83d\ude00')),
    fc.integer({ min: 1_000, max: HUGE_STRING_LIMIT }),
  )
  .map(([fragment, units]) => fragment.repeat(Math.ceil(units / fragment.length)))
  .map((s) => s.slice(0, HUGE_STRING_LIMIT));

/** A table, column or file name: empty, plain, hostile, or huge. */
export const arbHostileName: fc.Arbitrary<string> = fc.oneof(
  { weight: 2, arbitrary: fc.constant('') },
  { weight: 3, arbitrary: arbSafeAlphabetString },
  { weight: 4, arbitrary: arbSpecialText },
  { weight: 1, arbitrary: arbHugeString },
);

/** Input file names, including the empty and dot-only names and unicode names. */
export const arbHostileFileName: fc.Arbitrary<string> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.constantFrom('', '.', '..', '...', 'a.', '.a', 'a.b.c', '/', 'a/', 'a/b.dbf'),
  },
  {
    weight: 2,
    arbitrary: fc.constantFrom(
      '\u00e9t\u00e9.dbf',
      '\u6e2f.mdb',
      '\ud83d\ude00.accdb',
      'a\u0000b.dbf',
    ),
  },
  { weight: 3, arbitrary: arbHostileName },
  {
    weight: 2,
    arbitrary: fc
      .tuple(arbHostileName, fc.constantFrom('.dbf', '.mdb', '.accdb', '.', ''))
      .map(([a, b]) => a + b),
  },
);

// ---- Numbers and values ----------------------------------------------------------------------

/** -0, NaN, the infinities, extremes, and ordinary doubles. */
export const arbOddNumber: fc.Arbitrary<number> = fc.oneof(
  { weight: 3, arbitrary: fc.constantFrom(-0, 0, NaN, Infinity, -Infinity) },
  {
    weight: 1,
    arbitrary: fc.constantFrom(
      Number.MAX_VALUE,
      Number.MIN_VALUE,
      Number.MAX_SAFE_INTEGER,
      -1,
      1.5,
      1e21,
      2 ** 32,
    ),
  },
  { weight: 2, arbitrary: fc.double() },
);

const arbBytes: fc.Arbitrary<Uint8Array> = fc.oneof(
  { weight: 2, arbitrary: fc.constant(new Uint8Array(0)).map(() => new Uint8Array(0)) },
  { weight: 2, arbitrary: fc.uint8Array({ maxLength: 16 }) },
);

/** Any `DbfValue` shape, with odd numbers, hostile and huge strings, and empty byte arrays. */
export const arbHostileValue: fc.Arbitrary<DbfValue> = fc.oneof(
  { weight: 2, arbitrary: fc.constant<DbfValue>(null) },
  { weight: 1, arbitrary: fc.boolean() },
  { weight: 3, arbitrary: arbOddNumber },
  { weight: 3, arbitrary: arbSpecialText },
  { weight: 1, arbitrary: arbHugeString },
  { weight: 2, arbitrary: arbBytes },
);

// ---- Tables ----------------------------------------------------------------------------------

const arbDbfColumn: fc.Arbitrary<DbfColumn> = fc.record({
  index: fc.integer({ min: -1, max: 12 }),
  name: arbHostileName,
  sourceType: fc.constantFrom('C', 'N', 'F', 'L', 'D', 'M', '?', ''),
  type: fc.constantFrom(...NORMALIZED_TYPES),
  length: fc.integer({ min: 0, max: 300 }),
  decimals: fc.integer({ min: 0, max: 20 }),
  nullable: fc.boolean(),
});

const ACCESS_TYPES: readonly AccessColumn['type'][] = [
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
  'decimal',
  'guid',
  'binary',
  'unknown',
];

const arbAccessColumn: fc.Arbitrary<AccessColumn> = fc.record({
  index: fc.integer({ min: -1, max: 12 }),
  name: arbHostileName,
  sourceType: fc.integer({ min: 0, max: 255 }),
  type: fc.constantFrom(...ACCESS_TYPES),
  length: fc.integer({ min: 0, max: 300 }),
  decimals: fc.integer({ min: 0, max: 20 }),
  nullable: fc.boolean(),
});

/** Rows whose width follows `width`, or not (a ragged row is one more or one fewer). */
function arbRows(width: number): fc.Arbitrary<{ deleted: boolean; values: DbfValue[] }[]> {
  return fc.array(
    fc.record({
      deleted: fc.boolean(),
      values: fc
        .integer({ min: Math.max(0, width - 1), max: width + 1 })
        .chain((n) => fc.array(arbHostileValue, { minLength: n, maxLength: n })),
    }),
    { maxLength: 4 },
  );
}

const arbCount: fc.Arbitrary<number> = fc.oneof(
  fc.integer({ min: 0, max: 20 }),
  fc.constantFrom(0xffffffff, -1, NaN, Infinity),
);

/** A DBF table with zero or more columns, ragged rows and odd header counts. */
export const arbHostileDbfTable: fc.Arbitrary<DbfTable> = fc
  .array(arbDbfColumn, { maxLength: 4 })
  .chain((columns) =>
    fc
      .record({
        rows: arbRows(columns.length),
        versionByte: fc.integer({ min: 0, max: 255 }),
        family: fc.constantFrom<DbfTable['version']['family']>(
          'DBASE_III',
          'DBASE_IV',
          'FOXPRO_2',
          'VFP',
          'UNKNOWN',
        ),
        codepage: fc.constantFrom<DbfTable['header']['codepage']>(
          'CP437',
          'CP850',
          'CP1252',
          'CP852',
          'CP866',
        ),
        languageDriver: fc.integer({ min: 0, max: 255 }),
        declared: fc.record({
          recordCount: arbCount,
          headerLength: arbCount,
          recordLength: arbCount,
        }),
        computed: fc.record({
          recordCount: arbCount,
          headerLength: arbCount,
          recordLength: arbCount,
        }),
      })
      .map((p): DbfTable => ({
        version: { byte: p.versionByte, family: p.family },
        header: {
          declared: p.declared,
          computed: p.computed,
          languageDriver: p.languageDriver,
          codepage: p.codepage,
        },
        columns,
        rows: p.rows,
      })),
  );

/** An Access table with a hostile name, zero or more columns and ragged rows. */
export const arbHostileAccessTable: fc.Arbitrary<AccessTable> = fc
  .array(arbAccessColumn, { maxLength: 4 })
  .chain((columns) =>
    fc
      .record({
        name: arbHostileName,
        tableDefPage: fc.integer({ min: -1, max: 1000 }),
        rows: arbRows(columns.length),
        declared: arbCount,
        computed: arbCount,
        diagnostics: fc.array(arbHostileDiagnostic, { maxLength: 2 }),
      })
      .map((p): AccessTable => ({
        name: p.name,
        tableDefPage: p.tableDefPage,
        columns,
        rows: p.rows,
        header: { declared: { recordCount: p.declared }, computed: { recordCount: p.computed } },
        diagnostics: p.diagnostics,
      })),
  );

/** A table with zero columns and zero rows. */
export const arbZeroColumnDbfTable: fc.Arbitrary<DbfTable> = arbHostileDbfTable.map(
  (t): DbfTable => ({ ...t, columns: [], rows: t.rows.map((r) => ({ ...r, values: [] })) }),
);

// ---- Reports ---------------------------------------------------------------------------------

/**
 * A report built directly: hostile text, odd numbers, columns that may disagree with the table.
 * Any value is allowed except what the type forbids.
 */
export const arbHostileReport: fc.Arbitrary<Report> = fc
  .record({
    outcome: fc.constantFrom<Report['outcome']>('RECOVERED', 'UNREADABLE'),
    statement: arbHostileName,
    format: fc.constantFrom<Report['source']['format']>('DBF', 'ACCESS'),
    byteLength: arbOddNumber,
    sha256: fc.option(arbHostileName, { nil: null }),
    columns: fc.array(
      fc.record({
        index: fc.integer({ min: -1, max: 12 }),
        name: arbHostileName,
        sourceType: arbHostileName,
        normalizedType: arbHostileName,
        length: arbOddNumber,
        decimals: arbOddNumber,
        lossy: fc.boolean(),
        lossReasons: fc.array(arbHostileName, { maxLength: 2 }),
        counts: fc.array(arbOddNumber, { minLength: 5, maxLength: 5 }),
        checksum: arbHostileName,
        note: arbHostileName,
      }),
      { maxLength: 3 },
    ),
    returned: arbOddNumber,
    diagnostics: fc.array(arbHostileDiagnostic, { maxLength: 3 }),
  })
  .map((p): Report => ({
    schemaVersion: 1,
    statement: p.statement,
    outcome: p.outcome,
    source: {
      format: p.format,
      inputs: { dbf: { byteLength: p.byteLength, sha256: p.sha256 }, memo: null },
      version: null,
      codepage: null,
    },
    rows: {
      declared: null,
      computed: null,
      returned: p.returned,
      deleted: null,
      live: null,
      declaredMatchesComputed: null,
      deletionFlagsChecksum: null,
    },
    columns: p.columns.map((c) => ({
      index: c.index,
      name: c.name,
      sourceType: c.sourceType,
      normalizedType: c.normalizedType,
      length: c.length,
      decimals: c.decimals,
      lossy: c.lossy,
      lossReasons: c.lossReasons,
      replacementCharacterValues: c.counts[0] ?? 0,
      valueCount: c.counts[1] ?? 0,
      nullCount: c.counts[2] ?? 0,
      emptyCount: c.counts[3] ?? 0,
      presentCount: c.counts[4] ?? 0,
      checksum: {
        algorithm: 'SHA-256/exhumed-column-v1',
        value: c.checksum,
        encodingNote: c.note,
      },
    })),
    lossyColumnCount: 0,
    checks: [],
    diagnosticSummary: [],
    diagnostics: p.diagnostics.map((d) => ({
      code: d.code,
      registered: false,
      severity: 'warning',
      buffer: 'unknown',
      offset: d.offset,
      record: null,
      message: d.message,
      expected: d.expected,
      found: d.found,
    })),
    summary: { checksPassed: 0, checksFailed: 0, checksNotRun: 0, errorCount: 0, warningCount: 0 },
  }));

const arbFileReport: fc.Arbitrary<AccessFileReport> = arbHostileAccessFileReport;

// ---- Exhumations -----------------------------------------------------------------------------

/** An `ok: true` DBF exhumation with a hostile table and report. */
export const arbHostileOkDbfExhumation: fc.Arbitrary<Exhumation> = fc
  .tuple(fc.oneof(arbHostileDbfTable, arbZeroColumnDbfTable), arbHostileReport)
  .map(([table, report]): Exhumation => ({ ok: true, table, report }));

/** The only widening in this file: builds a value the types forbid, by way of `unknown`. */
function malformed(value: unknown): OutputSetInput {
  return value as OutputSetInput;
}

/**
 * An `ok: false` DBF exhumation that still carries a stale table (the type says `null`).
 * `buildOutputSet` must emit no CSV for it.
 */
export const arbStaleFailedDbfExhumation: fc.Arbitrary<OutputSetInput> = fc
  .tuple(arbHostileDbfTable, arbHostileReport)
  .map(([table, report]) => malformed({ format: 'DBF', exhumation: { ok: false, table, report } }));

/**
 * An `ok: false` Access exhumation carrying a stale database and table reports (the type says
 * `null` and `[]`).
 */
export const arbStaleFailedAccessExhumation: fc.Arbitrary<OutputSetInput> = fc
  .tuple(arbHostileDatabase(), fc.array(arbHostileReport, { maxLength: 3 }), arbFileReport)
  .map(([database, tableReports, fileReport]) =>
    malformed({ format: 'ACCESS', exhumation: { ok: false, database, fileReport, tableReports } }),
  );

function arbHostileDatabase(tableCount?: number): fc.Arbitrary<AccessDatabase> {
  const arbTables =
    tableCount === undefined
      ? fc.array(arbHostileAccessTable, { maxLength: 3 })
      : fc.array(arbHostileAccessTable, { minLength: tableCount, maxLength: tableCount });
  return fc
    .record({
      tables: arbTables,
      formatByte: fc.integer({ min: 0, max: 255 }),
      subVersionByte: fc.integer({ min: 0, max: 255 }),
      engine: fc.constantFrom<AccessDatabase['version']['engine']>(
        'JET3',
        'JET4',
        'ACE_2007',
        'ACE_2010',
        'ACE_2016',
        'ACE_2019',
        'UNKNOWN',
      ),
      pageSize: fc.constantFrom<2048 | 4096>(2048, 4096),
      encrypted: fc.boolean(),
      codepage: fc.option(fc.integer({ min: 0, max: 65535 }), { nil: null }),
      textEncoding: fc.constantFrom<AccessDatabase['encoding']['textEncoding']>('UCS2', 'CP1252'),
      skippedObjects: fc.array(
        fc.record({
          name: arbHostileName,
          type: fc.constantFrom<
            'QUERY' | 'LINKED_TABLE' | 'LINKED_ODBC_TABLE' | 'SYSTEM_TABLE' | 'OTHER'
          >('QUERY', 'LINKED_TABLE', 'LINKED_ODBC_TABLE', 'SYSTEM_TABLE', 'OTHER'),
        }),
        { maxLength: 2 },
      ),
    })
    .map((p): AccessDatabase => ({
      version: { formatByte: p.formatByte, subVersionByte: p.subVersionByte, engine: p.engine },
      pageSize: p.pageSize,
      encoding: { codepage: p.codepage, textEncoding: p.textEncoding },
      encrypted: p.encrypted,
      tables: p.tables,
      skippedObjects: p.skippedObjects,
    }));
}

/** An `ok: true` Access exhumation whose table and report counts agree. */
export const arbMatchedAccessExhumation: fc.Arbitrary<AccessExhumation> = fc
  .integer({ min: 0, max: 3 })
  .chain((n) =>
    fc.tuple(
      arbHostileDatabase(n),
      fc.array(arbHostileReport, { minLength: n, maxLength: n }),
      arbFileReport,
    ),
  )
  .map(([database, tableReports, fileReport]): AccessExhumation => ({
    ok: true,
    database,
    fileReport,
    tableReports,
  }));

/**
 * An `ok: true` Access exhumation where `tableReports.length !== database.tables.length`
 * (Property 5). The counts differ by construction.
 */
export const arbMismatchedAccessExhumation: fc.Arbitrary<AccessExhumation> = fc
  .tuple(fc.integer({ min: 0, max: 3 }), fc.integer({ min: 1, max: 3 }), fc.boolean())
  .chain(([tables, offset, more]) => {
    const reports = more ? tables + offset : Math.max(0, tables - offset);
    // `tables - offset` may clamp to `tables`; force a difference in that case.
    const reportCount = reports === tables ? tables + 1 : reports;
    return fc.tuple(
      arbHostileDatabase(tables),
      fc.array(arbHostileReport, { minLength: reportCount, maxLength: reportCount }),
      arbFileReport,
    );
  })
  .map(([database, tableReports, fileReport]): AccessExhumation => ({
    ok: true,
    database,
    fileReport,
    tableReports,
  }));

/** Any hostile or malformed `OutputSetInput`. */
export const arbHostileOutputSetInput: fc.Arbitrary<OutputSetInput> = fc.oneof(
  arbHostileOkDbfExhumation.map((exhumation): OutputSetInput => ({ format: 'DBF', exhumation })),
  arbStaleFailedDbfExhumation,
  arbStaleFailedAccessExhumation,
  arbMatchedAccessExhumation.map((exhumation): OutputSetInput => ({
    format: 'ACCESS',
    exhumation,
  })),
  arbMismatchedAccessExhumation.map((exhumation): OutputSetInput => ({
    format: 'ACCESS',
    exhumation,
  })),
);

// ---- Frozen values ---------------------------------------------------------------------------

/**
 * Freezes `value` and everything reachable from it, so a strict-mode write is rejected. Typed
 * arrays are skipped: a non-empty one cannot be frozen. Callers assert non-mutation of those
 * against a copy.
 */
export function deepFreeze<T>(value: T): T {
  const seen = new Set<unknown>();
  const visit = (v: unknown): void => {
    if (typeof v !== 'object' || v === null || seen.has(v) || ArrayBuffer.isView(v)) return;
    seen.add(v);
    Object.freeze(v);
    for (const key of Object.keys(v)) visit((v as Record<string, unknown>)[key]);
  };
  visit(value);
  return value;
}

/** A hostile input, deeply frozen. */
export const arbFrozenHostileOutputSetInput: fc.Arbitrary<OutputSetInput> =
  arbHostileOutputSetInput.map((input) => deepFreeze(input));
