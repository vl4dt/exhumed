// Test-only Access writer: Long_Value encoding (R11.2-R11.4, design.md "Long Value resolution").
//
// Writes the three Long_Value forms a MEMO, OLE, or BIGBINARY cell can take. The Data_Page
// assembly in `writer.ts` (task 4.2) calls into this file. Nothing here imports from `src/`.
// Every multi-byte write names its byte order (little-endian throughout).
//
// Public surface
// --------------
//   LONG_VALUE_HEADER_LENGTH: 12
//       Size of the in-Row header.
//   LONG_VALUE_TAG_INLINE (0x80), LONG_VALUE_TAG_SINGLE (0x40), LONG_VALUE_TAG_CHAINED (0x00)
//       Type tag as the top byte of the first header dword (mask 0xC0000000).
//   longValueTag(form: LongValueForm): number
//   lvalPageHeaderSize(engine: AccessEngine): number
//       10 for Jet3, 14 for every other engine.
//   encodeLongValuePointer(pageNumber: number, rowNumber: number): number
//       uint32 `(pageNumber << 8) | rowNumber`. Row number in the low byte, page number in the
//       upper three bytes.
//   encodeLongValueHeader(tag, length, pointer?, writeStamp?): Uint8Array
//       Builds the 12 byte header. Dword 0 is `(tag << 24) | (length & 0x3FFFFFFF)`. Dword 1 is
//       the data pointer. Dword 2 is the write-stamp, which the parser ignores.
//   class LvalPagePool(engine: AccessEngine, allocatePageNumber: () => number)
//       Collects Lval_Page rows. `allocatePageNumber` is called once each time the pool opens a
//       new page, and must return the page number the caller will give that page in the file.
//       .place(rowLength): { pageNumber, rowNumber } | null
//           Reserves a row slot. Null (and a note in `problems`) when the row cannot fit on an
//           empty page.
//       .setRow(location, bytes): void       Fills a reserved row (length must match).
//       .buildPages(): LvalPage[]            Page images in the order opened, each
//                                            `enginePageSize(engine)` bytes, type 0x01 with the
//                                            ASCII tag `LVAL` where a Data_Page has its TDEF
//                                            pointer, and the same row-offset table layout.
//       .problems: string[]                  Reasons the pool could not write faithfully.
//   buildLongValue(spec: LongValueSpec, pool: LvalPagePool): EncodedLongValue
//   encodeLongValue                          Alias of buildLongValue.
//       Returns `{ header, inlineTail, problems }`. `header` is the 12 bytes the Row stores in the
//       column's slot. `inlineTail` is the bytes that follow it in the same Row (the content for
//       'inline', empty otherwise). For 'single' and 'chained', the content rows are placed in
//       `pool`; the caller emits `pool.buildPages()` after all cells are encoded.
//
// Forms
// -----
//   inline   tag 0x80. Pointer 0. Content follows the header inside the Row.
//   single   tag 0x40. Pointer names one Lval_Page row holding exactly the content.
//   chained  tag 0x00. Pointer names the first chain row. Each row is a 4-byte next pointer
//            (0 on the last link) followed by one chunk of content. `chunkSizes` gives the chunk
//            sizes in order. If bytes remain after the list, they continue in chunks of the last
//            listed size. If the list is longer than the content, the surplus entries are unused.
//            With no list the whole content is one chunk.
//   `declaredLength` replaces the length in the header only. The body is unchanged.

import {
  enginePageSize,
  isJet3,
  type AccessEngine,
  type LongValueForm,
  type LongValueSpec,
} from './model.js';

export const LONG_VALUE_HEADER_LENGTH = 12;
export const LONG_VALUE_TAG_INLINE = 0x80;
export const LONG_VALUE_TAG_SINGLE = 0x40;
export const LONG_VALUE_TAG_CHAINED = 0x00;

const LENGTH_MASK = 0x3fffffff;
const MAX_PAGE_NUMBER = 0xffffff;
const MAX_ROWS_PER_PAGE = 256;
const CHAIN_POINTER_LENGTH = 4;

