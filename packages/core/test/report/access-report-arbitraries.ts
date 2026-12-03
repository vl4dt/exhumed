// Generators for the Access file-level report renderer tests (access-surfaces, task 4).
//
// `arbAccessFileReport` mixes two sources: reports built by `buildAccessFileReport` over
// `parseAccess` of test-writer files (valid, cut short, and random bytes), and reports built
// directly with hostile text, odd numbers and unregistered codes. Composed from fast-check
// combinators only, so shrinking works.

import fc from 'fast-check';
import { parseAccess } from '../../src/access-parse.js';
import { buildAccessFileReport } from '../../src/report/access-file-report.js';
import { STATEMENT } from '../../src/report/statement.js';
import type {
  AccessFileReport,
  AccessFileReportTable,
  ReportDiagnosticEntry,
} from '../../src/report/types.js';
import type { AccessEngine, AccessSpec, AccessTableSpec } from '../access-writer/model.js';
import { writeAccess } from '../access-writer/writer.js';
import { arbHostileDiagnostic, arbHostileText, arbSafeAlphabetString } from './arbitraries.js';

const ENGINES: readonly AccessEngine[] = ['JET4', 'ACE_2007', 'ACE_2010', 'ACE_2016', 'ACE_2019'];

const arbName: fc.Arbitrary<string> = fc.oneof(
  arbSafeAlphabetString.filter((s) => s.length > 0),
  fc.stringMatching(/^[A-Za-z][A-Za-z0-9 _]{0,15}$/),
);

const arbSha: fc.Arbitrary<string | undefined> = fc.option(fc.stringMatching(/^[0-9a-f]{64}$/), {
  nil: undefined,
});

const arbWriterTable: fc.Arbitrary<AccessTableSpec> = fc
  .record({
    name: arbName,
    rows: fc.array(
      fc.record({
        deleted: fc.boolean(),
        n: fc.integer({ min: -1000, max: 1000 }),
        s: fc.stringMatching(/^[A-Za-z0-9 ]{0,12}$/),
      }),
      { maxLength: 8 },
    ),
  })
  .map(({ name, rows }): AccessTableSpec => ({
    name,
    columns: [
      { name: 'N', type: 'LONGINT' },
      { name: 'S', type: 'TEXT' },
    ],
    rows: rows.map((r) => ({
      deleted: r.deleted,
      cells: [
        { kind: 'value', value: r.n },
        { kind: 'value', value: r.s },
      ],
    })),
  }));

const arbWriterSpec: fc.Arbitrary<AccessSpec> = fc
  .record({
    engine: fc.constantFrom(...ENGINES),
    tables: fc.array(arbWriterTable, { maxLength: 3 }),
    query: fc.boolean(),
  })
  .map(({ engine, tables, query }): AccessSpec => {
    const named = tables.map((t, i): AccessTableSpec => ({ ...t, name: `${t.name}${i}` }));
    return {
      engine,
      tables: named,
      catalog: [
        ...named.map((t, i) => ({ tableIndex: i, name: t.name, type: 1, flags: 0 })),
        ...(query ? [{ id: 0, name: 'Q', type: 5, flags: 0 }] : []),
      ],
    };
  });

/** Writer-built bytes, cut at any point (including the full length), or random bytes. */
const arbAccessBytes: fc.Arbitrary<Uint8Array> = fc.oneof(
  { weight: 3, arbitrary: arbWriterSpec.map((s) => writeAccess(s).bytes) },
  {
    weight: 2,
    arbitrary: fc
      .tuple(
        arbWriterSpec.map((s) => writeAccess(s).bytes),
        fc.double({ min: 0, max: 1, noNaN: true }),
      )
      .map(([bytes, f]) => bytes.slice(0, Math.floor(f * bytes.length))),
  },
  { weight: 1, arbitrary: fc.uint8Array({ maxLength: 512 }) },
);

/** `buildAccessFileReport` over `parseAccess` of a writer-built, cut, or random file. */
export const arbBuiltAccessFileReport: fc.Arbitrary<AccessFileReport> = fc
  .record({ bytes: arbAccessBytes, sha: arbSha })
  .map(({ bytes, sha }) =>
    buildAccessFileReport(parseAccess(bytes), {
      dbfByteLength: bytes.length,
      ...(sha === undefined ? {} : { dbfSha256: sha }),
    }),
  );

// ---- Directly built, hostile reports -----------------------------------------------------------

const arbText: fc.Arbitrary<string> = fc.oneof(arbSafeAlphabetString, arbHostileText);

const arbCount: fc.Arbitrary<number> = fc.oneof(
  fc.integer({ min: 0, max: 50 }),
  fc.constantFrom(0xffffffff, 65535),
);

const arbEntry: fc.Arbitrary<ReportDiagnosticEntry> = fc
  .record({
    d: arbHostileDiagnostic,
    registered: fc.boolean(),
    severity: fc.constantFrom<'error' | 'warning'>('error', 'warning'),
    buffer: fc.constantFrom<'dbf' | 'memo' | 'unknown'>('dbf', 'memo', 'unknown'),
  })
  .map(({ d, registered, severity, buffer }) => ({
    code: d.code,
    registered,
    severity,
    buffer,
    offset: d.offset,
    record: null,
    message: d.message,
    expected: d.expected,
    found: d.found,
  }));

const arbTableEntry: fc.Arbitrary<AccessFileReportTable> = fc.record({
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

export const arbHostileAccessFileReport: fc.Arbitrary<AccessFileReport> = fc
  .record({
    outcome: fc.constantFrom<'RECOVERED' | 'UNREADABLE'>('RECOVERED', 'UNREADABLE'),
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
    sha256: fc.option(fc.oneof(fc.stringMatching(/^[0-9a-f]{64}$/), arbText), { nil: null }),
    encoding: fc.option(
      fc.record({
        codepage: fc.option(fc.integer({ min: 0, max: 65535 }), { nil: null }),
        textEncoding: arbText,
      }),
      { nil: null },
    ),
    tables: fc.array(arbTableEntry, { maxLength: 6 }),
    skippedObjects: fc.array(arbSkipped, { maxLength: 6 }),
    diagnostics: fc.array(arbEntry, { maxLength: 8 }),
  })
  .map((r): AccessFileReport => ({
    schemaVersion: 2,
    statement: STATEMENT,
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
      warningCount: r.diagnostics.filter((d) => d.severity !== 'error').length,
    },
  }));

/** Reports built from writer files plus directly built hostile reports. */
export const arbAccessFileReport: fc.Arbitrary<AccessFileReport> = fc.oneof(
  { weight: 1, arbitrary: arbBuiltAccessFileReport },
  { weight: 1, arbitrary: arbHostileAccessFileReport },
);
