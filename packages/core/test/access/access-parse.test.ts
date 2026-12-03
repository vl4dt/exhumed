// End-to-end tests of parseAccess on writer-built files (task 16.2). Codes are compared as
// strings. The tests use only Uint8Array and DataView, and read no files.
import { describe, expect, it } from 'vitest';
import { parseAccess, type AccessDatabase, type Diagnostic } from '../../src/access-parse.js';
import type { ParseResult } from '../../src/result.js';
import {
  type AccessCellSpec,
  type AccessEngine,
  type AccessSpec,
  type AccessTableSpec,
  type CatalogRowSpec,
} from '../access-writer/model.js';
import { writeAccess } from '../access-writer/writer.js';

const PAGE = 4096;
const SYSTEM = 0x80000000 | 0;
const HIDDEN = 0x08;
/** Jet4 and Ace TDEF layout: first column block, and the declared row count field. */
const COLUMN_BLOCK_START = 63;
const COLUMN_BLOCK_SIZE = 25;
const ROW_COUNT_OFFSET = 16;
const KEY_OFFSET = 0x3e;

const ENGINES: readonly AccessEngine[] = ['JET4', 'ACE_2007'];

function codes(ds: readonly Diagnostic[]): string[] {
  return ds.map((d) => String(d.code));
}

function build(spec: AccessSpec): Uint8Array {
  const written = writeAccess(spec);
  expect(written.problems).toEqual([]);
  return written.bytes;
}

function opened(bytes: Uint8Array): AccessDatabase & { warnings: Diagnostic[] } {
  const result = parseAccess(bytes);
  if (!result.ok) {
    expect.fail(`expected ok, got ${result.error.code}`);
  }
  return { ...result.value, warnings: result.warnings };
}

function failed(result: ParseResult<AccessDatabase>): Diagnostic {
  if (result.ok) {
    expect.fail('expected ok: false');
  }
  return result.error;
}

function tableNamed(db: AccessDatabase, name: string): AccessDatabase['tables'][number] {
  const found = db.tables.find((t) => t.name === name);
  if (found === undefined) {
    expect.fail(`no table named ${name}`);
  }
  return found;
}

function copyWith(bytes: Uint8Array, edit: (view: DataView, copy: Uint8Array) => void): Uint8Array {
  const copy = bytes.slice();
  edit(new DataView(copy.buffer, copy.byteOffset, copy.byteLength), copy);
  return copy;
}

function value(v: string | number | boolean): AccessCellSpec {
  return { kind: 'value', value: v } as const;
}

const utf16 = (s: string): Uint8Array => {
  const out = new Uint8Array(s.length * 2);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    out[2 * i] = c & 0xff;
    out[2 * i + 1] = c >>> 8;
  }
  return out;
};

const MIXED_COLUMNS: AccessTableSpec['columns'] = [
  { name: 'id', type: 'LONGINT' },
  { name: 'name', type: 'TEXT', length: 20 },
  { name: 'active', type: 'BOOL' },
  { name: 'notes', type: 'MEMO' },
  { name: 'scan', type: 'OLE' },
  { name: 'balance', type: 'MONEY' },
  { name: 'opened', type: 'DATETIME' },
];

const CUSTOMERS: AccessTableSpec = {
  name: 'Customers',
  columns: MIXED_COLUMNS,
  rows: [
    {
      deleted: false,
      cells: [
        value(1),
        value('Ada'),
        value(true),
        { kind: 'long', value: { form: 'inline', bytes: utf16('hi') } },
        { kind: 'long', value: { form: 'single', bytes: new Uint8Array([1, 2, 3]) } },
        value('12.5'),
        value(36526),
      ],
    },
    {
      deleted: false,
      cells: [
        value(2),
        { kind: 'null' },
        value(false),
        { kind: 'long', value: { form: 'single', bytes: utf16('a longer note') } },
        { kind: 'null' },
        value('0'),
        { kind: 'null' },
      ],
    },
    {
      deleted: true,
      cells: [
        value(3),
        value('Gone'),
        value(true),
        { kind: 'null' },
        { kind: 'null' },
        { kind: 'null' },
        { kind: 'null' },
      ],
    },
    {
      deleted: false,
      overflow: true,
      cells: [value(4), value('Unowned'), value(true)],
    },
    {
      deleted: false,
      overflow: true,
      overflowPlacement: 'owned-deleted',
      cells: [value(5), value('Owned'), value(false)],
    },
  ],
};

const ORDERS: AccessTableSpec = {
  name: 'Orders',
  columns: [
    { name: 'order_id', type: 'LONGINT' },
    { name: 'total', type: 'DOUBLE' },
  ],
  rows: [
    { deleted: false, cells: [value(10), value(1.5)] },
    { deleted: false, cells: [value(11), { kind: 'null' }] },
  ],
};

