import { describe, expect, it } from 'vitest';
import type { RowColumnPlan, RowFormat } from '../../src/access/rows.js';
import { decodeTable } from '../../src/access/rows.js';
import { makeSource } from '../../src/bytes/source.js';
import type { AccessRowSpec, AccessSpec } from '../access-writer/model.js';
import { writeAccess } from '../access-writer/writer.js';

const PAGE_SIZE = 4096;
/** TDEF page of the first user table: the writer puts MSysObjects on page 2, then this table. */
const TABLE_TDEF_PAGE = 3;
const HEADER: RowFormat = { engine: 'JET4', pageSize: PAGE_SIZE };

// One fixed LONGINT column, decoded as its raw four bytes.
const PLAN: RowColumnPlan[] = [
  {
    raw: {
      sourceType: 0x04,
      columnNumber: 0,
      flags: 0x01,
      variableTableIndex: 0,
      fixedDataOffset: 0,
      fixedLength: 4,
    },
    decode: (input) => ({
      value: input.data === null ? null : input.page.bytes.slice(input.data.start, input.data.end),
      diagnostics: [],
    }),
  },
];

function liveRow(id: number, deleted = false): AccessRowSpec {
  return { deleted, cells: [{ kind: 'value', value: id }] };
}

function emptyDeletedSlot(): AccessRowSpec {
  return { deleted: true, emptyDeletedOverflow: true, cells: [] };
}

function build(rows: AccessRowSpec[]): Uint8Array {
  const spec: AccessSpec = {
    engine: 'JET4',
    tables: [{ name: 'T', columns: [{ name: 'id', type: 'LONGINT' }], rows }],
  };
  return writeAccess(spec).bytes;
}

function dataPages(bytes: Uint8Array): number[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const pages: number[] = [];
  for (let p = 1; (p + 1) * PAGE_SIZE <= bytes.length; p++) {
    const at = p * PAGE_SIZE;
    if (bytes[at] === 0x01 && view.getUint32(at + 4, true) === TABLE_TDEF_PAGE) pages.push(p);
  }
  return pages;
}

describe('decodeTable, deleted slots with no recoverable bytes', () => {
  it('zero-length deleted overflow slot (Jackcess 0xC000): no row, not counted, one warning', () => {
    const bytes = build([liveRow(1), emptyDeletedSlot(), liveRow(2, true), emptyDeletedSlot()]);
    const pages = dataPages(bytes);
    expect(pages.length).toBeGreaterThan(0);
    const result = decodeTable(makeSource(bytes), HEADER, pages, PLAN);

    expect(result.rows).toHaveLength(2);
    expect(result.rows.filter((r) => r.deleted)).toHaveLength(1);
    const empties = result.diagnostics.filter((d) => d.code === 'MDB_DELETED_SLOT_EMPTY');
    expect(empties).toHaveLength(1);
    expect(empties[0]?.expected).toBe('a deleted record with recoverable bytes');
    expect(empties[0]?.found).toBe('2 empty deleted slots');
    const firstPage = pages[0] ?? 0;
    expect(empties[0]?.offset).toBeGreaterThanOrEqual(firstPage * PAGE_SIZE);
    expect(empties[0]?.offset).toBeLessThanOrEqual((firstPage + 1) * PAGE_SIZE);
    expect(result.diagnostics.some((d) => d.code === 'MDB_OVERFLOW_ROW_UNREADABLE')).toBe(false);
  });

  it('the code selector replaces the code only, offset, expected and found stay the same', () => {
    const bytes = build([liveRow(1), emptyDeletedSlot(), emptyDeletedSlot()]);
    const pages = dataPages(bytes);
    const source = makeSource(bytes);
    const byDefault = decodeTable(source, HEADER, pages, PLAN);
    const selected = decodeTable(
      source,
      HEADER,
      pages,
      PLAN,
      undefined,
      'MDB_CATALOG_DELETED_SLOT_EMPTY',
    );

    const before = byDefault.diagnostics.filter((d) => d.code === 'MDB_DELETED_SLOT_EMPTY');
    const after = selected.diagnostics.filter((d) => d.code === 'MDB_CATALOG_DELETED_SLOT_EMPTY');
    expect(before).toHaveLength(1);
    expect(after).toHaveLength(1);
    expect(selected.diagnostics.some((d) => d.code === 'MDB_DELETED_SLOT_EMPTY')).toBe(false);
    expect(after[0]?.offset).toBe(before[0]?.offset);
    expect(after[0]?.expected).toBe(before[0]?.expected);
    expect(after[0]?.found).toBe(before[0]?.found);
    expect(selected.rows).toEqual(byDefault.rows);
  });

  it('a table without empty deleted slots raises no MDB_DELETED_SLOT_EMPTY', () => {
    const bytes = build([liveRow(1), liveRow(2, true)]);
    const result = decodeTable(makeSource(bytes), HEADER, dataPages(bytes), PLAN);
    expect(result.rows).toHaveLength(2);
    expect(result.diagnostics.some((d) => d.code === 'MDB_DELETED_SLOT_EMPTY')).toBe(false);
  });

  it('non-deleted overflow slot with an unreadable pointer keeps MDB_OVERFLOW_ROW_UNREADABLE', () => {
    const bytes = build([{ deleted: false, overflow: true, cells: [{ kind: 'value', value: 7 }] }]);
    const pages = dataPages(bytes);
    const first = pages[0] ?? 0;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    // Slot 0 of the first page that holds the stub. Point it at page 0xFFFFFF, outside the file.
    const at = first * PAGE_SIZE;
    const start = view.getUint16(at + 14, true) & 0x1fff;
    view.setUint32(at + start, 0xffffff00, true);
    const result = decodeTable(makeSource(bytes), HEADER, [first], PLAN);

    expect(result.diagnostics.some((d) => d.code === 'MDB_OVERFLOW_ROW_UNREADABLE')).toBe(true);
    expect(result.diagnostics.some((d) => d.code === 'MDB_DELETED_SLOT_EMPTY')).toBe(false);
    expect(result.rows).toHaveLength(1);
  });
});
