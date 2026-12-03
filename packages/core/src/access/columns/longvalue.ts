import { makeDiag } from '../../bytes/diag.js';
import { readU32LE } from '../../bytes/read.js';
import type { Source } from '../../bytes/source.js';
import { makeSource } from '../../bytes/source.js';
import type { DiagnosticCode } from '../../codes.js';
import type { Diagnostic } from '../../result.js';
import { pageAt, pageType } from '../page.js';
import type { Page } from '../page.js';
import type { ColumnDecodeInput, ColumnDecodeResult, RowFormat } from '../rows.js';
import { readRowSlot } from '../rows.js';
import type { TextHeader } from './text.js';
import { decodeTextBytes } from './text.js';

// Long_Value resolution for MEMO and OLE columns (R11). The row holds a 12-byte header: a u32
// whose top two bits are the form (0x80 inline, 0x40 one Lval_Page row, 0x00 chain of rows) and
// whose low 30 bits are the length, then a u32 data pointer (row number in the low byte, page
// number in the upper three bytes), then a u32 write stamp that is ignored.
//
// Nothing is allocated from a declared length. Chunks are collected from the bytes present and
// joined once, so the output never exceeds what the file supplied. The chain loop is bounded by a
// visited set and by a link cap. Nothing here throws.

/**
 * Codes this module raises, listed here because codes.ts does not register them yet:
 *   MDB_LONG_VALUE_TRUNCATED
 *   MDB_ROW_BOUNDS_INVALID  (also raised by rows.ts)
 * Registered in codes.ts by task 22.1.
 */
type LongValueCode = 'MDB_LONG_VALUE_TRUNCATED' | 'MDB_ROW_BOUNDS_INVALID';

// Same temporary bridge as numeric.ts and guid.ts. Remove the cast once task 22.1 registers the
// codes above.
function code(c: LongValueCode): DiagnosticCode {
  return c as string as DiagnosticCode;
}

/** Size of the in-row Long_Value header. */
export const LONG_VALUE_HEADER_SIZE = 12;
/** Mask of the 30-bit length in the first dword. */
const LENGTH_MASK = 0x3fffffff;
/** Size of the next-link pointer that opens each chained row. */
const CHAIN_POINTER_SIZE = 4;
/** Lval_Page type byte, shared with Data_Pages. */
const PAGE_TYPE_LVAL = 0x01;
/** Page offset of the ASCII marker 'LVAL' (the field a Data_Page uses for its TDEF pointer). */
const LVAL_MARKER_OFFSET = 4;
const LVAL_MARKER: readonly number[] = [0x4c, 0x56, 0x41, 0x4c];
/** A row number is one byte, so a page holds at most this many addressable rows. */
const MAX_ROWS_PER_PAGE = 256;

export type LongValueTag = 0x80 | 0x40 | 0x00;

export interface LongValueHeader {
  /** Declared length, the low 30 bits. */
  readonly length: number;
  readonly typeTag: LongValueTag;
  readonly pointerRowNumber: number;
  readonly pointerPageNumber: number;
}

/**
 * Parses the 12-byte in-row header. Returns null when fewer than 12 bytes are given or when the
 * top two bits are 0b11, a form the format does not define. The write stamp is not read.
 */
export function parseLongValueHeader(bytes: Uint8Array): LongValueHeader | null {
  if (bytes.length < LONG_VALUE_HEADER_SIZE) return null;
  const local = makeSource(bytes);
  const c = code('MDB_ROW_BOUNDS_INVALID');
  const first = readU32LE(local, 0, c);
  const pointer = readU32LE(local, 4, c);
  if (!first.ok || !pointer.ok) return null;
  const tagBits = first.value >>> 30;
  let typeTag: LongValueTag;
  if (tagBits === 2) typeTag = 0x80;
  else if (tagBits === 1) typeTag = 0x40;
  else if (tagBits === 0) typeTag = 0x00;
  else return null;
  return {
    length: first.value & LENGTH_MASK,
    typeTag,
    pointerRowNumber: pointer.value & 0xff,
    pointerPageNumber: pointer.value >>> 8,
  };
}

