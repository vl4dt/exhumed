// Test-only Access writer: file assembly (design.md "Test-only Access writer", task 4.2).
//
// Independent of the parser. Nothing here imports from `src/`. The writer is not exported from the
// package and is excluded from the `files` list. Every multi-byte write names its byte order
// (little-endian throughout, except the NUMERIC magnitude, which is assembled explicitly).
//
// Layouts: Jet4 (4096-byte pages), which Ace engines share (they differ only in the format byte and
// the optional Office-encryption descriptor at 0x299), and Jet3 (task 18.1). Jet3 differs as
// follows: 2048-byte pages; a 126-byte header mask; data page row count at 8 and row-offset table
// from 10; TDEF header of 43 bytes with the Jackcess Jet3 field offsets, 18-byte column blocks,
// 8-byte real-index entries, 39-byte index column blocks and 1-byte name lengths with names in
// the database codepage; rows with a 1-byte column count, 1-byte variable offsets and, from 256
// bytes up, a jump table; 128-byte usage-map rows.
//
// Page plan
// ---------
//   Page 0     Database_Definition_Page. `00 01 00 00`, engine name at 0x04, format byte at 0x14,
//              sub-version at 0x15, then the masked region (0x18, 128 bytes) holding the code page
//              (0x3C, u16), the database key (0x3E, u32) and a sort order (0x6E). The Office
//              descriptor length (u16) and filler sit unmasked at 0x299 for Ace.
//   Page 1     Usage-map rows on a type 0x01 page: row 0 the global map, row 1 the global free
//              map, then an owned-pages map and a free-pages map per table (including
//              MSysObjects). Spills onto further pages when full.
//   Page 2     MSysObjects TDEF (fixed location, R4.1).
//   Page 3..   Per table, in order: TDEF page and continuations (allocated up front), then the
//              MSysObjects data pages, then each table's data pages, overflow pages, Lval pages,
//              reference-map bitmap pages and spill usage pages in the order they are needed.
//
// Layout details the parser depends on
// ------------------------------------
//   Data_Page    [0]=0x01 [1]=0x01 [2..3] free space, [4..7] TDEF page, [12..13] row count,
//                row-offset table from 14. Slot = start | 0x8000 deleted | 0x4000 overflow.
//                Rows are packed from the page end downwards.
//   Overflow     The original slot holds a 4-byte stub (page << 8 | row), flag 0x4000. The row
//                itself sits on a separate overflow page. Overflow pages carry TDEF pointer 0 and
//                are not listed in the owned-pages map, so neither a map walk nor the page-scan
//                fallback sees their rows twice.
//   Row (Jet4)   u16 column count, fixed area, variable data, then from low to high address: the
//                end-of-data offset, the offset of variable column n-1 ... 0, u16 variable column
//                count, null mask. Offsets are relative to the row start. Mask bit k set means
//                column k holds a value. For BOOL the bit is the value.
//   `declaredColumnCount` replaces the count written at the start of the row and sizes the null
//   mask as ceil(count / 8); fixed and variable data are unchanged (R6.4).
//   TDEF         63-byte header, `realIndexCount` 12-byte real-index entries (default 0), 25-byte
//                column blocks, 2-byte-length UCS-2 names, then one 52-byte index column block per
//                real index. No logical indexes. The first page is filled to the page size before
//                spilling; continuation pages carry their content from offset 8.
//                `num_rows` is the number of rows written, deleted rows included.
//   Usage map    64-byte row. Type 0 inline: u32 start page then a bitmap, least significant bit
//                first. Type 1 reference: up to 15 u32 numbers of type 0x05 bitmap pages.

import { encode, type WriterCodepage } from '../writer/codepage.js';
import { buildLongValue, LvalPagePool, type EncodedLongValue } from './longvalue.js';
import {
  COLUMN_TYPE_BYTE,
  CONTAINER_PARENT_ID,
  TABLES_CONTAINER_ID,
  engineFormatByte,
  engineName,
  enginePageSize,
  isJet3,
  type AccessCellSpec,
  type AccessColumnSpec,
  type AccessColumnType,
  type AccessRowSpec,
  type AccessSpec,
  type AccessTableSpec,
  type AccessWriteResult,
  type CatalogRowSpec,
} from './model.js';

// ---- Constants -------------------------------------------------------------------------------

/** First 128 bytes of the Jackcess `BASE_HEADER_MASK`. Jet3 uses the first 126. XOR is its own inverse. */
export const HEADER_MASK: readonly number[] = [
  0xb5, 0x6f, 0x03, 0x62, 0x61, 0x08, 0xc2, 0x55, 0xeb, 0xa9, 0x67, 0x72, 0x43, 0x3f, 0x00, 0x9c,
  0x7a, 0x9f, 0x90, 0xff, 0x80, 0x9a, 0x31, 0xc5, 0x79, 0xba, 0xed, 0x30, 0xbc, 0xdf, 0xcc, 0x9d,
  0x63, 0xd9, 0xe4, 0xc3, 0x7b, 0x42, 0xfb, 0x8a, 0xbc, 0x4e, 0x86, 0xfb, 0xec, 0x37, 0x5d, 0x44,
  0x9c, 0xfa, 0xc6, 0x5e, 0x28, 0xe6, 0x13, 0xb6, 0x8a, 0x60, 0x54, 0x94, 0x7b, 0x36, 0xf5, 0x72,
  0xdf, 0xb1, 0x77, 0xf4, 0x13, 0x43, 0xcf, 0xaf, 0xb1, 0x33, 0x34, 0x61, 0x79, 0x5b, 0x92, 0xb5,
  0x7c, 0x2a, 0x05, 0xf1, 0x7c, 0x99, 0x01, 0x1b, 0x98, 0xfd, 0x12, 0x4f, 0x4a, 0x94, 0x6c, 0x3e,
  0x60, 0x26, 0x5f, 0x95, 0xf8, 0xd0, 0x89, 0x24, 0x85, 0x67, 0xc6, 0x1f, 0x27, 0x44, 0xd2, 0xee,
  0xcf, 0x65, 0xed, 0xff, 0x07, 0xc7, 0x46, 0xa1, 0x78, 0x16, 0x0c, 0xed, 0xe9, 0x2d, 0x62, 0xd4,
];

export const MASKED_REGION_OFFSET = 0x18;
export const CODE_PAGE_OFFSET = 0x3c;
export const DATABASE_KEY_OFFSET = 0x3e;
export const OFFICE_DESCRIPTOR_OFFSET = 0x299;

const SORT_ORDER_OFFSET = 0x6e;
const JET3_SORT_ORDER_OFFSET = 0x3a;
const JET3_MASK_LENGTH = 126;
const DEFAULT_CODE_PAGE = 1252;
const GENERAL_SORT_ORDER = 0x0409;

