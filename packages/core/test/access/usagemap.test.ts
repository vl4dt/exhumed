import { describe, expect, it } from 'vitest';
import type { DatabaseHeader } from '../../src/access/header.js';
import {
  iterateTablePages,
  readUsageMap,
  type UsageMapPointer,
} from '../../src/access/usagemap.js';
import { makeSource } from '../../src/bytes/source.js';
import { writeAccess } from '../access-writer/writer.js';

const UNREADABLE = 'MDB_USAGE_MAP_UNREADABLE';

function headerFor(pageSize: 2048 | 4096): DatabaseHeader {
  return {
    engine: pageSize === 2048 ? 'JET3' : 'JET4',
    formatByte: pageSize === 2048 ? 0 : 1,
    subVersionByte: 0,
    pageSize,
    databaseKey: 0,
    codepage: 1252,
    officeEncryptionDescriptorLength: null,
  };
}

const H4 = headerFor(4096);
const H3 = headerFor(2048);

/** A page of the given type holding `rows`, row 0 at the end of the page. Jet3 or Jet4 layout. */
function rowPage(
  pageSize: 2048 | 4096,
  type: number,
  tdefPage: number,
  rows: Uint8Array[],
): Uint8Array {
  const jet3 = pageSize === 2048;
  const page = new Uint8Array(pageSize);
  const view = new DataView(page.buffer);
  page[0] = type;
  page[1] = 0x01;
  view.setUint32(4, tdefPage, true);
  view.setUint16(jet3 ? 8 : 12, rows.length, true);
  let end: number = pageSize;
  rows.forEach((row, i) => {
    const start = end - row.length;
    page.set(row, start);
    view.setUint16((jet3 ? 10 : 14) + i * 2, start, true);
    end = start;
  });
  return page;
}

/** A page holding only a type byte and a tdef_pg value at +4. */
function plainPage(pageSize: number, type: number, tdefPage = 0): Uint8Array {
  const page = new Uint8Array(pageSize);
  page[0] = type;
  new DataView(page.buffer).setUint32(4, tdefPage, true);
  return page;
}

function inlineRow(startPage: number, bitmap: number[], total = 64): Uint8Array {
  const row = new Uint8Array(total);
  new DataView(row.buffer).setUint32(1, startPage, true);
  row.set(bitmap, 5);
  return row;
}

function referenceRow(slots: number[], total = 64): Uint8Array {
  const row = new Uint8Array(total);
  row[0] = 0x01;
  const view = new DataView(row.buffer);
  slots.forEach((n, i) => view.setUint32(1 + i * 4, n, true));
  return row;
}

function bitmapPage(pageSize: number, bits: number[], type = 0x05): Uint8Array {
  const page = plainPage(pageSize, type);
  for (const bit of bits) {
    page[4 + (bit >> 3)] = (page[4 + (bit >> 3)] ?? 0) | (1 << (bit & 7));
  }
  return page;
}

/** Concatenates pages by number. Missing numbers below the highest are zero-filled. */
function file(pageSize: number, pages: Record<number, Uint8Array>, extra = 0): Uint8Array {
  const highest = Math.max(...Object.keys(pages).map(Number));
  const out = new Uint8Array((highest + 1) * pageSize + extra);
  for (const [n, bytes] of Object.entries(pages)) out.set(bytes, Number(n) * pageSize);
  return out;
}

const codes = (r: { diagnostics: { code: string }[] }): string[] =>
  r.diagnostics.map((d) => String(d.code));

const at = (pageNumber: number, rowNumber = 0): UsageMapPointer => ({ pageNumber, rowNumber });