const ARCHIVE: AccessTableSpec = {
  name: 'Archive',
  columns: [{ name: 'ref', type: 'LONGINT' }],
  rows: [{ deleted: false, cells: [value(99)] }],
};

function skippedRows(): CatalogRowSpec[] {
  return [
    { id: 700, name: 'qryCustomers', type: 5, flags: 0 },
    { id: 701, name: 'Linked Access', type: 6, flags: 0 },
    { id: 702, name: 'Linked ODBC', type: 4, flags: 0 },
    { id: 703, name: 'MSysSomething', type: 1, flags: SYSTEM },
    { id: 704, name: 'Form1', type: 99, flags: 0 },
  ];
}

function multiTable(engine: AccessEngine): AccessSpec {
  return {
    engine,
    tables: [CUSTOMERS, ORDERS, ARCHIVE],
    catalog: [
      { tableIndex: 0, name: 'Customers', type: 1, flags: 0 },
      ...skippedRows(),
      { tableIndex: 1, name: 'Orders', type: 1, flags: 0 },
      { tableIndex: 2, name: 'Archive', type: 1, flags: HIDDEN },
    ],
  };
}

describe.each(ENGINES)('parseAccess, multi-table %s file', (engine) => {
  const bytes = build(multiTable(engine));
  const before = bytes.slice();
  const db = opened(bytes);

  it('reports version, page size, encoding and encryption', () => {
    expect(db.version.engine).toBe(engine);
    expect(db.version.formatByte).toBe(engine === 'JET4' ? 0x01 : 0x02);
    expect(db.version.subVersionByte).toBe(0);
    expect(db.pageSize).toBe(PAGE);
    expect(db.encoding).toEqual({ codepage: 1252, textEncoding: 'UCS2' });
    expect(db.encrypted).toBe(false);
  });

  it('lists skipped objects of each kind in catalog order, and no table for them', () => {
    expect(db.skippedObjects).toEqual([
      { name: 'Tables', type: 'OTHER' },
      { name: 'qryCustomers', type: 'QUERY' },
      { name: 'Linked Access', type: 'LINKED_TABLE' },
      { name: 'Linked ODBC', type: 'LINKED_ODBC_TABLE' },
      { name: 'MSysSomething', type: 'SYSTEM_TABLE' },
      { name: 'Form1', type: 'OTHER' },
    ]);
    expect(db.tables.map((t) => t.name)).toEqual(['Customers', 'Orders', 'Archive']);
  });

  it('returns mixed-type columns with source type, normalized type, length and nullable', () => {
    const t = tableNamed(db, 'Customers');
    expect(t.columns).toEqual(
      [
        { index: 0, name: 'id', sourceType: 0x04, type: 'integer', length: 4, decimals: 0 },
        { index: 1, name: 'name', sourceType: 0x0a, type: 'string', length: 20, decimals: 0 },
        { index: 2, name: 'active', sourceType: 0x01, type: 'boolean', length: 1, decimals: 0 },
        { index: 3, name: 'notes', sourceType: 0x0c, type: 'memo', length: 0, decimals: 0 },
        { index: 4, name: 'scan', sourceType: 0x0b, type: 'unknown', length: 0, decimals: 0 },
        { index: 5, name: 'balance', sourceType: 0x05, type: 'currency', length: 8, decimals: 0 },
        { index: 6, name: 'opened', sourceType: 0x08, type: 'datetime', length: 8, decimals: 0 },
      ].map((c) => ({ ...c, nullable: true })),
    );
  });

  it('returns rows in slot order with deleted flags, memo, OLE and both overflow placements', () => {
    const t = tableNamed(db, 'Customers');
    expect(t.rows.map((r) => r.deleted)).toEqual([false, false, true, false, false]);
    expect(t.rows[0]?.values).toEqual([
      1,
      'Ada',
      true,
      'hi',
      new Uint8Array([1, 2, 3]),
      '12.5000',
      '2000-01-01T00:00:00.000',
    ]);
    // null stays null, 0 stays "0.0000", and BOOL false comes from the null mask.
    expect(t.rows[1]?.values).toEqual([2, null, false, 'a longer note', null, '0.0000', null]);
    expect(t.rows[2]?.values[0]).toBe(3);
    expect(t.rows[2]?.values[1]).toBe('Gone');
    expect(t.rows[3]?.values.slice(0, 3)).toEqual([4, 'Unowned', true]);
    expect(t.rows[4]?.values.slice(0, 3)).toEqual([5, 'Owned', false]);
    expect(t.rows.every((r) => r.values.length === 7)).toBe(true);
  });

  it('counts declared and computed records, deleted rows included', () => {
    const t = tableNamed(db, 'Customers');
    expect(t.header).toEqual({ declared: { recordCount: 5 }, computed: { recordCount: 5 } });
    const o = tableNamed(db, 'Orders');
    expect(o.header).toEqual({ declared: { recordCount: 2 }, computed: { recordCount: 2 } });
    expect(o.rows.map((r) => r.values)).toEqual([
      [10, 1.5],
      [11, null],
    ]);
    expect(o.rows.every((r) => !r.deleted)).toBe(true);
  });

  it('raises MDB_TABLE_HIDDEN on the hidden table only, and still returns its rows', () => {
    const a = tableNamed(db, 'Archive');
    expect(codes(a.diagnostics)).toEqual(['MDB_TABLE_HIDDEN']);
    expect(a.rows.map((r) => r.values)).toEqual([[99]]);
    expect(a.columns.map((c) => c.name)).toEqual(['ref']);
    expect(tableNamed(db, 'Orders').diagnostics).toEqual([]);
  });

  it('puts every table diagnostic in the file warnings, in table order, and nothing else', () => {
    const fromTables = db.tables.flatMap((t) => t.diagnostics);
    expect(db.warnings).toEqual(fromTables);
    for (const d of db.warnings) {
      expect(d.offset).toBeGreaterThanOrEqual(0);
      expect(d.offset).toBeLessThanOrEqual(bytes.length);
    }
  });

  it('assigns each table the TDEF page of its catalog row', () => {
    const pages = db.tables.map((t) => t.tableDefPage);
    expect(new Set(pages).size).toBe(3);
    for (const p of pages) expect(p).toBeGreaterThan(2);
  });

  it('does not modify the input and returns equal results on a second run', () => {
    expect(bytes).toEqual(before);
    const again = opened(bytes);
    expect(again).toEqual(db);
  });
});