const PAGE_TYPE_DATA = 0x01;
const PAGE_TYPE_TDEF = 0x02;
const PAGE_TYPE_USAGE_BITMAP = 0x05;
const DATA_PAGE_HEADER = 14;
const JET3_DATA_PAGE_HEADER = 10;
const SLOT_DELETED = 0x8000;
const SLOT_OVERFLOW = 0x4000;
const MAX_ROWS_PER_PAGE = 255;
const MAX_PAGE_NUMBER = 0xffffff;

/** Per-engine sizes the shared assembly code needs. */
interface Fmt {
  jet3: boolean;
  pageSize: number;
  dataHeader: number;
  countOffset: number;
  tdefHeader: number;
  columnBlock: number;
  realIndexEntry: number;
  indexColumnBlock: number;
  usageRowLength: number;
  maxRow: number;
}

function formatFor(engine: AccessSpec['engine']): Fmt {
  const jet3 = isJet3(engine);
  return {
    jet3,
    pageSize: enginePageSize(engine),
    dataHeader: jet3 ? JET3_DATA_PAGE_HEADER : DATA_PAGE_HEADER,
    countOffset: jet3 ? 8 : 12,
    tdefHeader: jet3 ? TDEF_HEADER_JET3 : TDEF_HEADER,
    columnBlock: jet3 ? TDEF_COLUMN_BLOCK_JET3 : TDEF_COLUMN_BLOCK,
    realIndexEntry: jet3 ? TDEF_REAL_INDEX_ENTRY_JET3 : TDEF_REAL_INDEX_ENTRY,
    indexColumnBlock: jet3 ? TDEF_INDEX_COLUMN_BLOCK_JET3 : TDEF_INDEX_COLUMN_BLOCK,
    usageRowLength: jet3 ? JET3_USAGE_ROW_LENGTH : USAGE_ROW_LENGTH,
    maxRow: jet3 ? MAX_ROW_SIZE_JET3 : MAX_ROW_SIZE,
  };
}

/** Database codepage as the writer's text encoder sees it. Jet3 text is stored in it. */
interface TextCodec {
  jet3: boolean;
  codepage: WriterCodepage;
}

function writerCodepage(number: number, problems: string[]): WriterCodepage {
  switch (number) {
    case 437:
      return 'CP437';
    case 850:
      return 'CP850';
    case 852:
      return 'CP852';
    case 866:
      return 'CP866';
    case 1252:
      return 'CP1252';
    default:
      problems.push(`Codepage ${number} has no writer encoder, text is encoded as CP1252.`);
      return 'CP1252';
  }
}

/** Codepage bytes for `text`. An unmappable character becomes `?` with a problem. */
function encodeCodepage(
  text: string,
  codepage: WriterCodepage,
  problems: string[],
  where: string,
): Uint8Array {
  const result = encode(text, codepage);
  if (result.ok) return result.bytes;
  problems.push(
    `${where}: U+${(result.char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')} ` +
      `is not defined in ${codepage}, written as ?.`,
  );
  const out: number[] = [];
  for (const ch of text) {
    const one = encode(ch, codepage);
    if (one.ok) out.push(...one.bytes);
    else out.push(0x3f);
  }
  return Uint8Array.from(out);
}

const TDEF_HEADER = 63;
const TDEF_COLUMN_BLOCK = 25;
// Jackcess Jet4 sizes: one real-index entry before the column blocks, one index column block
// (per real index) after the names.
const TDEF_REAL_INDEX_ENTRY = 12;
const TDEF_INDEX_COLUMN_BLOCK = 52;
const TDEF_CONTINUATION_HEADER = 8;
const TDEF_HEADER_JET3 = 43;
const TDEF_COLUMN_BLOCK_JET3 = 18;
const TDEF_REAL_INDEX_ENTRY_JET3 = 8;
const TDEF_INDEX_COLUMN_BLOCK_JET3 = 39;
const TABLE_TYPE_USER = 0x4e;
const TABLE_TYPE_SYSTEM = 0x53;

const USAGE_ROW_LENGTH = 64;
const JET3_USAGE_ROW_LENGTH = 128;
const USAGE_INLINE_START = 5;
const USAGE_BITMAP_PAGE_HEADER = 4;

function usageInlineCover(rowLength: number): number {
  return (rowLength - USAGE_INLINE_START) * 8;
}

/** Reference slots a type 1 row holds: u32 entries after the type byte. */
function usageMaxReferences(rowLength: number): number {
  return Math.floor((rowLength - 1) / 4);
}

const CATALOG_TDEF_PAGE = 2;
const FIRST_FREE_PAGE = 3;
const USAGE_FIRST_PAGE = 1;

const MAX_ROW_SIZE = 4060;
const MAX_ROW_SIZE_JET3 = 2012;

// ---- Byte helpers ----------------------------------------------------------------------------