describe('readUsageMap, type 0 inline', () => {
  it('lists the pages of the set bits, least significant bit first', () => {
    const bytes = file(4096, {
      1: rowPage(4096, 0x01, 0, [inlineRow(10, [0b0000_0101, 0b0000_0100])]),
      20: plainPage(4096, 0x01),
    });
    const r = readUsageMap(makeSource(bytes), H4, at(1));
    expect(r.readable).toBe(true);
    expect(r.diagnostics).toEqual([]);
    expect(r.pageNumbers).toEqual([10, 12, 20]);
  });

  it('uses an unaligned start page as stored', () => {
    const bytes = file(4096, {
      1: rowPage(4096, 0x01, 0, [inlineRow(5, [0b0000_0011])]),
      7: plainPage(4096, 0x01),
    });
    const r = readUsageMap(makeSource(bytes), H4, at(1));
    expect(r.pageNumbers).toEqual([5, 6]);
  });

  it('reads a row other than row 0', () => {
    const bytes = file(4096, {
      1: rowPage(4096, 0x01, 0, [inlineRow(0, [0xff]), inlineRow(3, [0b0000_0010])]),
      4: plainPage(4096, 0x01),
    });
    const r = readUsageMap(makeSource(bytes), H4, at(1, 1));
    expect(r.pageNumbers).toEqual([4]);
  });

  it('reads a map on a type 0x02 page', () => {
    const bytes = file(4096, {
      2: rowPage(4096, 0x02, 0, [inlineRow(2, [0b0000_0001])]),
    });
    expect(readUsageMap(makeSource(bytes), H4, at(2)).pageNumbers).toEqual([2]);
  });

  it('reads an empty bitmap as no pages without a diagnostic', () => {
    const bytes = file(4096, { 1: rowPage(4096, 0x01, 0, [inlineRow(0, [])]) });
    const r = readUsageMap(makeSource(bytes), H4, at(1));
    expect(r.readable).toBe(true);
    expect(r.pageNumbers).toEqual([]);
    expect(r.diagnostics).toEqual([]);
  });

  it('drops bits beyond the file with one aggregated warning and keeps the rest', () => {
    // File has pages 0..3. Bits name pages 2, 3, 12 and 21.
    const bytes = file(4096, {
      1: rowPage(4096, 0x01, 0, [inlineRow(2, [0b0000_0011, 0b0000_0100, 0b0000_1000])]),
      3: plainPage(4096, 0x01),
    });
    const r = readUsageMap(makeSource(bytes), H4, at(1));
    expect(r.readable).toBe(true);
    expect(r.pageNumbers).toEqual([2, 3]);
    expect(codes(r)).toEqual([UNREADABLE]);
    const d = r.diagnostics[0];
    expect(d?.found).toContain('2 pages beyond the file');
    expect(d?.found).toContain('page 12');
    expect(d?.offset).toBeGreaterThanOrEqual(0);
    expect(d?.offset).toBeLessThanOrEqual(bytes.length);
  });

  it('counts a cut-short final page as inside the file', () => {
    const bytes = file(4096, { 1: rowPage(4096, 0x01, 0, [inlineRow(1, [0b0000_0111])]) }, 100);
    // Pages 0, 1 full and page 2 partial.
    const r = readUsageMap(makeSource(bytes), H4, at(1));
    expect(r.pageNumbers).toEqual([1, 2]);
    expect(codes(r)).toEqual([UNREADABLE]);
  });
});

describe('readUsageMap, type 1 reference', () => {
  it('reads two reference pages, slot k covering page group k', () => {
    // Jet3: 16352 pages per slot. Page 16352 + 1 is the second bit of group 1.
    const perSlot = (2048 - 4) * 8;
    const total = perSlot + 3;
    const pages: Record<number, Uint8Array> = {
      1: rowPage(2048, 0x01, 0, [referenceRow([2, 3])]),
      2: bitmapPage(2048, [5, 7, 9]),
      3: bitmapPage(2048, [0, 1]),
      [total - 1]: plainPage(2048, 0x01),
    };
    const r = readUsageMap(makeSource(file(2048, pages)), H3, at(1));
    expect(r.readable).toBe(true);
    expect(r.diagnostics).toEqual([]);
    expect(r.pageNumbers).toEqual([5, 7, 9, perSlot, perSlot + 1]);
  });

  it('skips a zero slot and still places later slots in their own group', () => {
    const perSlot = (2048 - 4) * 8;
    const pages: Record<number, Uint8Array> = {
      1: rowPage(2048, 0x01, 0, [referenceRow([0, 2])]),
      2: bitmapPage(2048, [4]),
      [perSlot + 4]: plainPage(2048, 0x01),
    };
    const r = readUsageMap(makeSource(file(2048, pages)), H3, at(1));
    expect(r.readable).toBe(true);
    expect(r.pageNumbers).toEqual([perSlot + 4]);
    expect(r.diagnostics).toEqual([]);
  });

  it('drops group bits beyond the file and warns once across both slots', () => {
    const bytes = file(4096, {
      1: rowPage(4096, 0x01, 0, [referenceRow([2, 3])]),
      2: bitmapPage(4096, [1, 2]),
      3: bitmapPage(4096, [0, 8]),
    });
    const r = readUsageMap(makeSource(bytes), H4, at(1));
    expect(r.readable).toBe(true);
    expect(r.pageNumbers).toEqual([1, 2]);
    expect(codes(r)).toEqual([UNREADABLE]);
    const perSlot = (4096 - 4) * 8;
    expect(r.diagnostics[0]?.found).toContain('2 pages beyond the file');
    expect(r.diagnostics[0]?.found).toContain(`page ${perSlot}`);
  });

  it('is unreadable when a bitmap page lies outside the file', () => {
    const bytes = file(4096, { 1: rowPage(4096, 0x01, 0, [referenceRow([50])]) });
    const r = readUsageMap(makeSource(bytes), H4, at(1));
    expect(r.readable).toBe(false);
    expect(r.pageNumbers).toEqual([]);
    expect(codes(r)).toEqual([UNREADABLE]);
  });

  it('is unreadable when a bitmap page has the wrong page type', () => {
    const bytes = file(4096, {
      1: rowPage(4096, 0x01, 0, [referenceRow([2])]),
      2: bitmapPage(4096, [1], 0x01),
    });
    const r = readUsageMap(makeSource(bytes), H4, at(1));
    expect(r.readable).toBe(false);
    expect(r.diagnostics[0]?.expected).toContain('0x05');
  });

  it('is unreadable when the bitmap page is cut short', () => {
    const bytes = file(4096, { 1: rowPage(4096, 0x01, 0, [referenceRow([2])]) }, 0);
    const withShort = new Uint8Array(2 * 4096 + 300);
    withShort.set(bytes);
    withShort.set(bitmapPage(4096, [1]).subarray(0, 300), 2 * 4096);
    const r = readUsageMap(makeSource(withShort), H4, at(1));
    expect(r.readable).toBe(false);
    expect(codes(r)).toEqual([UNREADABLE]);
  });
});