export function longValueTag(form: LongValueForm): number {
  switch (form) {
    case 'inline':
      return LONG_VALUE_TAG_INLINE;
    case 'single':
      return LONG_VALUE_TAG_SINGLE;
    case 'chained':
      return LONG_VALUE_TAG_CHAINED;
  }
}

export function lvalPageHeaderSize(engine: AccessEngine): number {
  return isJet3(engine) ? 10 : 14;
}

export function encodeLongValuePointer(pageNumber: number, rowNumber: number): number {
  return (((pageNumber & MAX_PAGE_NUMBER) << 8) | (rowNumber & 0xff)) >>> 0;
}

export function encodeLongValueHeader(
  tag: number,
  length: number,
  pointer = 0,
  writeStamp = 0,
): Uint8Array {
  const out = new Uint8Array(LONG_VALUE_HEADER_LENGTH);
  const view = new DataView(out.buffer);
  view.setUint32(0, (((tag & 0xff) << 24) | (length & LENGTH_MASK)) >>> 0, true);
  view.setUint32(4, pointer >>> 0, true);
  view.setUint32(8, writeStamp >>> 0, true);
  return out;
}

export interface LvalRowLocation {
  pageNumber: number;
  rowNumber: number;
}

export interface LvalPage {
  pageNumber: number;
  bytes: Uint8Array;
}

interface OpenPage {
  pageNumber: number;
  rows: (Uint8Array | null)[];
  rowLengths: number[];
  used: number;
}

export class LvalPagePool {
  readonly problems: string[] = [];
  private readonly pageSize: number;
  private readonly headerSize: number;
  private readonly pages: OpenPage[] = [];

  constructor(
    private readonly engine: AccessEngine,
    private readonly allocatePageNumber: () => number,
  ) {
    this.pageSize = enginePageSize(engine);
    this.headerSize = lvalPageHeaderSize(engine);
  }

  private fits(page: OpenPage, rowLength: number): boolean {
    if (page.rows.length >= MAX_ROWS_PER_PAGE) return false;
    const table = this.headerSize + 2 * (page.rows.length + 1);
    return table + page.used + rowLength <= this.pageSize;
  }

  place(rowLength: number): LvalRowLocation | null {
    let page = this.pages[this.pages.length - 1];
    if (page === undefined || !this.fits(page, rowLength)) {
      page = { pageNumber: this.allocatePageNumber(), rows: [], rowLengths: [], used: 0 };
      if (!this.fits(page, rowLength)) {
        this.problems.push(
          `Lval row of ${rowLength} bytes does not fit on an empty ${this.pageSize}-byte page.`,
        );
        return null;
      }
      if (page.pageNumber > MAX_PAGE_NUMBER) {
        this.problems.push(`Lval page number ${page.pageNumber} exceeds 24 bits.`);
        return null;
      }
      this.pages.push(page);
    }
    const rowNumber = page.rows.length;
    page.rows.push(null);
    page.rowLengths.push(rowLength);
    page.used += rowLength;
    return { pageNumber: page.pageNumber, rowNumber };
  }

  setRow(location: LvalRowLocation, bytes: Uint8Array): void {
    const page = this.pages.find((p) => p.pageNumber === location.pageNumber);
    if (page === undefined || location.rowNumber >= page.rows.length) {
      this.problems.push('setRow named a row that was never placed.');
      return;
    }
    if (page.rowLengths[location.rowNumber] !== bytes.length) {
      this.problems.push('setRow length differs from the placed row length.');
      return;
    }
    page.rows[location.rowNumber] = bytes;
  }