function ceilDiv(a: number, b: number): number {
  return Math.floor((a + b - 1) / b);
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

function u16le(n: number): Uint8Array {
  const out = new Uint8Array(2);
  new DataView(out.buffer).setUint16(0, n & 0xffff, true);
  return out;
}

/** Page 0 layout and TDEF text use UCS-2, written one UTF-16 code unit at a time. */
function ucs2le(text: string): Uint8Array {
  const out = new Uint8Array(text.length * 2);
  const view = new DataView(out.buffer);
  for (let i = 0; i < text.length; i++) view.setUint16(i * 2, text.charCodeAt(i), true);
  return out;
}

/** `(page << 8) | row`, little-endian on disk. Row in the low byte, page in the upper three. */
function rowPointer(pageNumber: number, rowNumber: number): number {
  return (((pageNumber & MAX_PAGE_NUMBER) << 8) | (rowNumber & 0xff)) >>> 0;
}

// ---- Column layout ---------------------------------------------------------------------------

const FIXED_WIDTH: Readonly<Partial<Record<AccessColumnType, number>>> = {
  BOOL: 0,
  BYTE: 1,
  INT: 2,
  LONGINT: 4,
  MONEY: 8,
  FLOAT: 4,
  DOUBLE: 8,
  DATETIME: 8,
  REPID: 16,
};

/** Stored width of a NUMERIC value. */
const NUMERIC_WIDTH = 17;
/** Fixed BIGBINARY width when the spec gives no `length`. */
const BIGBINARY_DEFAULT_FIXED_WIDTH = 8;

/**
 * Width in the fixed area, or undefined for a variable column. NUMERIC is variable unless the
 * spec asks for fixed storage (the Jackcess default). BIGBINARY is plain bytes, variable unless
 * the spec asks for fixed storage, in which case it takes `length` bytes.
 */
function fixedWidthOf(spec: AccessColumnSpec): number | undefined {
  if (spec.type === 'NUMERIC') return spec.storage === 'fixed' ? NUMERIC_WIDTH : undefined;
  if (spec.type === 'BIGBINARY') {
    return spec.storage === 'fixed' ? (spec.length ?? BIGBINARY_DEFAULT_FIXED_WIDTH) : undefined;
  }
  return FIXED_WIDTH[spec.type];
}

interface ColumnLayout {
  spec: AccessColumnSpec;
  index: number;
  typeByte: number;
  fixed: boolean;
  /** Bytes the column takes in the fixed area. Zero for variable columns and BOOL. */
  width: number;
  fixedOffset: number;
  varIndex: number;
  /** Value written in the column block's length field. */
  declaredLength: number;
}

interface TableLayout {
  columns: ColumnLayout[];
  fixedSize: number;
  varCount: number;
}

function layoutColumns(specs: readonly AccessColumnSpec[], jet3: boolean): TableLayout {
  const columns: ColumnLayout[] = [];
  let fixedSize = 0;
  let varCount = 0;
  specs.forEach((spec, index) => {
    const width = fixedWidthOf(spec);
    const fixed = width !== undefined;
    let declaredLength: number;
    // Jackcess declares a BOOL column 1 byte long with fixed offset 0, though it occupies no row
    // bytes (the value lives in the null mask).
    if (spec.type === 'BOOL') declaredLength = 1;
    else if (spec.type === 'NUMERIC') declaredLength = NUMERIC_WIDTH;
    else if (fixed) declaredLength = width;
    else if (spec.type === 'TEXT') {
      declaredLength = jet3 ? Math.min(spec.length ?? 255, 255) : (spec.length ?? 510);
    } else if (spec.type === 'BINARY') declaredLength = spec.length ?? 255;
    else declaredLength = 0;
    columns.push({
      spec,
      index,
      typeByte: COLUMN_TYPE_BYTE[spec.type],
      fixed,
      width: width ?? 0,
      fixedOffset: fixed && spec.type !== 'BOOL' ? fixedSize : 0,
      varIndex: fixed ? 0 : varCount,
      declaredLength,
    });
    if (fixed) fixedSize += width;
    else varCount++;
  });
  return { columns, fixedSize, varCount };
}

// ---- Cell encoding ---------------------------------------------------------------------------

interface EncodedCell {
  /** False sets the null-mask bit to 0. For BOOL it is the value. */
  present: boolean;
  bytes: Uint8Array;
}

const ABSENT: EncodedCell = { present: false, bytes: new Uint8Array(0) };

interface Decimal {
  negative: boolean;
  magnitude: bigint;
}

function decimalText(value: string | number, scale: number): string | null {
  if (typeof value === 'string') return value;
  if (!Number.isFinite(value)) return null;
  return Number.isInteger(value) ? String(value) : value.toFixed(scale);
}

/** Parses `[+-]digits[.digits]` into a magnitude scaled by `scale`. Null when it does not fit. */
function parseDecimal(text: string, scale: number): Decimal | null {
  const m = /^([+-]?)(\d+)(?:\.(\d*))?$/.exec(text.trim());
  if (m === null) return null;
  const whole = m[2] ?? '';
  const fraction = m[3] ?? '';
  if (fraction.length > scale && /[1-9]/.test(fraction.slice(scale))) return null;
  const digits = whole + fraction.slice(0, scale).padEnd(scale, '0');
  return { negative: m[1] === '-', magnitude: BigInt(digits) };
}

function encodeMoney(value: string | number): Uint8Array | null {
  const text = decimalText(value, 4);
  const parsed = text === null ? null : parseDecimal(text, 4);
  if (parsed === null) return null;
  const signed = parsed.negative ? -parsed.magnitude : parsed.magnitude;
  if (signed < -(1n << 63n) || signed >= 1n << 63n) return null;
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigInt64(0, signed, true);
  return out;
}

/**
 * NUMERIC: sign byte (0x80 negative), then the 128-bit magnitude as four u32 groups, most
 * significant group first, each group little-endian.
 */
function encodeNumeric(value: string | number, scale: number): Uint8Array | null {
  const text = decimalText(value, scale);
  const parsed = text === null ? null : parseDecimal(text, scale);
  if (parsed === null || parsed.magnitude >= 1n << 128n) return null;
  const out = new Uint8Array(17);
  const view = new DataView(out.buffer);
  out[0] = parsed.negative ? 0x80 : 0x00;
  for (let g = 0; g < 4; g++) {
    const shift = BigInt((3 - g) * 32);
    view.setUint32(1 + g * 4, Number((parsed.magnitude >> shift) & 0xffffffffn), true);
  }
  return out;
}

const GUID_PATTERN =
  /^\{?([0-9a-f]{8})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{12})\}?$/i;