describe('parseAccess, plan-time column diagnostics', () => {
  const spec: AccessSpec = {
    engine: 'JET4',
    tables: [
      {
        name: 'Wide',
        columns: [
          { name: 'a', type: 'LONGINT' },
          { name: 'b', type: 'LONGINT' },
          { name: 'c', type: 'LONGINT' },
        ],
        rows: [{ deleted: false, cells: [value(1), value(2), value(3)] }],
      },
    ],
  };
  const clean = build(spec);
  const tdefPage = tableNamed(opened(clean), 'Wide').tableDefPage;
  const blockAt = (i: number): number =>
    tdefPage * PAGE + COLUMN_BLOCK_START + i * COLUMN_BLOCK_SIZE;

  it('reports MDB_COLUMN_TYPE_UNSUPPORTED and _UNKNOWN once each, at the column block', () => {
    const bytes = copyWith(clean, (_v, copy) => {
      copy[blockAt(1)] = 0x13;
      copy[blockAt(2)] = 0x46;
    });
    const db = opened(bytes);
    const t = tableNamed(db, 'Wide');
    expect(codes(t.diagnostics)).toEqual([
      'MDB_COLUMN_TYPE_UNSUPPORTED',
      'MDB_COLUMN_TYPE_UNKNOWN',
    ]);
    expect(t.diagnostics.map((d) => d.offset)).toEqual([blockAt(1), blockAt(2)]);
    expect(t.columns.map((c) => [c.sourceType, c.type])).toEqual([
      [0x04, 'integer'],
      [0x13, 'unknown'],
      [0x46, 'unknown'],
    ]);
    expect(t.rows).toHaveLength(1);
    expect(t.rows[0]?.values[0]).toBe(1);
    expect(codes(db.warnings)).toEqual(codes(t.diagnostics));
  });

  it('reports a column of unsupported type once even when the table has no rows', () => {
    const empty = build({
      engine: 'JET4',
      tables: [{ name: 'Wide', columns: [{ name: 'a', type: 'LONGINT' }], rows: [] }],
    });
    const page = tableNamed(opened(empty), 'Wide').tableDefPage;
    const bytes = copyWith(empty, (_v, copy) => {
      copy[page * PAGE + COLUMN_BLOCK_START] = 0x14;
    });
    const t = tableNamed(opened(bytes), 'Wide');
    expect(codes(t.diagnostics)).toEqual(['MDB_COLUMN_TYPE_UNSUPPORTED']);
    expect(t.diagnostics[0]?.offset).toBe(page * PAGE + COLUMN_BLOCK_START);
    expect(t.rows).toEqual([]);
  });
});

