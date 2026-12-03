import { makeDiag } from '../bytes/diag.js';
import { readU32LE } from '../bytes/read.js';
import type { Source } from '../bytes/source.js';
import { makeSource } from '../bytes/source.js';
import type { DiagnosticCode } from '../codes.js';
import type { Diagnostic } from '../result.js';
import type { DatabaseHeader } from './header.js';
import { pageAt, pageType } from './page.js';
import { readRowSlot } from './rows.js';

// Page usage maps (R4.4, R4.7): which pages a table owns. A map is a row addressed by a row
// pointer (row number byte, then a 3-byte page number). Its first byte is the map type.
//
// Type 0x00, inline: u32 start page at +1, bitmap at +5 to the end of the row. Bit k of the
// bitmap, least significant bit first within each byte, is page `startPage + k`.
// Type 0x01, reference: u32 page numbers at +1, at most (rowLength - 1) / 4 of them. Each names a
// page of type 0x05 whose bitmap starts at offset 4. Slot i covers pages
// [i * (pageSize - 4) * 8, (i + 1) * (pageSize - 4) * 8). A slot of 0 is absent.
// The start page is used as stored. No alignment is assumed (R4.7).

/**
 * Codes this module raises, listed here because codes.ts does not register them yet:
 *   MDB_USAGE_MAP_UNREADABLE
 * Registered in codes.ts by task 22.1.
 */
type UsageMapCode = 'MDB_USAGE_MAP_UNREADABLE';

// Same temporary bridge as header.ts. Remove the cast once task 22.1 registers the code above.
function code(c: UsageMapCode): DiagnosticCode {
  return c as string as DiagnosticCode;
}

const MAP_TYPE_INLINE = 0x00;
const MAP_TYPE_REFERENCE = 0x01;
const PAGE_TYPE_DATA = 0x01;
const PAGE_TYPE_TDEF = 0x02;
const PAGE_TYPE_USAGE_BITMAP = 0x05;
/** Offset of the bitmap in a type-0x05 page. Both engines. */
const BITMAP_PAGE_DATA_OFFSET = 4;
/** Offset of `tdef_pg` in a Data_Page. Both engines. */
const DATA_PAGE_TDEF_OFFSET = 4;
/** Inline map: offset of the start page and of the bitmap, relative to the row start. */
const INLINE_START_PAGE_OFFSET = 1;
const INLINE_BITMAP_OFFSET = 5;
/** Reference map: offset of the first page number, relative to the row start. */
const REFERENCE_POINTERS_OFFSET = 1;

export interface UsageMapPointer {
  readonly rowNumber: number;
  readonly pageNumber: number;
}

export interface UsageMapResult {
  /** Page numbers the map names, ascending, each inside the file. */
  pageNumbers: number[];
  diagnostics: Diagnostic[];
  /**
   * False when the map could not be read and `pageNumbers` is empty. `iterateTablePages` then
   * scans the file instead. An unreadable map carries `MDB_USAGE_MAP_UNREADABLE`.
   */
  readable: boolean;
}

/** Number of pages the file holds, counting a cut-short final page. */
function filePageCount(src: Source, pageSize: number): number {
  return Math.ceil(src.length / pageSize);
}

function unreadable(
  src: Source,
  header: DatabaseHeader,
  pointer: UsageMapPointer,
  expected: string,
  found: string,
): UsageMapResult {
  const at = pointer.pageNumber * header.pageSize;
  return {
    pageNumbers: [],
    readable: false,
    diagnostics: [
      makeDiag(
        src,
        code('MDB_USAGE_MAP_UNREADABLE'),
        Number.isSafeInteger(at) ? at : 0,
        expected,
        `${found} (usage map at page ${pointer.pageNumber} row ${pointer.rowNumber})`,
      ),
    ],
  };
}

/** Collects the pages named by the set bits of `bytes`. Bits past the file are counted, not kept. */
class PageCollector {
  readonly pages: number[] = [];
  outside = 0;
  firstOutside = -1;
  constructor(private readonly pageCount: number) {}

  /** Adds the bits of `bytes`, where bit k is page `base + k`. Ascending in, ascending out. */
  addBitmap(bytes: Uint8Array, base: number): void {
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i] ?? 0;
      if (b === 0) continue;
      for (let bit = 0; bit < 8; bit++) {
        if ((b & (1 << bit)) === 0) continue;
        const page = base + i * 8 + bit;
        if (page < this.pageCount) {
          this.pages.push(page);
        } else {
          if (this.outside === 0) this.firstOutside = page;
          this.outside++;
        }
      }
    }
  }
}

/**
 * Reads one usage map and returns the page numbers it names. Pages beyond the end of the file are
 * dropped with one warning. A map whose row, type byte, or bitmap pages cannot be read returns
 * `readable: false`, `MDB_USAGE_MAP_UNREADABLE`, and no pages. Never throws.
 */