describe('readUsageMap, unreadable maps', () => {
  it('rejects an unknown map type byte', () => {
    const row = inlineRow(0, [0xff]);
    row[0] = 0x07;
    const bytes = file(4096, { 1: rowPage(4096, 0x01, 0, [row]) });
    const r = readUsageMap(makeSource(bytes), H4, at(1));
    expect(r.readable).toBe(false);
    expect(r.pageNumbers).toEqual([]);
    expect(codes(r)).toEqual([UNREADABLE]);
  });

  it('rejects a map page number outside the file', () => {
    const bytes = file(4096, { 1: rowPage(4096, 0x01, 0, [inlineRow(0, [1])]) });
    const r = readUsageMap(makeSource(bytes), H4, at(40));
    expect(r.readable).toBe(false);
    expect(r.diagnostics[0]?.offset).toBeLessThanOrEqual(bytes.length);
  });

  it('rejects page 0 as a map page', () => {
    const bytes = file(4096, { 1: plainPage(4096, 0x01) });
    expect(readUsageMap(makeSource(bytes), H4, at(0)).readable).toBe(false);
  });

  it('rejects a map on a page of the wrong type', () => {
    const bytes = file(4096, { 1: rowPage(4096, 0x03, 0, [inlineRow(0, [1])]) });
    const r = readUsageMap(makeSource(bytes), H4, at(1));
    expect(r.readable).toBe(false);
    expect(codes(r)).toEqual([UNREADABLE]);
  });

  it('rejects a row number the page does not hold', () => {
    const bytes = file(4096, { 1: rowPage(4096, 0x01, 0, [inlineRow(0, [1])]) });
    expect(readUsageMap(makeSource(bytes), H4, at(1, 5)).readable).toBe(false);
  });

  it('rejects an inline row shorter than its fixed prefix', () => {
    const bytes = file(4096, { 1: rowPage(4096, 0x01, 0, [new Uint8Array(3)]) });
    expect(readUsageMap(makeSource(bytes), H4, at(1)).readable).toBe(false);
  });

  it('rejects an empty buffer', () => {
    const r = readUsageMap(makeSource(new Uint8Array(0)), H4, at(1));
    expect(r.readable).toBe(false);
    expect(codes(r)).toEqual([UNREADABLE]);
  });
});

