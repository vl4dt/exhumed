// Unit tests for the Jet3 byte layouts (task 18.4). Each test is named after the quirk it pins.
// Files come from the test writer (engine 'JET3'). Where a layout has to be damaged or checked
// byte for byte, the test reads or edits the written bytes directly. Codes are compared as
// strings. Only Uint8Array and DataView are used, and no file is read.
import { describe, expect, it } from 'vitest';
import { parseAccess, type AccessDatabase, type Diagnostic } from '../../src/access-parse.js';
import { parseDatabaseDefinitionPage, type DatabaseHeader } from '../../src/access/header.js';
import { tdefLayoutFor } from '../../src/access/tdef.js';
import { readUsageMap } from '../../src/access/usagemap.js';
import { makeSource } from '../../src/bytes/source.js';
import type { AccessCellSpec, AccessRowSpec, AccessTableSpec } from '../access-writer/model.js';
import { HEADER_MASK, writeAccess } from '../access-writer/writer.js';

const PAGE = 2048;
const TDEF_HEADER = 43;
const COLUMN_BLOCK = 18;
const REAL_INDEX_ENTRY = 8;
const CODEPAGE_FIELD = 0x3c;
const MASKED_START = 0x18;

// ---- Helpers ---------------------------------------------------------------------------------

function codes(ds: readonly Diagnostic[]): string[] {
  return ds.map((d) => String(d.code));
}

function build(spec: Parameters<typeof writeAccess>[0]): Uint8Array {
  const written = writeAccess(spec);
  expect(written.problems).toEqual([]);
  return written.bytes;
}

function opened(bytes: Uint8Array): AccessDatabase & { warnings: Diagnostic[] } {
  const result = parseAccess(bytes);
  if (!result.ok) expect.fail(`expected ok, got ${String(result.error.code)}`);
  return { ...result.value, warnings: result.warnings };
}

function tableNamed(db: AccessDatabase, name: string): AccessDatabase['tables'][number] {
  const found = db.tables.find((t) => t.name === name);
  if (found === undefined) expect.fail(`no table named ${name}`);
  return found;
}