  buildPages(): LvalPage[] {
    return this.pages.map((page) => {
      const bytes = new Uint8Array(this.pageSize);
      const view = new DataView(bytes.buffer);
      bytes[0] = 0x01;
      bytes[1] = 0x01;
      // Bytes 4..7: ASCII `LVAL` in place of a Data_Page's TDEF pointer.
      bytes.set([0x4c, 0x56, 0x41, 0x4c], 4);
      const countOffset = isJet3(this.engine) ? 8 : 12;
      view.setUint16(countOffset, page.rows.length, true);
      let end = this.pageSize;
      for (let i = 0; i < page.rows.length; i++) {
        const row = page.rows[i] ?? new Uint8Array(page.rowLengths[i] ?? 0);
        const start = end - row.length;
        bytes.set(row, start);
        view.setUint16(this.headerSize + 2 * i, start, true);
        end = start;
      }
      const tableEnd = this.headerSize + 2 * page.rows.length;
      view.setUint16(2, Math.max(0, end - tableEnd), true);
      return { pageNumber: page.pageNumber, bytes };
    });
  }
}

export interface EncodedLongValue {
  /** The 12 bytes stored in the Row's column slot. */
  header: Uint8Array;
  /** Bytes that follow the header in the same Row. Content for 'inline', empty otherwise. */
  inlineTail: Uint8Array;
  problems: string[];
}

function splitChunks(bytes: Uint8Array, chunkSizes: number[] | undefined): Uint8Array[] {
  const sizes = (chunkSizes ?? []).filter((n) => Number.isInteger(n) && n > 0);
  if (sizes.length === 0) return [bytes];
  const chunks: Uint8Array[] = [];
  let pos = 0;
  let i = 0;
  while (pos < bytes.length) {
    const size = sizes[Math.min(i, sizes.length - 1)] ?? bytes.length;
    chunks.push(bytes.slice(pos, pos + size));
    pos += size;
    i++;
  }
  return chunks.length === 0 ? [bytes] : chunks;
}

export function buildLongValue(spec: LongValueSpec, pool: LvalPagePool): EncodedLongValue {
  const tag = longValueTag(spec.form);
  const length = spec.declaredLength ?? spec.bytes.length;

  if (spec.form === 'inline') {
    return {
      header: encodeLongValueHeader(tag, length),
      inlineTail: spec.bytes.slice(),
      problems: [],
    };
  }

  const empty = new Uint8Array(0);
  const problems: string[] = [];

  if (spec.form === 'single') {
    const location = pool.place(spec.bytes.length);
    if (location === null) {
      problems.push('Single-row Long_Value does not fit on one Lval_Page.');
      return { header: encodeLongValueHeader(tag, length), inlineTail: empty, problems };
    }
    pool.setRow(location, spec.bytes.slice());
    const pointer = encodeLongValuePointer(location.pageNumber, location.rowNumber);
    return { header: encodeLongValueHeader(tag, length, pointer), inlineTail: empty, problems };
  }

  // Chained: place every row first so each link knows its successor's location.
  const chunks = splitChunks(spec.bytes, spec.chunkSizes);
  const locations: LvalRowLocation[] = [];
  for (const chunk of chunks) {
    const location = pool.place(CHAIN_POINTER_LENGTH + chunk.length);
    if (location === null) {
      problems.push('Chained Long_Value row does not fit on one Lval_Page.');
      break;
    }
    locations.push(location);
  }
  for (let i = 0; i < locations.length; i++) {
    const location = locations[i];
    const chunk = chunks[i];
    if (location === undefined || chunk === undefined) continue;
    const next = locations[i + 1];
    const row = new Uint8Array(CHAIN_POINTER_LENGTH + chunk.length);
    const nextPointer =
      next === undefined ? 0 : encodeLongValuePointer(next.pageNumber, next.rowNumber);
    new DataView(row.buffer).setUint32(0, nextPointer >>> 0, true);
    row.set(chunk, CHAIN_POINTER_LENGTH);
    pool.setRow(location, row);
  }
  const first = locations[0];
  const pointer =
    first === undefined ? 0 : encodeLongValuePointer(first.pageNumber, first.rowNumber);
  return { header: encodeLongValueHeader(tag, length, pointer), inlineTail: empty, problems };
}

export const encodeLongValue = buildLongValue;