describe('parseAccess, declared row count', () => {
  it('raises MDB_RECORD_COUNT_MISMATCH with both numbers and keeps the rows the buffer holds', () => {
    const clean = build({ engine: 'JET4', tables: [ORDERS] });
    const page = tableNamed(opened(clean), 'Orders').tableDefPage;
    const bytes = copyWith(clean, (v) => {
      v.setUint32(page * PAGE + ROW_COUNT_OFFSET, 9, true);
    });
    const t = tableNamed(opened(bytes), 'Orders');
    expect(t.rows).toHaveLength(2);
    expect(t.header).toEqual({ declared: { recordCount: 9 }, computed: { recordCount: 2 } });
    expect(t.diagnostics).toHaveLength(1);
    const d = t.diagnostics[0];
    expect(String(d?.code)).toBe('MDB_RECORD_COUNT_MISMATCH');
    expect(d?.offset).toBe(page * PAGE + ROW_COUNT_OFFSET);
    expect(d?.expected).toBe('2');
    expect(d?.found).toBe('9');
  });
});

describe('parseAccess, an unreadable table', () => {
  const bytes = build({ engine: 'JET4', tables: [ORDERS, ARCHIVE] });
  const first = opened(bytes);
  const broken = tableNamed(first, 'Orders');
  const damaged = copyWith(bytes, (_v, copy) => {
    copy.fill(0, broken.tableDefPage * PAGE, broken.tableDefPage * PAGE + 64);
  });

  it('keeps the table with no columns and no rows, and returns the other tables', () => {
    const db = opened(damaged);
    expect(db.tables.map((t) => t.name)).toEqual(['Orders', 'Archive']);
    const o = tableNamed(db, 'Orders');
    expect(o.columns).toEqual([]);
    expect(o.rows).toEqual([]);
    expect(o.header).toEqual({ declared: { recordCount: 0 }, computed: { recordCount: 0 } });
    expect(o.tableDefPage).toBe(broken.tableDefPage);
    expect(o.diagnostics.length).toBeGreaterThan(0);
    for (const d of o.diagnostics) {
      expect(String(d.code).startsWith('MDB_')).toBe(true);
      expect(d.offset).toBeGreaterThanOrEqual(0);
      expect(d.offset).toBeLessThanOrEqual(damaged.length);
    }
    expect(tableNamed(db, 'Archive')).toEqual(tableNamed(first, 'Archive'));
    expect(db.warnings).toEqual(db.tables.flatMap((t) => t.diagnostics));
  });
});

describe('parseAccess, files that cannot be read', () => {
  it('refuses a file with a database key (MDB_DATABASE_ENCRYPTED) and returns no tables', () => {
    for (const engine of ENGINES) {
      const bytes = build({ engine, databaseKey: 0x12345678, tables: [ORDERS] });
      const result = parseAccess(bytes);
      expect(result.ok).toBe(false);
      const error = failed(result);
      expect(String(error.code)).toBe('MDB_DATABASE_ENCRYPTED');
      expect(error.offset).toBe(KEY_OFFSET);
    }
  });

  it('refuses an ACE file with an office-encryption descriptor', () => {
    const bytes = build({
      engine: 'ACE_2010',
      officeEncryptionDescriptorLength: 32,
      tables: [ORDERS],
    });
    const result = parseAccess(bytes);
    expect(String(failed(result).code)).toBe('MDB_DATABASE_ENCRYPTED');
  });

  it('returns ok: false when the system catalog page is unreadable', () => {
    const bytes = build({ engine: 'JET4', tables: [ORDERS] });
    const damaged = copyWith(bytes, (_v, copy) => {
      copy.fill(0, 2 * PAGE, 3 * PAGE);
    });
    const result = parseAccess(damaged);
    expect(String(failed(result).code)).toBe('MDB_SYSTEM_CATALOG_UNREADABLE');
    expect(failed(result).offset).toBeLessThanOrEqual(damaged.length);
  });

  it('returns ok: false for a file that stops before the catalog page', () => {
    const bytes = build({ engine: 'JET4', tables: [ORDERS] });
    const result = parseAccess(bytes.slice(0, 2 * PAGE));
    expect(result.ok).toBe(false);
    expect(String(failed(result).code).startsWith('MDB_')).toBe(true);
  });

  it('returns ok: false MDB_HEADER_TRUNCATED for zero bytes', () => {
    const result = parseAccess(new Uint8Array(0));
    expect(String(failed(result).code)).toBe('MDB_HEADER_TRUNCATED');
    expect(failed(result).offset).toBe(0);
    expect(result.warnings).toEqual([]);
  });

  it('returns ok: false MDB_HEADER_TRUNCATED for one byte', () => {
    const result = parseAccess(new Uint8Array([0]));
    const error = failed(result);
    expect(String(error.code)).toBe('MDB_HEADER_TRUNCATED');
    expect(error.offset).toBeGreaterThanOrEqual(0);
    expect(error.offset).toBeLessThanOrEqual(1);
  });
});