export interface ResolvedLongValue {
  readonly bytes: Uint8Array;
  readonly diagnostics: Diagnostic[];
}

/** Returns the Lval_Page, or null when it is outside the file or is not an Lval_Page. */
function lvalPageAt(src: Source, header: RowFormat, pageNumber: number): Page | null {
  const page = pageAt(src, header.pageSize, pageNumber);
  if (page === null || pageType(page) !== PAGE_TYPE_LVAL) return null;
  if (page.bytes.length < LVAL_MARKER_OFFSET + LVAL_MARKER.length) return null;
  for (let i = 0; i < LVAL_MARKER.length; i++) {
    if (page.bytes[LVAL_MARKER_OFFSET + i] !== LVAL_MARKER[i]) return null;
  }
  return page;
}

/** The bytes of one Lval_Page row, or null when the page or row cannot be read. */
function lvalRow(
  src: Source,
  header: RowFormat,
  pageNumber: number,
  rowNumber: number,
): Uint8Array | null {
  const page = lvalPageAt(src, header, pageNumber);
  if (page === null) return null;
  const slot = readRowSlot(src, page, header, rowNumber);
  if (!slot.ok || slot.value.range === null) return null;
  return page.bytes.subarray(slot.value.range.start, slot.value.range.end);
}

function concat(chunks: readonly Uint8Array[], total: number): Uint8Array {
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

/** Follows the chain from the header's pointer. Returns the assembled bytes, at most `length`. */
function followChain(src: Source, header: RowFormat, lvh: LongValueHeader): Uint8Array {
  const pageCount = Math.ceil(src.length / header.pageSize);
  // A link that adds bytes adds at least one, so `length` links suffice. A link that adds none
  // is bounded by the pages and rows the file can address.
  const maxLinks = Math.min(lvh.length, pageCount * MAX_ROWS_PER_PAGE);
  const seen = new Set<string>();
  const chunks: Uint8Array[] = [];
  let gathered = 0;
  let pageNumber = lvh.pointerPageNumber;
  let rowNumber = lvh.pointerRowNumber;
  for (let link = 0; link < maxLinks && gathered < lvh.length; link++) {
    const key = `${pageNumber}:${rowNumber}`;
    if (seen.has(key)) break;
    seen.add(key);
    const row = lvalRow(src, header, pageNumber, rowNumber);
    if (row === null || row.length < CHAIN_POINTER_SIZE) break;
    const next = readU32LE(makeSource(row), 0, code('MDB_ROW_BOUNDS_INVALID'));
    if (!next.ok) break;
    const chunk = row.subarray(
      CHAIN_POINTER_SIZE,
      CHAIN_POINTER_SIZE + Math.min(row.length - CHAIN_POINTER_SIZE, lvh.length - gathered),
    );
    chunks.push(chunk);
    gathered += chunk.length;
    if (next.value === 0) break;
    rowNumber = next.value & 0xff;
    pageNumber = next.value >>> 8;
  }
  return concat(chunks, gathered);
}

/**
 * Assembles a Long_Value's bytes (R11.2 to R11.4). `inRowHeaderOffset` is the absolute file
 * offset of the 12-byte header, used for the diagnostic. `inlineTail` is the row bytes after the
 * header, read only for the inline form. When the form supplies fewer bytes than the declared
 * length, the bytes found are returned with one MDB_LONG_VALUE_TRUNCATED (R11.5). The returned
 * bytes are a copy and never alias the input.
 */
export function resolveLongValue(
  src: Source,
  header: RowFormat,
  inRowHeaderOffset: number,
  lvh: LongValueHeader,
  inlineTail: Uint8Array,
): ResolvedLongValue {
  let bytes: Uint8Array;
  if (lvh.typeTag === 0x80) {
    bytes = inlineTail.slice(0, Math.min(lvh.length, inlineTail.length));
  } else if (lvh.typeTag === 0x40) {
    const row = lvalRow(src, header, lvh.pointerPageNumber, lvh.pointerRowNumber);
    bytes = row === null ? new Uint8Array(0) : row.slice(0, Math.min(lvh.length, row.length));
  } else {
    bytes = lvh.length === 0 ? new Uint8Array(0) : followChain(src, header, lvh);
  }
  const diagnostics: Diagnostic[] = [];
  if (bytes.length < lvh.length) {
    diagnostics.push(
      makeDiag(
        src,
        code('MDB_LONG_VALUE_TRUNCATED'),
        inRowHeaderOffset,
        `${lvh.length} bytes`,
        `${bytes.length} bytes`,
      ),
    );
  }
  return { bytes, diagnostics };
}

/** Result of reading a Long_Value column's in-row bytes, before any text decoding. */
type ColumnRead =
  | {
      readonly ok: true;
      readonly bytes: Uint8Array;
      readonly offset: number;
      readonly textOffset: number;
      readonly diagnostics: Diagnostic[];
    }
  | { readonly ok: false; readonly result: ColumnDecodeResult };

function nullResult(
  input: ColumnDecodeInput,
  at: number,
  expected: string,
  found: string,
): ColumnRead {
  return {
    ok: false,
    result: {
      value: null,
      diagnostics: [
        makeDiag(
          input.src,
          code('MDB_ROW_BOUNDS_INVALID'),
          input.page.offsetInFile + at,
          expected,
          found,
        ),
      ],
    },
  };
}

function readColumn(input: ColumnDecodeInput): ColumnRead {
  const { src, page, data, header } = input;
  if (data === null || data.start < 0 || data.end < data.start || data.end > page.bytes.length) {
    const at = data === null ? 0 : Math.max(0, data.start);
    return nullResult(
      input,
      at,
      'a byte range inside the page for a Long_Value',
      data === null ? 'no byte range for the column' : `range ${data.start}..${data.end}`,
    );
  }
  // An empty column area holds no Long_Value at all: null, as Jackcess returns.
  if (data.end === data.start) return { ok: false, result: { value: null, diagnostics: [] } };
  const headerBytes = page.bytes.subarray(data.start, data.end);
  const lvh = parseLongValueHeader(headerBytes);
  if (lvh === null) {
    return nullResult(
      input,
      data.start,
      `a ${LONG_VALUE_HEADER_SIZE}-byte Long_Value header with type tag 0x00, 0x40 or 0x80`,
      headerBytes.length < LONG_VALUE_HEADER_SIZE ? `${headerBytes.length} bytes` : `type tag 0xC0`,
    );
  }
  const offset = page.offsetInFile + data.start;
  const tail = page.bytes.subarray(data.start + LONG_VALUE_HEADER_SIZE, data.end);
  const resolved = resolveLongValue(src, header, offset, lvh, tail);
  // Inline bytes lie in the row, so text diagnostics can point at them. Chained bytes come from
  // several rows, so those diagnostics point at the in-row header instead.
  const textOffset = lvh.typeTag === 0x80 ? offset + LONG_VALUE_HEADER_SIZE : offset;
  return { ok: true, bytes: resolved.bytes, offset, textOffset, diagnostics: resolved.diagnostics };
}

/**
 * Decodes an OLE column: the assembled bytes as a `Uint8Array`, never interpreted, with no
 * diagnostic of its own (R11.7). A truncated chain still returns the bytes found.
 */
export function decodeOleColumn(input: ColumnDecodeInput): ColumnDecodeResult {
  const read = readColumn(input);
  if (!read.ok) return read.result;
  return { value: read.bytes, diagnostics: read.diagnostics };
}

/**
 * Builds the `decode` function of a MEMO `RowColumnPlan`. The assembled bytes go through
 * decodeTextBytes as one piece, so the compressed-form check sees the whole value (R11.6). The
 * row header carries no codepage, so the database header is bound here.
 */
export function makeMemoDecoder(
  header: TextHeader,
): (input: ColumnDecodeInput) => ColumnDecodeResult {
  return (input) => {
    const read = readColumn(input);
    if (!read.ok) return read.result;
    const { text, diagnostics } = decodeTextBytes(input.src, header, read.bytes, read.textOffset);
    return { value: text, diagnostics: [...read.diagnostics, ...diagnostics] };
  };
}
