import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { AccessDatabase, AccessTable } from '../../src/access/types.js';
import type { Diagnostic, ParseResult } from '../../src/result.js';
import { parseAccess } from '../../src/access-parse.js';
import {
  buildAccessFileReport,
  fileLevelDiagnostics,
} from '../../src/report/access-file-report.js';
import { BANNED_TERMS, STATEMENT } from '../../src/report/statement.js';
import type { AccessFileReport } from '../../src/report/types.js';
import type { AccessSpec, AccessTableSpec } from '../access-writer/model.js';
import { writeAccess } from '../access-writer/writer.js';

const diag = (code: string, offset: number, found = 'x'): Diagnostic => ({
  code,
  message: `m-${code}`,
  offset,
  expected: 'e',
  found,
});

const table = (name: string, diagnostics: Diagnostic[], rows = 0): AccessTable => ({
  name,
  tableDefPage: 3,
  columns: [],
  rows: Array.from({ length: rows }, () => ({ deleted: false, values: [] })),
  header: { declared: { recordCount: rows }, computed: { recordCount: rows } },
  diagnostics,
});

const db = (tables: AccessTable[]): AccessDatabase => ({
  version: { formatByte: 0x01, subVersionByte: 0, engine: 'JET4' },
  pageSize: 4096,
  encoding: { codepage: 1252, textEncoding: 'UCS2' },
  encrypted: false,
  tables,
  skippedObjects: [{ name: 'Q1', type: 'QUERY' }],
});

const input = { dbfByteLength: 100, dbfSha256: 'ab'.repeat(32) };

describe('buildAccessFileReport', () => {
  it('lists only diagnostics no table claims', () => {
    const fileLevel = diag('MDB_VERSION_UNKNOWN', 0);
    const t1 = diag('MDB_TABLE_HIDDEN', 10);
    const t2 = diag('MDB_TDEF_TRUNCATED', 20);
    const result: ParseResult<AccessDatabase> = {
      ok: true,
      value: db([table('A', [t1], 2), table('B', [t2])]),
      warnings: [fileLevel, t1, t2],
    };
    const r = buildAccessFileReport(result, input);
    expect(r.diagnostics.map((d) => d.code)).toEqual(['MDB_VERSION_UNKNOWN']);
    expect(r.summary).toEqual({
      tableCount: 2,
      skippedObjectCount: 1,
      errorCount: 0,
      warningCount: 1,
    });
    expect(r.tables.map((t) => [t.name, t.rowCount, t.diagnosticCount])).toEqual([
      ['A', 2, 1],
      ['B', 0, 1],
    ]);
    expect(r.schemaVersion).toBe(2);
    expect(r.statement).toBe(STATEMENT);
    expect(r.outcome).toBe('RECOVERED');
    expect(r.source).toEqual({
      format: 'ACCESS',
      engine: 'JET4',
      formatByte: '01',
      pageSize: 4096,
      encrypted: false,
      input: { byteLength: 100, sha256: input.dbfSha256 },
    });
    expect(r.encoding).toEqual({ codepage: 1252, textEncoding: 'UCS2' });
    expect(r.skippedObjects).toEqual([{ name: 'Q1', type: 'QUERY' }]);
  });

  it('matches duplicate diagnostics one for one', () => {
    const d = diag('MDB_TABLE_HIDDEN', 10);
    const result: ParseResult<AccessDatabase> = {
      ok: true,
      value: db([table('A', [{ ...d }])]),
      warnings: [d, { ...d }],
    };
    expect(buildAccessFileReport(result, input).diagnostics).toHaveLength(1);
  });

  it('reports an unreadable file with the error first', () => {
    const result: ParseResult<AccessDatabase> = {
      ok: false,
      error: diag('MDB_DATABASE_ENCRYPTED', 0),
      warnings: [diag('MDB_VERSION_UNKNOWN', 0)],
    };
    const r = buildAccessFileReport(result, input);
    expect(r.outcome).toBe('UNREADABLE');
    expect(r.diagnostics.map((d) => d.code)).toEqual([
      'MDB_DATABASE_ENCRYPTED',
      'MDB_VERSION_UNKNOWN',
    ]);
    expect(r.summary).toEqual({
      tableCount: 0,
      skippedObjectCount: 0,
      errorCount: 1,
      warningCount: 1,
    });
    expect(r.source.engine).toBe('UNKNOWN');
    expect(r.source.input.byteLength).toBe(100);
    expect(r.statement).toBe(STATEMENT);
  });

  it('never throws and keeps key order stable on malformed input', () => {
    const bad = { ok: true, value: null, warnings: [] } as unknown as ParseResult<AccessDatabase>;
    const r = buildAccessFileReport(bad, input);
    expect(r.outcome).toBe('UNREADABLE');
    expect(r.diagnostics[0]?.code).toBe('MDB_INTERNAL_ERROR');
    expect(Object.keys(r)).toEqual([
      'schemaVersion',
      'statement',
      'outcome',
      'source',
      'encoding',
      'tables',
      'skippedObjects',
      'diagnostics',
      'summary',
    ]);
  });

  it('counts each diagnostic once across file and table sections', () => {
    fc.assert(
      fc.property(
        fc.array(fc.array(fc.nat(50), { maxLength: 4 }), { maxLength: 4 }),
        fc.array(fc.nat(50), { maxLength: 4 }),
        (perTable, fileOffsets) => {
          const tables = perTable.map((offs, i) =>
            table(
              `T${i}`,
              offs.map((o) => diag('MDB_TDEF_TRUNCATED', o, `t${i}`)),
            ),
          );
          const own = fileOffsets.map((o) => diag('MDB_VERSION_UNKNOWN', o));
          const all = [...own, ...tables.flatMap((t) => t.diagnostics)];
          const r = buildAccessFileReport({ ok: true, value: db(tables), warnings: all }, input);
          const tableTotal = tables.reduce((n, t) => n + t.diagnostics.length, 0);
          expect(r.diagnostics.length).toBe(own.length);
          expect(r.diagnostics.length + tableTotal).toBe(all.length);
        },
      ),
    );
  });
});