describe('iterateTablePages', () => {
  it('returns a readable map unchanged, without scanning', () => {
    const bytes = file(4096, {
      1: rowPage(4096, 0x01, 0, [inlineRow(4, [0b0000_0001])]),
      3: plainPage(4096, 0x02),
      4: plainPage(4096, 0x01, 3),
      5: plainPage(4096, 0x01, 3),
    });
    const r = iterateTablePages(makeSource(bytes), H4, 3, at(1));
    expect(r.readable).toBe(true);
    expect(r.pageNumbers).toEqual([4]);
    expect(r.diagnostics).toEqual([]);
  });

  it('falls back to data pages whose tdef_pg matches, with the unreadable code', () => {
    const bytes = file(4096, {
      1: rowPage(4096, 0x01, 0, [inlineRow(0, [1])]),
      2: plainPage(4096, 0x02),
      3: plainPage(4096, 0x01, 2),
      4: plainPage(4096, 0x01, 9),
      5: plainPage(4096, 0x05, 2),
      6: plainPage(4096, 0x01, 2),
      7: plainPage(4096, 0x02, 2),
      8: plainPage(4096, 0x01, 2),
    });
    const unreadable = at(30);
    const r = iterateTablePages(makeSource(bytes), H4, 2, unreadable);
    expect(r.readable).toBe(true);
    expect(r.pageNumbers).toEqual([3, 6, 8]);
    expect(codes(r)).toEqual([UNREADABLE]);
  });

  it('scans after a reference map with a bad bitmap page', () => {
    const bytes = file(4096, {
      1: rowPage(4096, 0x01, 0, [referenceRow([2])]),
      2: bitmapPage(4096, [3], 0x01),
      3: plainPage(4096, 0x01, 4),
      4: plainPage(4096, 0x02),
    });
    const r = iterateTablePages(makeSource(bytes), H4, 4, at(1));
    expect(r.pageNumbers).toEqual([3]);
    expect(codes(r)).toEqual([UNREADABLE]);
  });

  it('ignores a cut-short final page too small to hold tdef_pg', () => {
    // A cut-short final page too small to hold tdef_pg is not a match.
    const full = file(4096, { 1: plainPage(4096, 0x01, 0) });
    const withStub = new Uint8Array(full.length + 2);
    withStub.set(full);
    withStub[full.length] = 0x01;
    const r = iterateTablePages(makeSource(withStub), H4, 0, at(30));
    expect(r.pageNumbers).toEqual([1]);
  });

  it('returns no pages and one diagnostic when nothing matches', () => {
    const bytes = file(4096, { 1: plainPage(4096, 0x01, 8) });
    const r = iterateTablePages(makeSource(bytes), H4, 2, at(30));
    expect(r.readable).toBe(true);
    expect(r.pageNumbers).toEqual([]);
    expect(codes(r)).toEqual([UNREADABLE]);
  });
});

describe('writer fixtures', () => {
  const column = { name: 'N', type: 'LONGINT' as const };

  function ownedPointer(): UsageMapPointer {
    // Page 1 holds row 0 global, row 1 global free, rows 2 and 3 for MSysObjects, then the
    // first table's owned-pages map at row 4.
    return { pageNumber: 1, rowNumber: 4 };
  }

  function tdefPageOf(bytes: Uint8Array): number {
    for (let p = 3; p * 4096 < bytes.length; p++) {
      if (bytes[p * 4096] === 0x02) return p;
    }
    return -1;
  }

  function dataPagesOwnedBy(bytes: Uint8Array, tdef: number): number[] {
    const out: number[] = [];
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let p = 0; (p + 1) * 4096 <= bytes.length; p++) {
      if (bytes[p * 4096] === 0x01 && view.getUint32(p * 4096 + 4, true) === tdef) out.push(p);
    }
    return out;
  }

  it('reads a type 0 map the writer produced and agrees with the tdef_pg scan', () => {
    const { bytes } = writeAccess({
      engine: 'ACE_2010',
      tables: [
        {
          name: 'T',
          columns: [column],
          rows: [0, 1, 2, 3, 4, 5].map((n) => ({
            deleted: false,
            cells: [{ kind: 'value' as const, value: n }],
          })),
          dataPageCount: 3,
        },
      ],
    });
    const tdef = tdefPageOf(bytes);
    const expected = dataPagesOwnedBy(bytes, tdef);
    expect(expected).toHaveLength(3);
    const src = makeSource(bytes);
    const header = headerFor(4096);
    const r = readUsageMap(src, header, ownedPointer());
    expect(r.readable).toBe(true);
    expect(r.diagnostics).toEqual([]);
    expect(expected.every((p) => r.pageNumbers.includes(p))).toBe(true);
    expect(iterateTablePages(src, header, tdef, ownedPointer()).pageNumbers).toEqual(r.pageNumbers);
  });

  it('reads a type 1 map for a table of more than 472 pages', () => {
    const { bytes } = writeAccess({
      engine: 'ACE_2010',
      tables: [
        {
          name: 'T',
          columns: [column],
          rows: Array.from({ length: 480 }, (_, n) => ({
            deleted: false,
            cells: [{ kind: 'value' as const, value: n }],
          })),
          dataPageCount: 480,
        },
      ],
    });
    const tdef = tdefPageOf(bytes);
    const expected = dataPagesOwnedBy(bytes, tdef);
    expect(expected).toHaveLength(480);
    const header = headerFor(4096);
    const pointer = ownedPointer();
    const page1 = bytes.subarray(4096, 8192);
    const rowStart = new DataView(page1.buffer, page1.byteOffset).getUint16(14 + 4 * 2, true);
    expect(page1[rowStart]).toBe(0x01);
    const src = makeSource(bytes);
    const r = readUsageMap(src, header, pointer);
    expect(r.readable).toBe(true);
    expect(r.diagnostics).toEqual([]);
    expect(expected.every((p) => r.pageNumbers.includes(p))).toBe(true);
    expect([...r.pageNumbers].sort((a, b) => a - b)).toEqual(r.pageNumbers);
    expect(iterateTablePages(src, header, tdef, pointer).pageNumbers).toEqual(r.pageNumbers);
  });
});