export function readUsageMap(
  src: Source,
  header: DatabaseHeader,
  mapRowPointer: UsageMapPointer,
): UsageMapResult {
  const { pageSize } = header;
  const fail = (expected: string, found: string): UsageMapResult =>
    unreadable(src, header, mapRowPointer, expected, found);

  const page = pageAt(src, pageSize, mapRowPointer.pageNumber);
  if (mapRowPointer.pageNumber <= 0 || page === null) {
    return fail('a usage map row on a page inside the file', 'a page outside the file');
  }
  const kind = pageType(page);
  if (kind !== PAGE_TYPE_DATA && kind !== PAGE_TYPE_TDEF) {
    return fail('a usage map row on a page of type 0x01 or 0x02', `page type ${kind}`);
  }
  const slot = readRowSlot(src, page, header, mapRowPointer.rowNumber);
  if (!slot.ok || slot.value.range === null || slot.value.overflow) {
    return fail('a usage map row inside its page', 'a row that is missing or outside its page');
  }
  const { start, end } = slot.value.range;
  const rowLength = end - start;
  const local = makeSource(page.bytes);
  const mapType = rowLength >= 1 ? (page.bytes[start] ?? -1) : -1;
  const pageCount = filePageCount(src, pageSize);
  const collector = new PageCollector(pageCount);

  if (mapType === MAP_TYPE_INLINE) {
    if (rowLength < INLINE_BITMAP_OFFSET) {
      return fail('an inline usage map of at least 5 bytes', `${rowLength} bytes`);
    }
    const startPage = readU32LE(
      local,
      start + INLINE_START_PAGE_OFFSET,
      code('MDB_USAGE_MAP_UNREADABLE'),
    );
    if (!startPage.ok) return fail('an inline map start page', `${rowLength} bytes`);
    collector.addBitmap(page.bytes.subarray(start + INLINE_BITMAP_OFFSET, end), startPage.value);
  } else if (mapType === MAP_TYPE_REFERENCE) {
    const slots = Math.floor((rowLength - 1) / 4);
    const pagesPerSlot = (pageSize - BITMAP_PAGE_DATA_OFFSET) * 8;
    for (let i = 0; i < slots; i++) {
      const pointer = readU32LE(
        local,
        start + REFERENCE_POINTERS_OFFSET + i * 4,
        code('MDB_USAGE_MAP_UNREADABLE'),
      );
      if (!pointer.ok) return fail('a bitmap page number', `${rowLength} bytes`);
      if (pointer.value === 0) continue;
      const bitmapPage = pageAt(src, pageSize, pointer.value);
      if (bitmapPage === null) {
        return fail(
          `bitmap page ${pointer.value} inside the file`,
          `a file of ${filePageCount(src, pageSize)} pages`,
        );
      }
      if (pageType(bitmapPage) !== PAGE_TYPE_USAGE_BITMAP) {
        return fail(
          `bitmap page ${pointer.value} with page type 0x05`,
          `page type ${pageType(bitmapPage)}`,
        );
      }
      if (bitmapPage.bytes.length < pageSize) {
        return fail(
          `bitmap page ${pointer.value} of ${pageSize} bytes`,
          `${bitmapPage.bytes.length} bytes`,
        );
      }
      collector.addBitmap(bitmapPage.bytes.subarray(BITMAP_PAGE_DATA_OFFSET), i * pagesPerSlot);
    }
  } else {
    return fail('a usage map type of 0x00 or 0x01', `type byte ${mapType}`);
  }

  const diagnostics: Diagnostic[] = [];
  if (collector.outside > 0) {
    diagnostics.push(
      makeDiag(
        src,
        code('MDB_USAGE_MAP_UNREADABLE'),
        page.offsetInFile + start,
        `every page in the usage map inside the file of ${pageCount} pages`,
        `${collector.outside} pages beyond the file, the first being page ${collector.firstOutside}; they were not read`,
      ),
    );
  }
  return { pageNumbers: collector.pages, diagnostics, readable: true };
}

/**
 * Scans every page of the file for a Data_Page whose `tdef_pg` equals `tdefPageNumber`. The loop
 * is bounded by the file's page count.
 */
function scanForDataPages(src: Source, header: DatabaseHeader, tdefPageNumber: number): number[] {
  const { pageSize } = header;
  const pages: number[] = [];
  const count = filePageCount(src, pageSize);
  for (let p = 0; p < count; p++) {
    const at = p * pageSize;
    if (src.bytes[at] !== PAGE_TYPE_DATA) continue;
    const owner = readU32LE(src, at + DATA_PAGE_TDEF_OFFSET, code('MDB_USAGE_MAP_UNREADABLE'));
    if (owner.ok && owner.value === tdefPageNumber) pages.push(p);
  }
  return pages;
}

/**
 * The Data_Pages of one table: the pages its usage map names, or, when the map is unreadable, the
 * Data_Pages whose `tdef_pg` is `tdefPageNumber`, with `MDB_USAGE_MAP_UNREADABLE` at the map's
 * declared page. Never throws.
 */
export function iterateTablePages(
  src: Source,
  header: DatabaseHeader,
  tdefPageNumber: number,
  usedPagesPointer: UsageMapPointer,
): UsageMapResult {
  const map = readUsageMap(src, header, usedPagesPointer);
  if (map.readable) return map;
  return {
    pageNumbers: scanForDataPages(src, header, tdefPageNumber),
    diagnostics: map.diagnostics,
    readable: true,
  };
}