// ---- Full-shape cases over parseAccess output of writer files (task 25.3) -------------------

const KEY_ORDER = [
  'schemaVersion',
  'statement',
  'outcome',
  'source',
  'encoding',
  'tables',
  'skippedObjects',
  'diagnostics',
  'summary',
];

const ORDERS: AccessTableSpec = {
  name: 'Orders',
  columns: [
    { name: 'id', type: 'LONGINT' },
    { name: 'label', type: 'TEXT', length: 20 },
  ],
  rows: [
    {
      deleted: false,
      cells: [
        { kind: 'value', value: 1 },
        { kind: 'value', value: 'a' },
      ],
    },
    {
      deleted: false,
      cells: [{ kind: 'value', value: 2 }, { kind: 'null' }],
    },
    {
      deleted: true,
      cells: [
        { kind: 'value', value: 3 },
        { kind: 'value', value: 'c' },
      ],
    },
  ],
};

const NOTES: AccessTableSpec = {
  name: 'Notes',
  columns: [{ name: 'n', type: 'LONGINT' }],
  rows: [{ deleted: false, cells: [{ kind: 'value', value: 7 }] }],
};

function written(spec: AccessSpec): Uint8Array {
  const w = writeAccess(spec);
  expect(w.problems).toEqual([]);
  return w.bytes;
}

const twoTables: AccessSpec = {
  engine: 'JET4',
  tables: [ORDERS, NOTES],
  catalog: [
    { tableIndex: 0, name: 'Orders', type: 1, flags: 0 },
    { tableIndex: 1, name: 'Notes', type: 1, flags: 0 },
    { id: 700, name: 'qryOrders', type: 5, flags: 0 },
  ],
};

function inputFor(bytes: Uint8Array): { dbfByteLength: number; dbfSha256: string } {
  return { dbfByteLength: bytes.length, dbfSha256: 'cd'.repeat(32) };
}

/** Strings the builder writes itself: keys and enumerations. */
function builderStrings(r: AccessFileReport): string[] {
  const out = [
    ...Object.keys(r),
    ...Object.keys(r.source),
    r.outcome,
    r.source.format,
    r.source.engine,
  ];
  if (r.encoding !== null) out.push(r.encoding.textEncoding);
  for (const d of r.diagnostics) out.push(d.severity, d.buffer);
  return out;
}