function viewOf(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function u16(bytes: Uint8Array, at: number): number {
  return viewOf(bytes).getUint16(at, true);
}

function u32(bytes: Uint8Array, at: number): number {
  return viewOf(bytes).getUint32(at, true);
}

function edit(bytes: Uint8Array, change: (view: DataView, copy: Uint8Array) => void): Uint8Array {
  const copy = bytes.slice();
  change(viewOf(copy), copy);
  return copy;
}

/** Data pages whose owner pointer (offset 4) names `tdefPage`, in file order. */
function dataPagesOf(bytes: Uint8Array, tdefPage: number): number[] {
  const out: number[] = [];
  for (let p = 0; (p + 1) * PAGE <= bytes.length; p++) {
    if (bytes[p * PAGE] === 0x01 && u32(bytes, p * PAGE + 4) === tdefPage) out.push(p);
  }
  return out;
}

/** Pages carrying the ASCII tag LVAL at offset 4, in file order. */
function lvalPages(bytes: Uint8Array): number[] {
  const out: number[] = [];
  for (let p = 0; (p + 1) * PAGE <= bytes.length; p++) {
    const at = p * PAGE;
    if (
      bytes[at] === 0x01 &&
      bytes[at + 4] === 0x4c &&
      bytes[at + 5] === 0x56 &&
      bytes[at + 6] === 0x41 &&
      bytes[at + 7] === 0x4c
    ) {
      out.push(p);
    }
  }
  return out;
}

/** Bytes of row `n` of a page, using the Jet3 offset table at 10. Row 0 ends at the page end. */
function rowOf(bytes: Uint8Array, page: number, n: number): Uint8Array {
  const base = page * PAGE;
  const start = u16(bytes, base + 10 + 2 * n) & 0x1fff;
  const end = n === 0 ? PAGE : u16(bytes, base + 10 + 2 * (n - 1)) & 0x1fff;
  return bytes.subarray(base + start, base + end);
}

function headerOf(bytes: Uint8Array): DatabaseHeader {
  const result = parseDatabaseDefinitionPage(makeSource(bytes));
  if (!result.ok) expect.fail(`expected a header, got ${String(result.error.code)}`);
  return result.value;
}

/** Rewrites the masked codepage field at 0x3C of a Jet3 page 0. */
function withCodepage(bytes: Uint8Array, codepage: number): Uint8Array {
  return edit(bytes, (_view, copy) => {
    copy[CODEPAGE_FIELD] = (codepage & 0xff) ^ (HEADER_MASK[CODEPAGE_FIELD - MASKED_START] ?? 0);
    copy[CODEPAGE_FIELD + 1] =
      (codepage >>> 8) ^ (HEADER_MASK[CODEPAGE_FIELD + 1 - MASKED_START] ?? 0);
  });
}

function value(v: string | number | boolean): AccessCellSpec {
  return { kind: 'value', value: v };
}

function plainRow(...cells: AccessCellSpec[]): AccessRowSpec {
  return { deleted: false, cells };
}

const LETTERS = 'abcdefghijklmnopqrstuvwxyz';

// ---- TDEF ------------------------------------------------------------------------------------

describe('Jet3 TDEF layout', () => {
  const table: AccessTableSpec = {
    name: 'Parts',
    columns: [
      { name: 'id', type: 'LONGINT' },
      { name: 'qty', type: 'INT' },
      { name: 'label', type: 'TEXT', length: 30 },
      { name: 'note', type: 'MEMO' },
    ],
    rows: [plainRow(value(1), value(2), value('bolt'), { kind: 'null' })],
  };
  const bytes = build({ engine: 'JET3', tables: [table] });
  const db = opened(bytes);
  const tdef = tableNamed(db, 'Parts').tableDefPage * PAGE;

  it('uses the Jet3 header offsets and sizes', () => {
    const layout = tdefLayoutFor('JET3');
    expect(layout).toMatchObject({
      rowCount: 12,
      tableType: 20,
      numCols: 25,
      numRealIndexes: 31,
      indexDefBlock: 43,
      indexEntrySize: 8,
      columnBlockSize: 18,
      nameLengthSize: 1,
      columnFlags: 13,
      columnFixedOffset: 14,
      columnLength: 16,
    });
  });

  it('writes the column count at 25 and 18-byte column blocks from 43', () => {
    expect(u16(bytes, tdef + 25)).toBe(4);
    const types = [0, 1, 2, 3].map((i) => bytes[tdef + TDEF_HEADER + COLUMN_BLOCK * i]);
    expect(types).toEqual([0x04, 0x03, 0x0a, 0x0c]);
  });

  it('reads the fixed offset at block offset 14 and the length at block offset 16', () => {
    const block = (i: number): number => tdef + TDEF_HEADER + COLUMN_BLOCK * i;
    expect(u16(bytes, block(0) + 14)).toBe(0);
    expect(u16(bytes, block(0) + 16)).toBe(4);
    expect(u16(bytes, block(1) + 14)).toBe(4);
    expect(u16(bytes, block(1) + 16)).toBe(2);
    expect(u16(bytes, block(2) + 16)).toBe(30);
    expect((bytes[block(0) + 13] ?? 0) & 0x01).toBe(1);
    expect((bytes[block(2) + 13] ?? 0) & 0x01).toBe(0);
    expect(u16(bytes, block(2) + 3)).toBe(0);
    expect(u16(bytes, block(3) + 3)).toBe(1);
    expect(tableNamed(db, 'Parts').columns).toEqual(
      [
        { index: 0, name: 'id', sourceType: 0x04, type: 'integer', length: 4, decimals: 0 },
        { index: 1, name: 'qty', sourceType: 0x03, type: 'integer', length: 2, decimals: 0 },
        { index: 2, name: 'label', sourceType: 0x0a, type: 'string', length: 30, decimals: 0 },
        { index: 3, name: 'note', sourceType: 0x0c, type: 'memo', length: 0, decimals: 0 },
      ].map((c) => ({ ...c, nullable: true })),
    );
  });

  it('prefixes each column name with one length byte after the blocks', () => {
    let at = tdef + TDEF_HEADER + COLUMN_BLOCK * 4;
    const seen: string[] = [];
    for (const expected of ['id', 'qty', 'label', 'note']) {
      expect(bytes[at]).toBe(expected.length);
      seen.push(String.fromCharCode(...bytes.subarray(at + 1, at + 1 + expected.length)));
      at += 1 + expected.length;
    }
    expect(seen).toEqual(['id', 'qty', 'label', 'note']);
  });

  it('skips 8-byte real-index entries before the column blocks', () => {
    const indexed = build({
      engine: 'JET3',
      tables: [{ ...table, name: 'Indexed', realIndexCount: 2 }],
    });
    const parsed = opened(indexed);
    const t = tableNamed(parsed, 'Indexed');
    const at = t.tableDefPage * PAGE;
    expect(u32(indexed, at + 31)).toBe(2);
    expect(indexed[at + TDEF_HEADER + 2 * REAL_INDEX_ENTRY]).toBe(0x04);
    expect(t.columns.map((c) => c.name)).toEqual(['id', 'qty', 'label', 'note']);
    expect(t.rows.map((r) => r.values)).toEqual([[1, 2, 'bolt', null]]);
    expect(codes(t.diagnostics)).toEqual([]);
  });
});

// ---- Owned-pages pointer and usage maps ------------------------------------------------------

describe('Jet3 owned-pages pointer at TDEF offset 35', () => {
  const rows = [1, 2, 3, 4, 5, 6].map((n) => plainRow(value(n), value(`row ${n}`)));
  const bytes = build({
    engine: 'JET3',
    tables: [
      {
        name: 'Pages',
        columns: [
          { name: 'n', type: 'LONGINT' },
          { name: 'text', type: 'TEXT', length: 20 },
        ],
        rows,
        dataPageCount: 3,
      },
    ],
  });
  const db = opened(bytes);
  const tdefPage = tableNamed(db, 'Pages').tableDefPage;
  const tdef = tdefPage * PAGE;

  it('names a usage-map row that lists the table data pages', () => {
    const pointer = u32(bytes, tdef + 35);
    const map = readUsageMap(makeSource(bytes), headerOf(bytes), {
      rowNumber: pointer & 0xff,
      pageNumber: pointer >>> 8,
    });
    expect(map.readable).toBe(true);
    expect(map.diagnostics).toEqual([]);
    expect(map.pageNumbers).toEqual(dataPagesOf(bytes, tdefPage));
    expect(map.pageNumbers).toHaveLength(3);
  });

  it('reads the pointer from offset 35 and not from the free-pages pointer at 39', () => {
    const swapped = edit(bytes, (view) => view.setUint32(tdef + 35, u32(bytes, tdef + 39), true));
    const t = tableNamed(opened(swapped), 'Pages');
    expect(t.rows).toEqual([]);
  });

  it('falls back to a page scan when the pointer at 35 is zero', () => {
    const zeroed = edit(bytes, (view) => view.setUint32(tdef + 35, 0, true));
    const t = tableNamed(opened(zeroed), 'Pages');
    expect(codes(t.diagnostics)).toEqual(['MDB_USAGE_MAP_UNREADABLE']);
    expect(t.rows.map((r) => r.values[0])).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('reads a 128-byte inline usage map row', () => {
    const pointer = u32(bytes, tdef + 35);
    const page = (pointer >>> 8) * PAGE;
    const slot = u16(bytes, page + 10 + 2 * (pointer & 0xff)) & 0x1fff;
    const end =
      (pointer & 0xff) === 0 ? PAGE : u16(bytes, page + 10 + 2 * ((pointer & 0xff) - 1)) & 0x1fff;
    expect(end - slot).toBe(128);
    expect(bytes[page + slot]).toBe(0x00);
  });

  it('reads a reference usage map when the owned pages span more than 984 pages', () => {
    const wide = build({
      engine: 'JET3',
      tables: [
        {
          name: 'Wide',
          columns: [{ name: 'n', type: 'LONGINT' }],
          rows: [plainRow(value(7)), plainRow(value(8))],
          dataPageCount: 1000,
        },
      ],
    });
    const t = tableNamed(opened(wide), 'Wide');
    const at = t.tableDefPage * PAGE;
    const pointer = u32(wide, at + 35);
    const page = (pointer >>> 8) * PAGE;
    const slot = u16(wide, page + 10 + 2 * (pointer & 0xff)) & 0x1fff;
    expect(wide[page + slot]).toBe(0x01);
    const map = readUsageMap(makeSource(wide), headerOf(wide), {
      rowNumber: pointer & 0xff,
      pageNumber: pointer >>> 8,
    });
    expect(map.pageNumbers).toEqual(dataPagesOf(wide, t.tableDefPage));
    expect(map.pageNumbers).toHaveLength(1000);
    expect(t.rows.map((r) => r.values[0])).toEqual([7, 8]);
  });
});

// ---- Data pages and the row column count -----------------------------------------------------

describe('Jet3 data page and row header', () => {
  const bytes = build({
    engine: 'JET3',
    tables: [
      {
        name: 'Ledger',
        columns: [
          { name: 'n', type: 'LONGINT' },
          { name: 'text', type: 'TEXT', length: 20 },
        ],
        rows: [
          plainRow(value(1), value('one')),
          plainRow(value(2), value('two')),
          { deleted: true, cells: [value(3), value('three')] },
        ],
      },
    ],
  });
  const db = opened(bytes);
  const tdefPage = tableNamed(db, 'Ledger').tableDefPage;
  const page = dataPagesOf(bytes, tdefPage)[0] ?? -1;
  const base = page * PAGE;

  it('keeps the row count at offset 8 and starts the offset table at 10', () => {
    expect(page).toBeGreaterThan(0);
    expect(u16(bytes, base + 8)).toBe(3);
    // Row 0 sits at the page end, so its offset is the largest of the three.
    const starts = [0, 1, 2].map((n) => u16(bytes, base + 10 + 2 * n) & 0x1fff);
    expect(starts[0]).toBeGreaterThan(starts[1] ?? 0);
    expect(starts[1]).toBeGreaterThan(starts[2] ?? 0);
    expect(u16(bytes, base + 10 + 2 * 2) & 0x8000).toBe(0x8000);
  });

  it('stops after the row count at offset 8 when the field is lowered', () => {
    const cut = edit(bytes, (view) => view.setUint16(base + 8, 2, true));
    const t = tableNamed(opened(cut), 'Ledger');
    expect(t.rows.map((r) => r.values)).toEqual([
      [1, 'one'],
      [2, 'two'],
    ]);
  });

  it('reads the entry for row 1 at offset 12 of the page', () => {
    const flagged = edit(bytes, (view) =>
      view.setUint16(base + 12, u16(bytes, base + 12) | 0x8000, true),
    );
    const t = tableNamed(opened(flagged), 'Ledger');
    expect(t.rows.map((r) => r.deleted)).toEqual([false, true, true]);
    expect(t.rows.map((r) => r.values[1])).toEqual(['one', 'two', 'three']);
  });

  it('reads deleted rows from the 0x8000 flag of the Jet3 slot', () => {
    expect(db.tables.find((t) => t.name === 'Ledger')?.rows.map((r) => r.deleted)).toEqual([
      false,
      false,
      true,
    ]);
  });

  it('stores the column count in one byte at the row start', () => {
    expect(rowOf(bytes, page, 0)[0]).toBe(2);
    expect(rowOf(bytes, page, 1)[0]).toBe(2);
  });

  it('reads a row written before a column was added, with a one-byte column count of 1', () => {
    const old = build({
      engine: 'JET3',
      tables: [
        {
          name: 'Grown',
          columns: [
            { name: 'n', type: 'LONGINT' },
            { name: 'later', type: 'LONGINT' },
          ],
          rows: [{ deleted: false, declaredColumnCount: 1, cells: [value(5), value(9)] }],
        },
      ],
    });
    const t = tableNamed(opened(old), 'Grown');
    const row = rowOf(old, dataPagesOf(old, t.tableDefPage)[0] ?? -1, 0);
    expect(row[0]).toBe(1);
    expect(t.rows.map((r) => r.values)).toEqual([[5, null]]);
    expect(codes(t.diagnostics)).toEqual([]);
  });
});

// ---- Variable offsets and the jump table -----------------------------------------------------

describe('Jet3 variable-offset bytes and jump table', () => {
  const textTable = (length: number): AccessTableSpec => ({
    name: 'Rows',
    columns: [
      { name: 'id', type: 'LONGINT' },
      { name: 'txt', type: 'TEXT', length: 255 },
    ],
    rows: [plainRow(value(7), value('x'.repeat(length)))],
  });

  function firstRow(spec: AccessTableSpec): {
    row: Uint8Array;
    values: unknown[][];
    diagnostics: Diagnostic[];
  } {
    const bytes = build({ engine: 'JET3', tables: [spec] });
    const t = tableNamed(opened(bytes), spec.name);
    const page = dataPagesOf(bytes, t.tableDefPage)[0] ?? -1;
    return {
      row: rowOf(bytes, page, 0),
      values: t.rows.map((r) => r.values),
      diagnostics: t.diagnostics,
    };
  }

  it('row under 256 bytes: one-byte offsets, no jump table', () => {
    const { row, values, diagnostics } = firstRow(textTable(10));
    // count, fixed(4), text(10), then offsets of column 0 and the end, count, mask.
    expect(row.length).toBe(19);
    expect(Array.from(row.subarray(15))).toEqual([15, 5, 1, 3]);
    expect(values).toEqual([[7, 'x'.repeat(10)]]);
    expect(diagnostics).toEqual([]);
  });

  it('row of exactly 255 and exactly 256 bytes: no jump table yet', () => {
    const a = firstRow(textTable(246));
    expect(a.row.length).toBe(255);
    expect(Array.from(a.row.subarray(251))).toEqual([251 & 0xff, 5, 1, 3]);
    expect(a.values).toEqual([[7, 'x'.repeat(246)]]);

    const b = firstRow(textTable(247));
    expect(b.row.length).toBe(256);
    expect(Array.from(b.row.subarray(252))).toEqual([252, 5, 1, 3]);
    expect(b.values).toEqual([[7, 'x'.repeat(247)]]);
  });

  it('dummy jump: a 257-byte-plus row whose data ends before offset 256 still decodes', () => {
    // 248 text bytes: data ends at 253, the row is 258 bytes, and the single jump entry is a
    // placeholder pointing past the last offset.
    const { row, values, diagnostics } = firstRow(textTable(248));
    expect(row.length).toBe(258);
    expect(Array.from(row.subarray(253))).toEqual([253, 5, 1, 1, 3]);
    expect(values).toEqual([[7, 'x'.repeat(248)]]);
    expect(diagnostics).toEqual([]);
  });

  it('dummy jump at the last data end below 256 (255 text-area bytes)', () => {
    // 250 text bytes: data ends at 255, the last position before a real jump is needed.
    const { row, values } = firstRow(textTable(250));
    expect(row.length).toBe(260);
    expect(Array.from(row.subarray(255))).toEqual([255, 5, 1, 1, 3]);
    expect(values).toEqual([[7, 'x'.repeat(250)]]);
  });

  it('real jump: data ending exactly at offset 256 adds 256 to the end-of-data entry', () => {
    // 251 text bytes: data ends at 256, stored as 0 with the jump entry 1 raising it by 256.
    const { row, values, diagnostics } = firstRow(textTable(251));
    expect(row.length).toBe(261);
    expect(Array.from(row.subarray(256))).toEqual([0, 5, 1, 1, 3]);
    expect(values).toEqual([[7, 'x'.repeat(251)]]);
    expect(diagnostics).toEqual([]);
  });

  it('real jump inside a column: a second column starting past offset 255', () => {
    const spec: AccessTableSpec = {
      name: 'Split',
      columns: [
        { name: 'a', type: 'TEXT', length: 255 },
        { name: 'b', type: 'TEXT', length: 255 },
      ],
      rows: [plainRow(value('A'.repeat(255)), value('B'.repeat(100)))],
    };
    const { row, values, diagnostics } = firstRow(spec);
    // data: count(1) + 255 + 100 = 356; offsets 1, 256, 356 are stored as 1, 0, 100.
    expect(row.length).toBe(356 + 3 + 1 + 1 + 1);
    // Bytes from 356: offsets (end, col 1, col 0), jump, count, mask.
    expect(Array.from(row.subarray(356))).toEqual([356 & 0xff, 256 & 0xff, 1, 1, 2, 3]);
    expect(values).toEqual([['A'.repeat(255), 'B'.repeat(100)]]);
    expect(diagnostics).toEqual([]);
  });

  it('several jumps: six 255-byte columns keep each value in its own column', () => {
    const names = ['a', 'b', 'c', 'd', 'e', 'f'];
    const cells = names.map((_, i) => value((LETTERS[i] ?? 'z').repeat(255)));
    const spec: AccessTableSpec = {
      name: 'Wide',
      columns: names.map((name) => ({ name, type: 'TEXT' as const, length: 255 })),
      rows: [plainRow(...cells)],
    };
    const { row, values, diagnostics } = firstRow(spec);
    expect(row.length).toBeGreaterThan(1536);
    expect(values).toEqual([names.map((_, i) => (LETTERS[i] ?? 'z').repeat(255))]);
    expect(diagnostics).toEqual([]);
  });

  it('null and empty variable columns across a jump keep the other columns aligned', () => {
    const spec: AccessTableSpec = {
      name: 'Gaps',
      columns: [
        { name: 'a', type: 'TEXT', length: 255 },
        { name: 'b', type: 'TEXT', length: 255 },
        { name: 'c', type: 'TEXT', length: 255 },
        { name: 'd', type: 'TEXT', length: 255 },
      ],
      rows: [plainRow(value('p'.repeat(255)), { kind: 'null' }, value('q'.repeat(255)), value(''))],
    };
    const { values, diagnostics } = firstRow(spec);
    expect(values).toEqual([['p'.repeat(255), null, 'q'.repeat(255), '']]);
    expect(diagnostics).toEqual([]);
  });
});

// ---- Long values -----------------------------------------------------------------------------

describe('Jet3 Lval pages', () => {
  const CAFE_437 = Uint8Array.from([0x43, 0x61, 0x66, 0x82]);
  const memoTable = (cell: AccessCellSpec): AccessTableSpec => ({
    name: 'Memos',
    columns: [
      { name: 'n', type: 'LONGINT' },
      { name: 'memo', type: 'MEMO' },
    ],
    rows: [plainRow(value(1), cell)],
  });

  it('single-row memo: row count at 8, offset table at 10, text decoded through CP437', () => {
    const bytes = build({
      engine: 'JET3',
      codepage: 437,
      tables: [memoTable({ kind: 'long', value: { form: 'single', bytes: CAFE_437 } })],
    });
    const pages = lvalPages(bytes);
    expect(pages).toHaveLength(1);
    const base = (pages[0] ?? 0) * PAGE;
    expect(u16(bytes, base + 8)).toBe(1);
    expect(u16(bytes, base + 10)).toBe(PAGE - CAFE_437.length);
    expect(Array.from(rowOf(bytes, pages[0] ?? 0, 0))).toEqual(Array.from(CAFE_437));
    const t = tableNamed(opened(bytes), 'Memos');
    expect(t.rows.map((r) => r.values)).toEqual([[1, 'Café']]);
    expect(codes(t.diagnostics)).toEqual([]);
  });

  it('chained memo: two rows on one page are read through the offset table at 10 and 12', () => {
    const bytes = build({
      engine: 'JET3',
      codepage: 437,
      tables: [
        memoTable({
          kind: 'long',
          value: { form: 'chained', bytes: CAFE_437, chunkSizes: [2, 2] },
        }),
      ],
    });
    const pages = lvalPages(bytes);
    expect(pages).toHaveLength(1);
    const page = pages[0] ?? 0;
    const base = page * PAGE;
    expect(u16(bytes, base + 8)).toBe(2);
    // Each row is a 4-byte next pointer then two content bytes.
    expect(rowOf(bytes, page, 0)).toHaveLength(6);
    expect(rowOf(bytes, page, 1)).toHaveLength(6);
    expect(u32(bytes, base + PAGE - 6)).toBe(((page << 8) | 1) >>> 0);
    expect(u32(bytes, base + PAGE - 12)).toBe(0);
    const t = tableNamed(opened(bytes), 'Memos');
    expect(t.rows.map((r) => r.values)).toEqual([[1, 'Café']]);
  });

  it('inline memo: content follows the 12-byte header inside the row', () => {
    const bytes = build({
      engine: 'JET3',
      codepage: 437,
      tables: [memoTable({ kind: 'long', value: { form: 'inline', bytes: CAFE_437 } })],
    });
    expect(lvalPages(bytes)).toEqual([]);
    const t = tableNamed(opened(bytes), 'Memos');
    expect(t.rows.map((r) => r.values)).toEqual([[1, 'Café']]);
  });

  it('Lval row count at 8 of zero leaves the memo unresolved with MDB_LONG_VALUE_TRUNCATED', () => {
    const bytes = build({
      engine: 'JET3',
      codepage: 437,
      tables: [memoTable({ kind: 'long', value: { form: 'single', bytes: CAFE_437 } })],
    });
    const page = lvalPages(bytes)[0] ?? 0;
    const zeroed = edit(bytes, (view) => view.setUint16(page * PAGE + 8, 0, true));
    const t = tableNamed(opened(zeroed), 'Memos');
    expect(codes(t.diagnostics)).toContain('MDB_LONG_VALUE_TRUNCATED');
    expect(t.rows).toHaveLength(1);
    expect(t.rows[0]?.values[0]).toBe(1);
  });
});

// ---- Codepages -------------------------------------------------------------------------------

describe('Jet3 codepage-encoded names and text', () => {
  const samples: readonly [number, string, string][] = [
    [437, 'CP437', 'Café ñ'],
    [850, 'CP850', 'Café ñ'],
    [852, 'CP852', 'Łódź'],
    [866, 'CP866', 'Жук'],
    [1252, 'CP1252', 'Café ñ'],
  ];

  function codepageFile(codepage: number, sample: string): Uint8Array {
    return build({
      engine: 'JET3',
      codepage,
      tables: [
        {
          name: `T ${sample}`,
          columns: [
            { name: `c ${sample}`, type: 'TEXT', length: 40 },
            { name: 'n', type: 'LONGINT' },
          ],
          rows: [plainRow(value(sample), value(1))],
        },
      ],
      catalog: [
        { tableIndex: 0, name: `T ${sample}`, type: 1, flags: 0 },
        { id: 900, name: `Q ${sample}`, type: 5, flags: 0 },
      ],
    });
  }

  it.each(samples)('codepage %i reports textEncoding %s', (codepage, name, sample) => {
    const db = opened(codepageFile(codepage, sample));
    expect(db.pageSize).toBe(PAGE);
    expect(db.encoding).toEqual({ codepage, textEncoding: name });
  });

  it.each(samples)(
    'codepage %i decodes table, column, query and text bytes as %s',
    (codepage, _name, sample) => {
      const db = opened(codepageFile(codepage, sample));
      expect(db.tables.map((t) => t.name)).toEqual([`T ${sample}`]);
      expect(db.skippedObjects).toContainEqual({ name: `Q ${sample}`, type: 'QUERY' });
      const t = tableNamed(db, `T ${sample}`);
      expect(t.columns.map((c) => c.name)).toEqual([`c ${sample}`, 'n']);
      expect(t.rows.map((r) => r.values)).toEqual([[sample, 1]]);
      expect(codes(db.warnings)).toEqual([]);
    },
  );

  it('one name byte of 0x82 is stored per accented letter, not a UCS-2 pair', () => {
    const bytes = codepageFile(437, 'é');
    const db = opened(bytes);
    const t = tableNamed(db, 'T é');
    const at = t.tableDefPage * PAGE + TDEF_HEADER + COLUMN_BLOCK * 2;
    expect(bytes[at]).toBe('c é'.length);
    expect(Array.from(bytes.subarray(at + 1, at + 1 + 3))).toEqual([0x63, 0x20, 0x82]);
  });

  it('the same bytes read under another codepage change the text, not the structure', () => {
    // 0xE9 is é in CP1252 and Θ in CP437.
    const bytes = codepageFile(1252, 'é');
    const db = opened(withCodepage(bytes, 437));
    expect(db.encoding).toEqual({ codepage: 437, textEncoding: 'CP437' });
    const t = tableNamed(db, 'T \u0398');
    expect(t.rows.map((r) => r.values)).toEqual([['\u0398', 1]]);
  });

  describe('a codepage outside the supported set', () => {
    const spec = {
      engine: 'JET3' as const,
      tables: [
        {
          name: 'First',
          columns: [
            { name: 'a', type: 'TEXT' as const, length: 20 },
            { name: 'm', type: 'MEMO' as const },
          ],
          rows: [1, 2, 3].map((n) =>
            plainRow(value(`a${n}`), {
              kind: 'long',
              value: { form: 'inline', bytes: Uint8Array.from([0x6d, 0x30 + n]) },
            }),
          ),
        },
        {
          name: 'Second',
          columns: [{ name: 'b', type: 'TEXT' as const, length: 20 }],
          rows: [plainRow(value('b1')), plainRow(value('b2'))],
        },
      ],
    };
    const bytes = withCodepage(build(spec), 932);

    it('raises MDB_CODEPAGE_UNSUPPORTED exactly once at open and falls back to CP1252', () => {
      const db = opened(bytes);
      expect(db.encoding).toEqual({ codepage: 932, textEncoding: 'CP1252' });
      const unsupported = db.warnings.filter((d) => String(d.code) === 'MDB_CODEPAGE_UNSUPPORTED');
      expect(unsupported).toHaveLength(1);
      expect(unsupported[0]?.offset).toBe(CODEPAGE_FIELD);
      expect(unsupported[0]?.found).toBe('932');
    });

    it('keeps reading every table and raises the code on no table', () => {
      const db = opened(bytes);
      expect(db.tables.map((t) => t.name)).toEqual(['First', 'Second']);
      expect(tableNamed(db, 'First').rows.map((r) => r.values)).toEqual([
        ['a1', 'm1'],
        ['a2', 'm2'],
        ['a3', 'm3'],
      ]);
      expect(tableNamed(db, 'Second').rows.map((r) => r.values)).toEqual([['b1'], ['b2']]);
      for (const t of db.tables) expect(codes(t.diagnostics)).toEqual([]);
    });

    it('raises nothing for a supported codepage', () => {
      const db = opened(build({ ...spec, codepage: 437 }));
      expect(codes(db.warnings)).toEqual([]);
    });
  });
});

// ---- Catalog ---------------------------------------------------------------------------------

describe('Jet3 catalog', () => {
  it('lists tables, skipped objects and a hidden table from a 2048-byte MSysObjects', () => {
    const bytes = build({
      engine: 'JET3',
      tables: [
        {
          name: 'Visible',
          columns: [{ name: 'n', type: 'LONGINT' }],
          rows: [plainRow(value(1))],
        },
        {
          name: 'Tucked',
          columns: [{ name: 'n', type: 'LONGINT' }],
          rows: [plainRow(value(2))],
        },
      ],
      catalog: [
        { tableIndex: 0, name: 'Visible', type: 1, flags: 0 },
        { id: 800, name: 'qryAll', type: 5, flags: 0 },
        { id: 801, name: 'MSysAces', type: 1, flags: 0x80000000 | 0 },
        { tableIndex: 1, name: 'Tucked', type: 1, flags: 0x08 },
      ],
    });
    const db = opened(bytes);
    expect(db.version.engine).toBe('JET3');
    expect(db.tables.map((t) => t.name)).toEqual(['Visible', 'Tucked']);
    expect(db.skippedObjects).toEqual([
      { name: 'Tables', type: 'OTHER' },
      { name: 'qryAll', type: 'QUERY' },
      { name: 'MSysAces', type: 'SYSTEM_TABLE' },
    ]);
    expect(codes(tableNamed(db, 'Tucked').diagnostics)).toEqual(['MDB_TABLE_HIDDEN']);
    expect(tableNamed(db, 'Tucked').rows.map((r) => r.values)).toEqual([[2]]);
    expect(codes(tableNamed(db, 'Visible').diagnostics)).toEqual([]);
  });
});