/** REPID: first three groups little-endian, the last two as written. */
function encodeGuid(text: string): Uint8Array | null {
  const m = GUID_PATTERN.exec(text);
  if (m === null) return null;
  const out = new Uint8Array(16);
  const view = new DataView(out.buffer);
  view.setUint32(0, parseInt(m[1] ?? '', 16), true);
  view.setUint16(4, parseInt(m[2] ?? '', 16), true);
  view.setUint16(6, parseInt(m[3] ?? '', 16), true);
  const tail = (m[4] ?? '') + (m[5] ?? '');
  for (let i = 0; i < 8; i++) out[8 + i] = parseInt(tail.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** Jet4 text: UCS-2, or the `FF FE` compressed form when the column allows it and every unit fits. */
function encodeText(
  text: string,
  compressed: boolean,
  problems: string[],
  where: string,
): Uint8Array {
  if (text.length === 0) return new Uint8Array(0);
  if (compressed) {
    const out = new Uint8Array(2 + text.length);
    out[0] = 0xff;
    out[1] = 0xfe;
    let ok = true;
    for (let i = 0; i < text.length; i++) {
      const unit = text.charCodeAt(i);
      if (unit === 0 || unit > 0xff) ok = false;
      out[2 + i] = unit & 0xff;
    }
    if (ok) return out;
    problems.push(`${where}: text is not representable in compressed form, written as UCS-2.`);
  }
  return ucs2le(text);
}

function fixedValue(
  layout: ColumnLayout,
  value: string | number | boolean | Uint8Array,
  problems: string[],
  where: string,
): Uint8Array | null {
  const type = layout.spec.type;
  const out = new Uint8Array(layout.width);
  const view = new DataView(out.buffer);
  const bad = (why: string): null => {
    problems.push(`${where}: ${type} ${why}.`);
    return null;
  };
  switch (type) {
    case 'BYTE':
    case 'INT':
    case 'LONGINT':
    case 'FLOAT':
    case 'DOUBLE':
    case 'DATETIME': {
      if (typeof value !== 'number') return bad('needs a number');
      if (type === 'BYTE') {
        if (!Number.isInteger(value) || value < 0 || value > 0xff) return bad('out of range');
        view.setUint8(0, value);
      } else if (type === 'INT') {
        if (!Number.isInteger(value) || value < -0x8000 || value > 0x7fff) {
          return bad('out of range');
        }
        view.setInt16(0, value, true);
      } else if (type === 'LONGINT') {
        if (!Number.isInteger(value) || value < -0x80000000 || value > 0x7fffffff) {
          return bad('out of range');
        }
        view.setInt32(0, value, true);
      } else if (type === 'FLOAT') {
        view.setFloat32(0, value, true);
      } else {
        view.setFloat64(0, value, true);
      }
      return out;
    }
    case 'MONEY': {
      if (typeof value !== 'string' && typeof value !== 'number') return bad('needs a decimal');
      return encodeMoney(value) ?? bad('value is not a decimal that fits');
    }
    case 'NUMERIC': {
      if (typeof value !== 'string' && typeof value !== 'number') return bad('needs a decimal');
      return (
        encodeNumeric(value, layout.spec.scale ?? 0) ?? bad('value is not a decimal that fits')
      );
    }
    case 'REPID': {
      if (typeof value !== 'string') return bad('needs a GUID string');
      return encodeGuid(value) ?? bad('value is not a GUID');
    }
    case 'BIGBINARY': {
      if (!(value instanceof Uint8Array)) return bad('needs bytes');
      if (value.length !== layout.width) return bad(`needs exactly ${layout.width} bytes`);
      out.set(value);
      return out;
    }
    default:
      return bad('is not a fixed type');
  }
}

function encodeCell(
  layout: ColumnLayout,
  cell: AccessCellSpec | undefined,
  pool: LvalPagePool,
  codec: TextCodec,
  problems: string[],
  where: string,
): EncodedCell {
  const type = layout.spec.type;
  if (cell === undefined || cell.kind === 'null') {
    if (type === 'BOOL' && cell !== undefined) {
      problems.push(
        `${where}: BOOL cannot be null, the null mask bit stores the value, written as false.`,
      );
    }
    return ABSENT;
  }

  if (cell.kind === 'raw') {
    if (type === 'BOOL') {
      problems.push(`${where}: raw bytes on a BOOL column are ignored, written as false.`);
      return ABSENT;
    }
    if (layout.fixed && cell.bytes.length !== layout.width) {
      problems.push(
        `${where}: raw bytes are ${cell.bytes.length} long, column is ${layout.width}.`,
      );
      const fit = new Uint8Array(layout.width);
      fit.set(cell.bytes.subarray(0, layout.width));
      return { present: true, bytes: fit };
    }
    return { present: true, bytes: cell.bytes.slice() };
  }

  if (cell.kind === 'long') {
    // BIGBINARY is plain declared-length bytes with no Long_Value header (R7.4).
    if (type !== 'MEMO' && type !== 'OLE') {
      problems.push(`${where}: a long value needs a MEMO or OLE column.`);
      return ABSENT;
    }
    const encoded: EncodedLongValue = buildLongValue(cell.value, pool);
    for (const p of encoded.problems) problems.push(`${where}: ${p}`);
    return { present: true, bytes: concat([encoded.header, encoded.inlineTail]) };
  }

  const value = cell.value;
  if (type === 'BOOL') {
    if (typeof value !== 'boolean') {
      problems.push(`${where}: BOOL needs a boolean.`);
      return ABSENT;
    }
    return { present: value, bytes: new Uint8Array(0) };
  }
  // A variable NUMERIC stores the same 17 bytes in the variable area.
  if (layout.fixed || type === 'NUMERIC') {
    const bytes = fixedValue(layout, value, problems, where);
    return bytes === null ? ABSENT : { present: true, bytes };
  }
  if (type === 'TEXT') {
    if (value instanceof Uint8Array) return { present: true, bytes: value.slice() };
    if (typeof value !== 'string') {
      problems.push(`${where}: TEXT needs a string.`);
      return ABSENT;
    }
    if (codec.jet3) {
      if (layout.spec.compressedText === true) {
        problems.push(`${where}: Jet3 has no compressed text, written in the codepage.`);
      }
      return { present: true, bytes: encodeCodepage(value, codec.codepage, problems, where) };
    }
    return {
      present: true,
      bytes: encodeText(value, layout.spec.compressedText === true, problems, where),
    };
  }
  if (type === 'BINARY' || type === 'BIGBINARY') {
    if (!(value instanceof Uint8Array)) {
      problems.push(`${where}: ${type} needs bytes.`);
      return ABSENT;
    }
    return { present: true, bytes: value.slice() };
  }
  problems.push(`${where}: ${type} takes a long or raw cell, not a plain value.`);
  return ABSENT;
}

// ---- Row assembly ----------------------------------------------------------------------------

function buildRow(
  table: TableLayout,
  row: AccessRowSpec,
  pool: LvalPagePool,
  codec: TextCodec,
  fmt: Fmt,
  problems: string[],
  where: string,
): Uint8Array {
  const count = row.declaredColumnCount ?? table.columns.length;
  const maskBytes = ceilDiv(count, 8);
  const fixedArea = new Uint8Array(table.fixedSize);
  const varParts: Uint8Array[] = new Array<Uint8Array>(table.varCount).fill(new Uint8Array(0));
  const mask = new Uint8Array(maskBytes);

  for (const col of table.columns) {
    const cellWhere = `${where} column ${col.index} (${col.spec.name})`;
    const encoded = encodeCell(col, row.cells[col.index], pool, codec, problems, cellWhere);
    if (col.index < count && encoded.present) {
      const at = col.index >> 3;
      mask[at] = (mask[at] ?? 0) | (1 << (col.index & 7));
    }
    if (col.fixed) {
      if (encoded.present) fixedArea.set(encoded.bytes.subarray(0, col.width), col.fixedOffset);
    } else {
      varParts[col.varIndex] = encoded.present ? encoded.bytes : new Uint8Array(0);
    }
  }

  const varData = concat(varParts);
  if (fmt.jet3) {
    return assembleJet3Row(table, count, fixedArea, varParts, varData, mask, fmt, problems, where);
  }
  const dataEnd = 2 + table.fixedSize + varData.length;
  const length = dataEnd + 2 + 2 * table.varCount + 2 + maskBytes;
  if (length > fmt.maxRow) {
    problems.push(`${where}: row is ${length} bytes, the page layout allows ${fmt.maxRow}.`);
  }

  const out = new Uint8Array(length);
  const view = new DataView(out.buffer);
  view.setUint16(0, count, true);
  out.set(fixedArea, 2);
  out.set(varData, 2 + table.fixedSize);
  const varCountPos = length - maskBytes - 2;
  view.setUint16(dataEnd, dataEnd, true);
  let start = 2 + table.fixedSize;
  for (let i = 0; i < table.varCount; i++) {
    view.setUint16(varCountPos - 2 * (i + 1), start, true);
    start += varParts[i]?.length ?? 0;
  }
  // The end-of-data entry sits at `varCountPos - 2 * (varCount + 1)`, which equals `dataEnd`.
  view.setUint16(varCountPos, table.varCount, true);
  out.set(mask, length - maskBytes);
  return out;
}

/**
 * Jet3 row: u8 column count, fixed area, variable data. From the end: null mask, u8 variable
 * column count, the jump bytes (jump j holds the first offset index whose value reaches
 * (j + 1) * 256), then the variable offsets, one byte each, entry 0 highest and the end-of-data
 * entry lowest. The stored jump count is `(rowLength - 1) / 256`, as the reader derives it. When
 * the data alone does not reach that many 256-byte steps the last jump is a dummy the reader
 * discards (Jackcess `readJumpTableVarColOffsets`).
 */
function assembleJet3Row(
  table: TableLayout,
  count: number,
  fixedArea: Uint8Array,
  varParts: readonly Uint8Array[],
  varData: Uint8Array,
  mask: Uint8Array,
  fmt: Fmt,
  problems: string[],
  where: string,
): Uint8Array {
  const v = table.varCount;
  const dataEnd = 1 + table.fixedSize + varData.length;
  const maskBytes = mask.length;
  let jumps = 0;
  for (let i = 0; i < 16; i++) {
    const rowLength = dataEnd + (v + 1) + jumps + 1 + maskBytes;
    const needed = Math.floor((rowLength - 1) / 256);
    if (needed === jumps) break;
    jumps = needed;
  }
  const length = dataEnd + (v + 1) + jumps + 1 + maskBytes;
  if (length > fmt.maxRow) {
    problems.push(`${where}: row is ${length} bytes, the page layout allows ${fmt.maxRow}.`);
  }
  const out = new Uint8Array(length);
  out[0] = count & 0xff;
  out.set(fixedArea, 1);
  out.set(varData, 1 + table.fixedSize);
  const offsets: number[] = [];
  let start = 1 + table.fixedSize;
  for (let i = 0; i < v; i++) {
    offsets.push(start);
    start += varParts[i]?.length ?? 0;
  }
  offsets.push(dataEnd);
  const maskStart = length - maskBytes;
  const countPos = maskStart - 1;
  const firstOffset = countPos - jumps - 1;
  offsets.forEach((o, i) => {
    out[firstOffset - i] = o & 0xff;
  });
  const real = Math.floor(dataEnd / 256) < jumps ? jumps - 1 : jumps;
  for (let j = 0; j < jumps; j++) {
    let at = v;
    if (j < real) {
      const found = offsets.findIndex((o) => o >= (j + 1) * 256);
      at = found < 0 ? v : found;
    }
    out[countPos - 1 - j] = at & 0xff;
  }
  out[countPos] = v & 0xff;
  out.set(mask, maskStart);
  return out;
}

// ---- Data pages ------------------------------------------------------------------------------

interface PageEntry {
  bytes: Uint8Array;
  flags: number;
}

function entriesFit(fmt: Fmt, sizes: readonly number[]): boolean {
  if (sizes.length > MAX_ROWS_PER_PAGE) return false;
  let total = fmt.dataHeader + 2 * sizes.length;
  for (const s of sizes) total += s;
  return total <= fmt.pageSize;
}

function buildRowPage(fmt: Fmt, tdefPage: number, entries: readonly PageEntry[]): Uint8Array {
  const pageSize = fmt.pageSize;
  const bytes = new Uint8Array(pageSize);
  const view = new DataView(bytes.buffer);
  bytes[0] = PAGE_TYPE_DATA;
  bytes[1] = 0x01;
  view.setUint32(4, tdefPage >>> 0, true);
  view.setUint16(fmt.countOffset, entries.length, true);
  let end = pageSize;
  entries.forEach((entry, i) => {
    const start = end - entry.bytes.length;
    bytes.set(entry.bytes, start);
    view.setUint16(fmt.dataHeader + 2 * i, (start & 0x1fff) | entry.flags, true);
    end = start;
  });
  view.setUint16(2, Math.max(0, end - (fmt.dataHeader + 2 * entries.length)), true);
  return bytes;
}

interface RowImage {
  bytes: Uint8Array;
  deleted: boolean;
  overflow: boolean;
  /** Zero-length body, deleted + overflow flags, no target. */
  empty: boolean;
  /** Overflow target sits on a page the table owns. */
  ownedTarget: boolean;
}

/** Splits `items` into `count` contiguous slices, the first `items.length % count` one longer. */
function evenSplit<T>(items: readonly T[], count: number): T[][] {
  const out: T[][] = [];
  const base = Math.floor(items.length / count);
  const extra = items.length % count;
  let at = 0;
  for (let i = 0; i < count; i++) {
    const size = base + (i < extra ? 1 : 0);
    out.push(items.slice(at, at + size));
    at += size;
  }
  return out;
}

// ---- Usage maps ------------------------------------------------------------------------------

function inlineMapFits(pages: readonly number[], rowLength: number): boolean {
  if (pages.length === 0) return true;
  return Math.max(...pages) - Math.min(...pages) < usageInlineCover(rowLength);
}

function inlineMapRow(pages: readonly number[], rowLength: number, startAt?: number): Uint8Array {
  const row = new Uint8Array(rowLength);
  const cover = usageInlineCover(rowLength);
  const start = startAt ?? (pages.length === 0 ? 0 : Math.min(...pages));
  new DataView(row.buffer).setUint32(1, start >>> 0, true);
  for (const p of pages) {
    const bit = p - start;
    if (bit < 0 || bit >= cover) continue;
    const at = USAGE_INLINE_START + (bit >> 3);
    row[at] = (row[at] ?? 0) | (1 << (bit & 7));
  }
  return row;
}

// ---- The writer ------------------------------------------------------------------------------

interface UsageRowRef {
  page: number;
  index: number;
  row: Uint8Array;
}

interface TableJob {
  name: string;
  /** Jet3 only: column names in the database codepage, in column order. */
  nameBytes: Uint8Array[];
  columns: readonly AccessColumnSpec[];
  layout: TableLayout;
  rowCount: number;
  system: boolean;
  tdefPages: number[];
  tdefExtra: number;
  realIndexCount: number;
  streamLength: number;
  ownedPages: number[];
  owned: UsageRowRef | null;
  free: UsageRowRef | null;
}

const CATALOG_COLUMNS: readonly AccessColumnSpec[] = [
  { name: 'Id', type: 'LONGINT' },
  { name: 'ParentId', type: 'LONGINT' },
  { name: 'Name', type: 'TEXT', length: 510 },
  { name: 'Type', type: 'INT' },
  { name: 'DateCreate', type: 'DATETIME' },
  { name: 'DateUpdate', type: 'DATETIME' },
  { name: 'Flags', type: 'LONGINT' },
];

function columnBlock(col: ColumnLayout, out: Uint8Array, at: number, fmt: Fmt): void {
  const view = new DataView(out.buffer);
  out[at] = col.typeByte;
  if (fmt.jet3) {
    // Jackcess Jet3 offsets: number 1, variable index 3, id 5, sort order 9, precision and
    // scale 11 and 12, flags (one byte) 13, fixed offset 14, length 16.
    view.setUint16(at + 1, col.index, true);
    view.setUint16(at + 3, col.varIndex, true);
    view.setUint16(at + 5, col.index, true);
    if (col.spec.type === 'NUMERIC') {
      out[at + 11] = (col.spec.precision ?? 18) & 0xff;
      out[at + 12] = (col.spec.scale ?? 0) & 0xff;
    } else if (col.spec.type === 'TEXT' || col.spec.type === 'MEMO') {
      view.setUint16(at + 9, GENERAL_SORT_ORDER, true);
    }
    out[at + 13] = (col.fixed ? 0x01 : 0x00) | 0x02;
    view.setUint16(at + 14, col.fixedOffset, true);
    view.setUint16(at + 16, col.declaredLength, true);
    return;
  }
  view.setUint16(at + 5, col.index, true);
  view.setUint16(at + 7, col.varIndex, true);
  view.setUint16(at + 9, col.index, true);
  if (col.spec.type === 'NUMERIC') {
    out[at + 11] = (col.spec.precision ?? 18) & 0xff;
    out[at + 12] = (col.spec.scale ?? 0) & 0xff;
  } else if (col.spec.type === 'TEXT' || col.spec.type === 'MEMO') {
    view.setUint16(at + 11, GENERAL_SORT_ORDER, true);
  }
  out[at + 15] = (col.fixed ? 0x01 : 0x00) | 0x02;
  out[at + 16] = col.spec.compressedText === true ? 0x01 : 0x00;
  view.setUint16(at + 21, col.fixedOffset, true);
  view.setUint16(at + 23, col.declaredLength, true);
}

/** The logical TDEF byte stream, including the 8-byte page header and the next pointer slot. */
function buildTdefStream(job: TableJob, minLength: number, fmt: Fmt): Uint8Array {
  const names = fmt.jet3 ? job.nameBytes : job.layout.columns.map((c) => ucs2le(c.spec.name));
  const nameLengthSize = fmt.jet3 ? 1 : 2;
  const indexes = job.realIndexCount;
  const blocksStart = fmt.tdefHeader + fmt.realIndexEntry * indexes;
  let length = blocksStart + fmt.columnBlock * job.layout.columns.length;
  for (const n of names) length += nameLengthSize + n.length;
  length += fmt.indexColumnBlock * indexes;
  const out = new Uint8Array(Math.max(length, minLength));
  const view = new DataView(out.buffer);
  out[0] = PAGE_TYPE_TDEF;
  out[1] = 0x01;
  view.setUint32(8, out.length - 8, true);
  const n = job.layout.columns.length;
  const owned = job.owned === null ? 0 : rowPointer(job.owned.page, job.owned.index);
  const free = job.free === null ? 0 : rowPointer(job.free.page, job.free.index);
  const type = job.system ? TABLE_TYPE_SYSTEM : TABLE_TYPE_USER;
  if (fmt.jet3) {
    // Jackcess Jet3 offsets: rows 12, type 20, max columns 21, variable columns 23, columns 25,
    // index slots 27, real indexes 31, owned pages 35, free pages 39.
    view.setUint32(12, job.rowCount >>> 0, true);
    out[20] = type;
    view.setUint16(21, n, true);
    view.setUint16(23, job.layout.varCount, true);
    view.setUint16(25, n, true);
    view.setUint32(27, 0, true);
    view.setUint32(31, indexes, true);
    view.setUint32(35, owned, true);
    view.setUint32(39, free, true);
  } else {
    view.setUint32(16, job.rowCount >>> 0, true);
    out[40] = type;
    view.setUint16(41, n, true);
    view.setUint16(43, job.layout.varCount, true);
    view.setUint16(45, n, true);
    view.setUint32(47, 0, true);
    view.setUint32(51, indexes, true);
    view.setUint32(55, owned, true);
    view.setUint32(59, free, true);
  }
  job.layout.columns.forEach((col, i) =>
    columnBlock(col, out, blocksStart + fmt.columnBlock * i, fmt),
  );
  // Real-index entries: unknown u32, the index's row count, then (Jet4) an unknown u32. Content
  // is not read.
  for (let i = 0; i < indexes; i++) {
    view.setUint32(fmt.tdefHeader + fmt.realIndexEntry * i + 4, job.rowCount >>> 0, true);
  }
  let at = blocksStart + fmt.columnBlock * n;
  names.forEach((name) => {
    if (fmt.jet3) out[at] = name.length & 0xff;
    else view.setUint16(at, name.length, true);
    out.set(name, at + nameLengthSize);
    at += nameLengthSize + name.length;
  });
  // Index column blocks follow the names. Filler only: the first byte of each is non-zero.
  for (let i = 0; i < indexes; i++) out[at + fmt.indexColumnBlock * i] = 0xff;
  return out;
}

/**
 * Splits the stream over the job's TDEF pages the way Jackcess fills them: the first page takes
 * `pageSize` bytes, each continuation page takes `pageSize - 8` bytes after its 8-byte prefix.
 * Requested pages beyond what the stream needs stay chained and empty.
 */
function tdefPageImages(job: TableJob, fmt: Fmt, problems: string[]): Map<number, Uint8Array> {
  const pageSize = fmt.pageSize;
  const stream = buildTdefStream(job, 0, fmt);
  const room = pageSize - TDEF_CONTINUATION_HEADER;
  if (stream.length > pageSize + (job.tdefPages.length - 1) * room) {
    problems.push(`${job.name}: TDEF does not fit in ${job.tdefPages.length} pages.`);
  }
  const pages = new Map<number, Uint8Array>();
  let at = 0;
  job.tdefPages.forEach((pageNumber, i) => {
    const page = new Uint8Array(pageSize);
    const view = new DataView(page.buffer);
    const next = job.tdefPages[i + 1] ?? 0;
    if (i === 0) {
      const part = stream.subarray(0, pageSize);
      page.set(part, 0);
      at = part.length;
    } else {
      page[0] = PAGE_TYPE_TDEF;
      page[1] = 0x01;
      const part = stream.subarray(at, Math.min(at + room, stream.length));
      page.set(part, TDEF_CONTINUATION_HEADER);
      at += part.length;
    }
    view.setUint32(4, next >>> 0, true);
    pages.set(pageNumber, page);
  });
  return pages;
}

export function writeAccess(spec: AccessSpec): AccessWriteResult {
  const problems: string[] = [];
  const fmt = formatFor(spec.engine);
  const pageSize = fmt.pageSize;
  const codec: TextCodec = {
    jet3: fmt.jet3,
    codepage: fmt.jet3 ? writerCodepage(spec.codepage ?? DEFAULT_CODE_PAGE, problems) : 'CP1252',
  };
  const pages = new Map<number, Uint8Array>();
  let next = FIRST_FREE_PAGE;
  const alloc = (): number => next++;
  const pool = new LvalPagePool(spec.engine, alloc);

  // ---- Catalog rows (Ids depend on TDEF page numbers, so TDEF pages are allocated first) ----
  const jobs: TableJob[] = [];

  const newJob = (
    name: string,
    columns: readonly AccessColumnSpec[],
    rowCount: number,
    system: boolean,
    tdefFirst: number | null,
    extraRequested: number,
    realIndexCount = 0,
  ): TableJob => {
    const job: TableJob = {
      name,
      nameBytes: fmt.jet3
        ? columns.map((c) =>
            encodeCodepage(c.name, codec.codepage, problems, `${name} column name`),
          )
        : [],
      columns,
      layout: layoutColumns(columns, fmt.jet3),
      rowCount,
      system,
      tdefPages: [],
      tdefExtra: 0,
      realIndexCount,
      streamLength: 0,
      ownedPages: [],
      owned: null,
      free: null,
    };
    job.streamLength = buildTdefStream(job, 0, fmt).length;
    const natural = Math.max(
      0,
      ceilDiv(job.streamLength - pageSize, pageSize - TDEF_CONTINUATION_HEADER),
    );
    job.tdefExtra = Math.max(extraRequested, natural);
    job.tdefPages.push(tdefFirst ?? alloc());
    for (let i = 0; i < job.tdefExtra; i++) job.tdefPages.push(alloc());
    return job;
  };

  const catalogJob = newJob('MSysObjects', CATALOG_COLUMNS, 0, true, CATALOG_TDEF_PAGE, 0);
  const tableJobs = spec.tables.map((t) =>
    newJob(
      t.name,
      t.columns,
      t.rows.length,
      false,
      null,
      t.tdefContinuationPages ?? 0,
      t.realIndexCount ?? 0,
    ),
  );
  jobs.push(catalogJob, ...tableJobs);

  const containerId = spec.omitTablesContainer === true ? 0 : TABLES_CONTAINER_ID;
  const userRows: CatalogRowSpec[] =
    spec.catalog ?? spec.tables.map((t, i) => ({ tableIndex: i, name: t.name, type: 1, flags: 0 }));
  const catalogRows: CatalogRowSpec[] =
    spec.omitTablesContainer === true
      ? userRows
      : [
          {
            id: TABLES_CONTAINER_ID,
            name: 'Tables',
            type: 3,
            flags: 0,
            parentId: CONTAINER_PARENT_ID,
          },
          ...userRows,
        ];
  const catalogSpec: AccessTableSpec = {
    name: 'MSysObjects',
    columns: [...CATALOG_COLUMNS],
    rows: catalogRows.map((c, i): AccessRowSpec => {
      let id = c.id ?? 0;
      if (c.tableIndex !== undefined) {
        const target = tableJobs[c.tableIndex];
        if (target === undefined) {
          problems.push(`MSysObjects row ${i}: tableIndex ${c.tableIndex} names no table.`);
        } else {
          id = target.tdefPages[0] ?? 0;
        }
      }
      const parentId = c.parentId !== undefined ? c.parentId : c.type === 1 ? containerId : 0;
      return {
        deleted: false,
        cells: [
          { kind: 'value', value: id | 0 },
          parentId === null ? { kind: 'null' } : { kind: 'value', value: parentId | 0 },
          { kind: 'value', value: c.name },
          c.type === null ? { kind: 'null' } : { kind: 'value', value: c.type },
          { kind: 'value', value: 0 },
          { kind: 'value', value: 0 },
          c.flags === null ? { kind: 'null' } : { kind: 'value', value: c.flags | 0 },
        ],
      };
    }),
  };
  for (let i = 0; i < (spec.catalogEmptyDeleted ?? 0); i++) {
    catalogSpec.rows.push({ deleted: true, emptyDeletedOverflow: true, cells: [] });
  }
  catalogJob.rowCount = catalogSpec.rows.length;

  // ---- Data pages ----
  const emitRows = (job: TableJob, table: AccessTableSpec): void => {
    const tdefPage = job.tdefPages[0] ?? 0;
    const images: RowImage[] = [];
    table.rows.forEach((row, i) => {
      const bytes = buildRow(job.layout, row, pool, codec, fmt, problems, `${table.name} row ${i}`);
      if (row.emptyDeletedOverflow === true) {
        images.push({
          bytes: new Uint8Array(0),
          deleted: true,
          overflow: false,
          empty: true,
          ownedTarget: false,
        });
        return;
      }
      images.push({
        bytes,
        deleted: row.deleted,
        overflow: row.overflow === true,
        empty: false,
        ownedTarget: row.overflowPlacement === 'owned-deleted',
      });
    });

    // Drop rows that cannot fit on an empty page, with a problem.
    const kept: RowImage[] = [];
    images.forEach((img, i) => {
      const size = img.overflow ? 4 : img.bytes.length;
      const fits =
        entriesFit(fmt, [size]) && (!img.overflow || entriesFit(fmt, [img.bytes.length]));
      if (fits) kept.push(img);
      else
        problems.push(
          `${table.name} row ${i}: ${img.bytes.length} bytes do not fit on a page, row omitted.`,
        );
    });

    const sizeOf = (img: RowImage): number => (img.overflow ? 4 : img.bytes.length);
    let count = Math.max(table.dataPageCount ?? 0, kept.length > 0 ? 1 : 0);
    let slices: RowImage[][] = [];
    if (count > 0) {
      for (;;) {
        slices = evenSplit(kept, count);
        if (slices.every((s) => entriesFit(fmt, s.map(sizeOf)))) break;
        count++;
      }
    }

    // Overflow targets, packed greedily onto overflow pages.
    const overflowSlots = new Map<RowImage, { page: number; row: number }>();
    const overflowPages: { rows: RowImage[]; owned: boolean }[] = [];
    // Unowned pages are allocated before owned ones, so a spec with only unowned targets lays out
    // exactly as before this option existed.
    const placements = [false, true];
    for (const img of placements.flatMap((owned) =>
      kept.filter((r) => r.overflow && r.ownedTarget === owned),
    )) {
      let page = overflowPages[overflowPages.length - 1];
      if (
        page === undefined ||
        page.owned !== img.ownedTarget ||
        !entriesFit(
          fmt,
          [...page.rows, img].map((r) => r.bytes.length),
        )
      ) {
        page = { rows: [], owned: img.ownedTarget };
        overflowPages.push(page);
      }
      page.rows.push(img);
      overflowSlots.set(img, { page: overflowPages.length - 1, row: page.rows.length - 1 });
    }

    const regularNumbers = slices.map(() => alloc());
    const overflowNumbers = overflowPages.map(() => alloc());
    job.ownedPages = [
      ...regularNumbers,
      ...overflowNumbers.filter((_, i) => overflowPages[i]?.owned === true),
    ];

    slices.forEach((slice, i) => {
      const entries: PageEntry[] = slice.map((img) => {
        const deleted = img.deleted ? SLOT_DELETED : 0;
        if (img.empty) return { bytes: img.bytes, flags: SLOT_DELETED | SLOT_OVERFLOW };
        if (!img.overflow) return { bytes: img.bytes, flags: deleted };
        const slot = overflowSlots.get(img);
        const target =
          slot === undefined ? 0 : rowPointer(overflowNumbers[slot.page] ?? 0, slot.row);
        const stub = new Uint8Array(4);
        new DataView(stub.buffer).setUint32(0, target, true);
        return { bytes: stub, flags: deleted | SLOT_OVERFLOW };
      });
      pages.set(regularNumbers[i] ?? 0, buildRowPage(fmt, tdefPage, entries));
    });
    overflowPages.forEach((page, i) => {
      // Jackcess marks an overflow target deleted so a plain table walk skips it
      // (TableImpl.addRow, DELETED_ROW_MASK). The header row's pointer still reaches it.
      const entries = page.rows.map((img): PageEntry => ({
        bytes: img.bytes,
        flags: SLOT_DELETED,
      }));
      pages.set(overflowNumbers[i] ?? 0, buildRowPage(fmt, page.owned ? tdefPage : 0, entries));
    });
  };

  emitRows(catalogJob, catalogSpec);
  tableJobs.forEach((job, i) => {
    const table = spec.tables[i];
    if (table !== undefined) emitRows(job, table);
  });

  // ---- Usage maps (rows on type 0x01 pages, page 1 first) ----
  const usageRows: UsageRowRef[] = [];
  let usagePage = USAGE_FIRST_PAGE;
  let usageInPage: PageEntry[] = [];
  const usagePages = new Map<number, UsageRowRef[]>();
  const placeUsage = (row: Uint8Array): UsageRowRef => {
    if (
      !entriesFit(
        fmt,
        [...usageInPage, { bytes: row, flags: 0 }].map((e) => e.bytes.length),
      )
    ) {
      usagePage = alloc();
      usageInPage = [];
    }
    const ref: UsageRowRef = { page: usagePage, index: usageInPage.length, row };
    usageInPage.push({ bytes: row, flags: 0 });
    usageRows.push(ref);
    usagePages.set(usagePage, [...(usagePages.get(usagePage) ?? []), ref]);
    return ref;
  };

  const rowLength = fmt.usageRowLength;
  const globalMap = new Uint8Array(rowLength);
  placeUsage(globalMap);
  placeUsage(inlineMapRow([], rowLength, 0));

  const ownedRow = (owned: readonly number[]): Uint8Array => {
    if (inlineMapFits(owned, rowLength)) return inlineMapRow(owned, rowLength);
    const row = new Uint8Array(rowLength);
    const view = new DataView(row.buffer);
    row[0] = 0x01;
    const cover = (pageSize - USAGE_BITMAP_PAGE_HEADER) * 8;
    const groups = new Map<number, number[]>();
    for (const p of owned)
      groups.set(Math.floor(p / cover), [...(groups.get(Math.floor(p / cover)) ?? []), p]);
    for (const [k, members] of [...groups.entries()].sort((a, b) => a[0] - b[0])) {
      // Reference slot k covers pages [k * cover, (k + 1) * cover), so the slot is the group index
      // and slots between occupied groups stay 0 (Jackcess UsageMap.ReferenceHandler).
      const slot = k;
      if (slot >= usageMaxReferences(rowLength)) {
        problems.push('Usage map needs more bitmap pages than a row holds, extra pages omitted.');
        break;
      }
      const bitmap = new Uint8Array(pageSize);
      bitmap[0] = PAGE_TYPE_USAGE_BITMAP;
      bitmap[1] = 0x01;
      for (const p of members) {
        const bit = p - k * cover;
        const at = USAGE_BITMAP_PAGE_HEADER + (bit >> 3);
        bitmap[at] = (bitmap[at] ?? 0) | (1 << (bit & 7));
      }
      const number = alloc();
      pages.set(number, bitmap);
      view.setUint32(1 + 4 * slot, number, true);
    }
    return row;
  };

  for (const job of jobs) {
    job.owned = placeUsage(ownedRow(job.ownedPages));
    job.free = placeUsage(inlineMapRow([], rowLength, 0));
  }

  // ---- Lval pages, TDEF pages, usage pages ----
  for (const lval of pool.buildPages()) pages.set(lval.pageNumber, lval.bytes);
  for (const p of pool.problems) problems.push(p);
  for (const job of jobs) {
    for (const [n, image] of tdefPageImages(job, fmt, problems)) pages.set(n, image);
  }

  const total = next;
  if (total - 1 > MAX_PAGE_NUMBER)
    problems.push(`File needs ${total} pages, page numbers are 24 bits.`);
  const covered: number[] = [];
  for (let p = 0; p < Math.min(total, usageInlineCover(rowLength)); p++) covered.push(p);
  globalMap.set(inlineMapRow(covered, rowLength, 0));

  for (const [number, refs] of usagePages) {
    pages.set(
      number,
      buildRowPage(
        fmt,
        0,
        refs.map((r): PageEntry => ({ bytes: r.row, flags: 0 })),
      ),
    );
  }

  pages.set(0, buildPageZero(spec, pageSize, problems));

  const bytes = new Uint8Array(total * pageSize);
  for (const [number, image] of pages) {
    if (number >= total) continue;
    bytes.set(image.subarray(0, pageSize), number * pageSize);
  }
  return { bytes, problems };
}

// ---- Page 0 ----------------------------------------------------------------------------------

function buildPageZero(spec: AccessSpec, pageSize: number, problems: string[]): Uint8Array {
  const page = new Uint8Array(pageSize);
  const view = new DataView(page.buffer);
  page.set([0x00, 0x01, 0x00, 0x00], 0);
  const name = engineName(spec.engine);
  for (let i = 0; i < name.length; i++) page[4 + i] = name.charCodeAt(i);
  page[0x14] = spec.formatByte ?? engineFormatByte(spec.engine);
  page[0x15] = spec.subVersionByte ?? 0;

  view.setUint16(CODE_PAGE_OFFSET, spec.codepage ?? DEFAULT_CODE_PAGE, true);
  view.setUint32(DATABASE_KEY_OFFSET, (spec.databaseKey ?? 0) >>> 0, true);
  const jet3 = isJet3(spec.engine);
  view.setUint16(jet3 ? JET3_SORT_ORDER_OFFSET : SORT_ORDER_OFFSET, GENERAL_SORT_ORDER, true);

  const maskLength = jet3 ? JET3_MASK_LENGTH : HEADER_MASK.length;
  for (let i = 0; i < maskLength; i++) {
    const at = MASKED_REGION_OFFSET + i;
    page[at] = (page[at] ?? 0) ^ (HEADER_MASK[i] ?? 0);
  }

  const descriptor = spec.officeEncryptionDescriptorLength ?? 0;
  if (descriptor !== 0) {
    if (spec.engine === 'JET4' || jet3) {
      problems.push('An Office-encryption descriptor is written for Ace engines only, ignored.');
    } else {
      const room = pageSize - (OFFICE_DESCRIPTOR_OFFSET + 2);
      if (descriptor > room || descriptor > 0xffff) {
        problems.push(
          `Office-encryption descriptor of ${descriptor} bytes does not fit on page 0.`,
        );
      }
      view.setUint16(OFFICE_DESCRIPTOR_OFFSET, descriptor & 0xffff, true);
      const filler = Math.min(descriptor, room);
      for (let i = 0; i < filler; i++)
        page[OFFICE_DESCRIPTOR_OFFSET + 2 + i] = (i * 7 + 1) & 0xff || 1;
    }
  }
  return page;
}