function expectTone(texts: readonly string[]): void {
  for (const t of texts) {
    const lower = t.toLowerCase();
    for (const term of BANNED_TERMS) expect(lower.includes(term), `"${t}" has ${term}`).toBe(false);
    expect(t.includes('!')).toBe(false);
    expect(/\p{Extended_Pictographic}/u.test(t)).toBe(false);
  }
}

describe('buildAccessFileReport on parseAccess output', () => {
  it('reports two tables and one skipped object with the full shape', () => {
    const bytes = written(twoTables);
    const parsed = parseAccess(bytes);
    expect(parsed.ok).toBe(true);
    const r = buildAccessFileReport(parsed, inputFor(bytes));
    expect(r.schemaVersion).toBe(2);
    expect(r.statement).toBe(STATEMENT);
    expect(r.outcome).toBe('RECOVERED');
    expect(Object.keys(r)).toEqual(KEY_ORDER);
    expect(Object.keys(r.source)).toEqual([
      'format',
      'engine',
      'formatByte',
      'pageSize',
      'encrypted',
      'input',
    ]);
    expect(r.source).toEqual({
      format: 'ACCESS',
      engine: 'JET4',
      formatByte: '01',
      pageSize: 4096,
      encrypted: false,
      input: { byteLength: bytes.length, sha256: 'cd'.repeat(32) },
    });
    expect(r.encoding).toEqual({ codepage: 1252, textEncoding: 'UCS2' });
    expect(r.tables.map((t) => [t.index, t.name, t.rowCount])).toEqual([
      [0, 'Orders', 3],
      [1, 'Notes', 1],
    ]);
    for (const t of r.tables) {
      expect(Object.keys(t)).toEqual([
        'index',
        'name',
        'tableDefPage',
        'rowCount',
        'diagnosticCount',
      ]);
      expect(t.tableDefPage).toBeGreaterThan(0);
    }
    expect(r.skippedObjects).toContainEqual({ name: 'qryOrders', type: 'QUERY' });
    expect(r.skippedObjects.filter((s) => s.type === 'QUERY')).toHaveLength(1);
    expect(r.summary).toEqual({
      tableCount: 2,
      skippedObjectCount: r.skippedObjects.length,
      errorCount: 0,
      warningCount: r.diagnostics.length,
    });
    expect(Object.keys(r.summary)).toEqual([
      'tableCount',
      'skippedObjectCount',
      'errorCount',
      'warningCount',
    ]);
  });

  it('reports an encrypted file as UNREADABLE with unknown facts', () => {
    const bytes = written({ ...twoTables, databaseKey: 0x12345678 });
    const parsed = parseAccess(bytes);
    expect(parsed.ok).toBe(false);
    const r = buildAccessFileReport(parsed, inputFor(bytes));
    expect(Object.keys(r)).toEqual(KEY_ORDER);
    expect(r.schemaVersion).toBe(2);
    expect(r.statement).toBe(STATEMENT);
    expect(r.outcome).toBe('UNREADABLE');
    expect(r.source).toEqual({
      format: 'ACCESS',
      engine: 'UNKNOWN',
      formatByte: null,
      pageSize: null,
      encrypted: null,
      input: { byteLength: bytes.length, sha256: 'cd'.repeat(32) },
    });
    expect(r.encoding).toBeNull();
    expect(r.tables).toEqual([]);
    expect(r.skippedObjects).toEqual([]);
    expect(r.diagnostics[0]?.code).toBe('MDB_DATABASE_ENCRYPTED');
    expect(r.diagnostics[0]?.registered).toBe(true);
    expect(r.diagnostics[0]?.severity).toBe('error');
    expect(r.diagnostics[0]?.record).toBeNull();
    expect(r.summary.tableCount).toBe(0);
    expect(r.summary.skippedObjectCount).toBe(0);
    expect(r.summary.errorCount).toBe(1);
    expect(r.summary.errorCount + r.summary.warningCount).toBe(r.diagnostics.length);
  });

  it('records a null digest when the input carries none', () => {
    const bytes = written(twoTables);
    const r = buildAccessFileReport(parseAccess(bytes), { dbfByteLength: bytes.length });
    expect(r.source.input).toEqual({ byteLength: bytes.length, sha256: null });
  });

  it('keeps table diagnostics out of the file-level list for a real parse', () => {
    const bytes = written({ ...twoTables, formatByte: 0x7f });
    const parsed = parseAccess(bytes);
    if (!parsed.ok) {
      expect.fail('expected ok');
    }
    const r = buildAccessFileReport(parsed, inputFor(bytes));
    const claimed = parsed.value.tables.reduce((n, t) => n + t.diagnostics.length, 0);
    expect(r.diagnostics.map((d) => d.code)).toContain('MDB_VERSION_UNKNOWN');
    expect(r.diagnostics.length + claimed).toBe(parsed.warnings.length);
  });

  it('is stable across a JSON round trip and repeated builds', () => {
    const cases = [written(twoTables), written({ ...twoTables, databaseKey: 1 })];
    for (const bytes of cases) {
      const parsed = parseAccess(bytes);
      const r = buildAccessFileReport(parsed, inputFor(bytes));
      const text = JSON.stringify(r);
      const back: unknown = JSON.parse(text);
      expect(back).toEqual(r);
      expect(JSON.stringify(back)).toBe(text);
      expect(JSON.stringify(buildAccessFileReport(parsed, inputFor(bytes)))).toBe(text);
    }
  });

  it('does not mutate the parse result', () => {
    const bytes = written(twoTables);
    const parsed = parseAccess(bytes);
    const before = JSON.stringify(parsed);
    buildAccessFileReport(parsed, inputFor(bytes));
    expect(JSON.stringify(parsed)).toBe(before);
  });

  it('keeps builder-authored text free of banned terms, exclamation marks and emoji', () => {
    const bytes = written(twoTables);
    expectTone(builderStrings(buildAccessFileReport(parseAccess(bytes), inputFor(bytes))));
    const enc = written({ ...twoTables, databaseKey: 1 });
    expectTone(builderStrings(buildAccessFileReport(parseAccess(enc), inputFor(enc))));
    const bad = { ok: true, value: null, warnings: [] } as unknown as ParseResult<AccessDatabase>;
    const defect = buildAccessFileReport(bad, input);
    expectTone([
      ...builderStrings(defect),
      ...defect.diagnostics.flatMap((d) => [d.message, d.expected]),
    ]);
  });

  it('keeps every diagnostic offset within [0, input length]', () => {
    const base = written(twoTables);
    const inputs = [
      base,
      written({ ...twoTables, databaseKey: 1 }),
      written({ ...twoTables, formatByte: 0x7f }),
      base.slice(0, 3 * 4096 + 100),
      base.slice(0, 20),
      new Uint8Array(0),
    ];
    for (const bytes of inputs) {
      const r = buildAccessFileReport(parseAccess(bytes), inputFor(bytes));
      for (const d of r.diagnostics) {
        expect(d.offset).toBeGreaterThanOrEqual(0);
        expect(d.offset).toBeLessThanOrEqual(bytes.length);
      }
    }
  });

  it('property: offsets stay in range for truncated writer files', () => {
    const base = written(twoTables);
    fc.assert(
      fc.property(fc.nat(base.length), (n) => {
        const bytes = base.slice(0, n);
        const r = buildAccessFileReport(parseAccess(bytes), inputFor(bytes));
        expect(Object.keys(r)).toEqual(KEY_ORDER);
        expect(r.summary.errorCount + r.summary.warningCount).toBe(r.diagnostics.length);
        for (const d of r.diagnostics) {
          expect(d.offset).toBeGreaterThanOrEqual(0);
          expect(d.offset).toBeLessThanOrEqual(bytes.length);
        }
      }),
      { numRuns: 25 },
    );
  });
});

describe('fileLevelDiagnostics', () => {
  it('returns the input order when no table claims anything', () => {
    const all = [diag('MDB_VERSION_UNKNOWN', 5), diag('MDB_TABLE_HIDDEN', 1)];
    expect(fileLevelDiagnostics(all, [table('A', [])])).toEqual(all);
  });

  it('does not match diagnostics that differ in any field', () => {
    const claimed = diag('MDB_TABLE_HIDDEN', 10, 'x');
    const other = diag('MDB_TABLE_HIDDEN', 10, 'y');
    expect(fileLevelDiagnostics([other], [table('A', [claimed])])).toEqual([other]);
  });
});
