// End-to-end tests of parseAccess for each Ace format byte (task 20.3, R1.3, R1.4). The
// header-level detection is covered in header.test.ts; these tests check that a full file with
// tables decodes under each format byte. Codes are compared as strings.
import { describe, expect, it } from 'vitest';
import { parseAccess, type AccessDatabase, type Diagnostic } from '../../src/access-parse.js';
import type { AccessCellSpec, AccessEngine, AccessTableSpec } from '../access-writer/model.js';
import { writeAccess } from '../access-writer/writer.js';

const PAGE = 4096;

function value(v: string | number | boolean): AccessCellSpec {
  return { kind: 'value', value: v } as const;
}

const CUSTOMERS: AccessTableSpec = {
  name: 'Customers',
  columns: [
    { name: 'id', type: 'LONGINT' },
    { name: 'name', type: 'TEXT', length: 20 },
    { name: 'active', type: 'BOOL' },
  ],
  rows: [
    { deleted: false, cells: [value(1), value('Ada'), value(true)] },
    { deleted: false, cells: [value(2), { kind: 'null' }, value(false)] },
    { deleted: true, cells: [value(3), value('Gone'), value(true)] },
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

function build(engine: AccessEngine, formatByte?: number): Uint8Array {
  const tables = [CUSTOMERS, ORDERS];
  const written = writeAccess(
    formatByte === undefined ? { engine, tables } : { engine, formatByte, tables },
  );
  expect(written.problems).toEqual([]);
  return written.bytes;
}

function open(bytes: Uint8Array): { db: AccessDatabase; warnings: Diagnostic[] } {
  const result = parseAccess(bytes);
  if (!result.ok) {
    expect.fail(`expected ok, got ${String(result.error.code)}`);
  }
  return { db: result.value, warnings: result.warnings };
}

function codes(ds: readonly Diagnostic[]): string[] {
  return ds.map((d) => String(d.code));
}

function table(db: AccessDatabase, name: string): AccessDatabase['tables'][number] {
  const found = db.tables.find((t) => t.name === name);
  if (found === undefined) {
    expect.fail(`no table named ${name}`);
  }
  return found;
}

function expectDecoded(db: AccessDatabase): void {
  expect(db.tables.map((t) => t.name)).toEqual(['Customers', 'Orders']);
  const customers = table(db, 'Customers');
  expect(customers.columns.map((c) => c.name)).toEqual(['id', 'name', 'active']);
  expect(customers.rows.map((r) => r.deleted)).toEqual([false, false, true]);
  expect(customers.rows.map((r) => r.values)).toEqual([
    [1, 'Ada', true],
    [2, null, false],
    [3, 'Gone', true],
  ]);
  const orders = table(db, 'Orders');
  expect(orders.rows.map((r) => r.values)).toEqual([
    [10, 1.5],
    [11, null],
  ]);
}

const ACE: [AccessEngine, number][] = [
  ['ACE_2007', 0x02],
  ['ACE_2010', 0x03],
  ['ACE_2016', 0x05],
  ['ACE_2019', 0x06],
];

describe.each(ACE)('parseAccess, %s file (format byte 0x0%i)', (engine, byte) => {
  const bytes = build(engine);
  const before = bytes.slice();
  const { db, warnings } = open(bytes);

  it('writes the expected format byte', () => {
    expect(bytes[0x14]).toBe(byte);
  });

  it('reports the engine, format byte and a 4096-byte page', () => {
    expect(db.version.engine).toBe(engine);
    expect(db.version.formatByte).toBe(byte);
    expect(db.pageSize).toBe(PAGE);
    expect(db.encrypted).toBe(false);
  });

  it('decodes tables, columns and rows', () => {
    expectDecoded(db);
  });

  it('raises no warnings', () => {
    expect(codes(warnings)).toEqual([]);
    for (const t of db.tables) {
      expect(codes(t.diagnostics)).toEqual([]);
    }
  });

  it('does not modify the input', () => {
    expect(bytes).toEqual(before);
  });
});

describe.each([0x04, 0x07])('parseAccess, unrecognized format byte 0x0%i', (byte) => {
  const { db, warnings } = open(build('JET4', byte));

  it('reports engine UNKNOWN with the byte found and a 4096-byte page', () => {
    expect(db.version.engine).toBe('UNKNOWN');
    expect(db.version.formatByte).toBe(byte);
    expect(db.pageSize).toBe(PAGE);
  });

  it('raises MDB_VERSION_UNKNOWN and nothing else', () => {
    expect(codes(warnings)).toEqual(['MDB_VERSION_UNKNOWN']);
  });

  it('still decodes tables and rows with the Jet4 layout', () => {
    expectDecoded(db);
  });
});
