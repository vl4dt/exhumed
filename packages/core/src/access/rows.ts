import { makeDiag } from '../bytes/diag.js';
import type { Read } from '../bytes/read.js';
import { readU16LE, readU8 } from '../bytes/read.js';
import type { Source } from '../bytes/source.js';
import { makeSource } from '../bytes/source.js';
import type { DiagnosticCode } from '../codes.js';
import type { Diagnostic } from '../result.js';
import type { DatabaseHeader } from './header.js';
import type { Page } from './page.js';
import { pageAt, pageType } from './page.js';
import type { AccessValue } from './types.js';

// Row-boundary and null-mask primitives for Data_Pages, shared with Lval_Pages (both use the
// same row-offset table). decodeRow and decodeTable (task 8.2) are built on these.
//
// Every function takes the whole-file `src` (used only to build diagnostics with absolute
// offsets) and the `page` whose bytes are read. Reads are confined to `page.bytes`, so a
// truncated final page is bounds-checked against the bytes present, not the nominal page size.
// Positions in the returned structures are page-local byte indexes into `page.bytes`.

/**
 * Codes this module raises, listed here because codes.ts does not register them yet:
 *   MDB_ROW_BOUNDS_INVALID
 *   MDB_OVERFLOW_ROW_UNREADABLE
 *   MDB_RECORD_COUNT_MISMATCH
 *   MDB_DELETED_SLOT_EMPTY
 * Registered in codes.ts by task 22.1.
 */
type RowsCode =
  | 'MDB_ROW_BOUNDS_INVALID'
  | 'MDB_OVERFLOW_ROW_UNREADABLE'
  | 'MDB_RECORD_COUNT_MISMATCH'
  | 'MDB_DELETED_SLOT_EMPTY';

// Same temporary bridge as header.ts. Remove the cast once task 22.1 registers the code above.
function code(c: RowsCode): DiagnosticCode {
  return c as string as DiagnosticCode;
}

/** Offset mask of a row-offset-table slot. */
export const ROW_OFFSET_MASK = 0x1fff;
/** Slot flag: the row is deleted. */
export const ROW_DELETED_FLAG = 0x8000;
/** Slot flag: the row bytes are a 4-byte pointer to the real row on another page. */
export const ROW_OVERFLOW_FLAG = 0x4000;

/** The part of the database header the row layout depends on. */
export type RowFormat = Pick<DatabaseHeader, 'engine' | 'pageSize'>;

interface DataPageLayout {
  /** Page offset of the u16 row count. */
  readonly rowCountOffset: number;
  /** Page offset of the first row-offset-table entry. */
  readonly slotTableOffset: number;
  /** Width in bytes of the row's column-count field and of the variable-column count field. */
  readonly countFieldSize: 1 | 2;
}

const JET3_LAYOUT: DataPageLayout = { rowCountOffset: 8, slotTableOffset: 10, countFieldSize: 1 };
// The Jet4 layout is used for every engine other than JET3, as header.ts does for UNKNOWN.
const JET4_LAYOUT: DataPageLayout = { rowCountOffset: 12, slotTableOffset: 14, countFieldSize: 2 };

function layoutFor(fmt: RowFormat): DataPageLayout {
  return fmt.engine === 'JET3' ? JET3_LAYOUT : JET4_LAYOUT;
}

function isJet3(fmt: RowFormat): boolean {
  return fmt.engine === 'JET3';
}

/** Absolute-offset diagnostic for a page-local position. */
function diag(
  src: Source,
  page: Page,
  localOffset: number,
  expected: string,
  found: string,
): Diagnostic {
  return makeDiag(
    src,
    code('MDB_ROW_BOUNDS_INVALID'),
    page.offsetInFile + localOffset,
    expected,
    found,
  );
}

function fail<T>(diagnostic: Diagnostic): Read<T> {
  return { ok: false, diagnostic };
}

/** A page-local byte range, `start` inclusive and `end` exclusive. */
export interface ByteRange {
  readonly start: number;
  readonly end: number;
}

export interface RowSlot {
  readonly rowNumber: number;
  /** The raw 16-bit slot value, flags included. */
  readonly slotValue: number;
  readonly deleted: boolean;
  readonly overflow: boolean;
  /** Where the row's bytes lie in the page, or null when the slot places them outside it. */
  readonly range: ByteRange | null;
}

export interface RowSlotTable {
  /** The row count the page header declares, or null when it could not be read. */
  readonly declaredRowCount: number | null;
  readonly slots: RowSlot[];
  readonly diagnostics: Diagnostic[];
}

/** Returns the page-local range of a row, or null when it does not fit in the page. */
function slotRange(
  page: Page,
  fmt: RowFormat,
  slotTableEnd: number,
  rowNumber: number,
  slotValue: number,
  previousSlotValue: number | null,
): ByteRange | null {
  const start = slotValue & ROW_OFFSET_MASK;
  // Row 0 ends at the nominal page size; every other row ends where the previous row starts,
  // whatever flags the previous slot carries.
  const end =
    rowNumber === 0 || previousSlotValue === null
      ? fmt.pageSize
      : previousSlotValue & ROW_OFFSET_MASK;
  if (start < slotTableEnd || start > end || end > page.bytes.length) return null;
  return { start, end };
}

function readSlotValue(page: Page, layout: DataPageLayout, rowNumber: number): number | null {
  const at = layout.slotTableOffset + rowNumber * 2;
  const v = readU16LE(makeSource(page.bytes), at, code('MDB_ROW_BOUNDS_INVALID'));
  return v.ok ? v.value : null;
}

function makeSlot(
  page: Page,
  fmt: RowFormat,
  slotTableEnd: number,
  rowNumber: number,
  slotValue: number,
  previousSlotValue: number | null,
): RowSlot {
  return {
    rowNumber,
    slotValue,
    deleted: (slotValue & ROW_DELETED_FLAG) !== 0,
    overflow: (slotValue & ROW_OVERFLOW_FLAG) !== 0,
    range: slotRange(page, fmt, slotTableEnd, rowNumber, slotValue, previousSlotValue),
  };
}

/**
 * Reads every row-offset-table entry of a data or Lval page. The loop is bounded by the number
 * of entries the page bytes can hold, never by the declared row count alone. A declared count the
 * page cannot hold is clamped with a diagnostic. A slot whose row does not fit in the page is
 * still returned, with `range: null`, so callers can report it and keep the other rows.
 */
export function readRowSlots(src: Source, page: Page, fmt: RowFormat): RowSlotTable {
  const layout = layoutFor(fmt);
  const local = makeSource(page.bytes);
  const diagnostics: Diagnostic[] = [];

  const count = readU16LE(local, layout.rowCountOffset, code('MDB_ROW_BOUNDS_INVALID'));
  if (!count.ok) {
    diagnostics.push(
      diag(
        src,
        page,
        layout.rowCountOffset,
        `a row count at page offset ${layout.rowCountOffset}`,
        `a page of ${page.bytes.length} bytes`,
      ),
    );
    return { declaredRowCount: null, slots: [], diagnostics };
  }

  const capacity = Math.max(0, Math.floor((page.bytes.length - layout.slotTableOffset) / 2));
  let usable = count.value;
  if (count.value > capacity) {
    usable = capacity;
    diagnostics.push(
      diag(
        src,
        page,
        layout.rowCountOffset,
        `a row count of at most ${capacity} for a page of ${page.bytes.length} bytes`,
        String(count.value),
      ),
    );
  }

  const slotTableEnd = layout.slotTableOffset + usable * 2;
  const slots: RowSlot[] = [];
  let previous: number | null = null;
  for (let n = 0; n < usable; n++) {
    const value = readSlotValue(page, layout, n);
    if (value === null) break;
    slots.push(makeSlot(page, fmt, slotTableEnd, n, value, previous));
    previous = value;
  }
  return { declaredRowCount: count.value, slots, diagnostics };
}

/**
 * Reads one row slot by row number, as an overflow pointer or a Long_Value reference needs. Fails
 * when the page declares fewer rows than `rowNumber + 1` or the entry lies outside the page bytes.
 * A slot whose row does not fit is returned with `range: null`.
 */
export function readRowSlot(
  src: Source,
  page: Page,
  fmt: RowFormat,
  rowNumber: number,
): Read<RowSlot> {
  const layout = layoutFor(fmt);
  const local = makeSource(page.bytes);
  const count = readU16LE(local, layout.rowCountOffset, code('MDB_ROW_BOUNDS_INVALID'));
  if (!count.ok) {
    return fail(
      diag(
        src,
        page,
        layout.rowCountOffset,
        `a row count at page offset ${layout.rowCountOffset}`,
        `a page of ${page.bytes.length} bytes`,
      ),
    );
  }
  const capacity = Math.max(0, Math.floor((page.bytes.length - layout.slotTableOffset) / 2));
  const usable = Math.min(count.value, capacity);
  if (!Number.isSafeInteger(rowNumber) || rowNumber < 0 || rowNumber >= usable) {
    return fail(
      diag(src, page, layout.rowCountOffset, `a row number below ${usable}`, String(rowNumber)),
    );
  }
  const value = readSlotValue(page, layout, rowNumber);
  if (value === null) {
    return fail(
      diag(
        src,
        page,
        layout.slotTableOffset + rowNumber * 2,
        'a row-offset-table entry inside the page',
        `a page of ${page.bytes.length} bytes`,
      ),
    );
  }
  const previous = rowNumber === 0 ? null : readSlotValue(page, layout, rowNumber - 1);
  const slotTableEnd = layout.slotTableOffset + usable * 2;
  return { ok: true, value: makeSlot(page, fmt, slotTableEnd, rowNumber, value, previous) };
}

/** Diagnostic for a slot whose row lies outside the page, at the slot's own table entry. */
export function slotOutOfBoundsDiagnostic(
  src: Source,
  page: Page,
  fmt: RowFormat,
  slot: RowSlot,
): Diagnostic {
  return diag(
    src,
    page,
    layoutFor(fmt).slotTableOffset + slot.rowNumber * 2,
    `a row inside the ${page.bytes.length} bytes of the page, after the row-offset table`,
    `row offset ${slot.slotValue & ROW_OFFSET_MASK}`,
  );
}

export interface OverflowPointer {
  readonly pageNumber: number;
  readonly rowNumber: number;
}

/**
 * Reads the 4-byte pointer of an overflow slot: row number in the low byte, page number in the
 * upper three bytes of the little-endian u32. The target's own flags are not read here.
 */
export function readOverflowPointer(src: Source, page: Page, slot: RowSlot): Read<OverflowPointer> {
  if (slot.range === null || slot.range.end - slot.range.start < 4) {
    const at = slot.range === null ? 0 : slot.range.start;
    const length = slot.range === null ? 0 : slot.range.end - slot.range.start;
    return fail(diag(src, page, at, 'a 4-byte overflow pointer', `${length} bytes`));
  }
  const raw = readU16LE(makeSource(page.bytes), slot.range.start, code('MDB_ROW_BOUNDS_INVALID'));
  const high = readU16LE(
    makeSource(page.bytes),
    slot.range.start + 2,
    code('MDB_ROW_BOUNDS_INVALID'),
  );
  if (!raw.ok || !high.ok) {
    return fail(diag(src, page, slot.range.start, 'a 4-byte overflow pointer', 'fewer bytes'));
  }
  const rowNumber = raw.value & 0xff;
  // Bytes 1..3 little-endian: (b1) | (b2 << 8) | (b3 << 16).
  const pageNumber = (raw.value >>> 8) | (high.value << 8);
  return { ok: true, value: { pageNumber, rowNumber } };
}

// ---------------------------------------------------------------------------------------------
// Row interior: column count, null mask, variable-offset table.
// ---------------------------------------------------------------------------------------------

/** Reads the row's own column count (1 byte for Jet3, 2 bytes for Jet4 and Ace) (R6.1). */
export function readRowColumnCount(
  src: Source,
  page: Page,
  fmt: RowFormat,
  range: ByteRange,
): Read<number> {
  const local = makeSource(page.bytes);
  const c = code('MDB_ROW_BOUNDS_INVALID');
  const r =
    layoutFor(fmt).countFieldSize === 1
      ? readU8(local, range.start, c)
      : readU16LE(local, range.start, c);
  if (!r.ok || range.end - range.start < layoutFor(fmt).countFieldSize) {
    return fail(
      diag(
        src,
        page,
        range.start,
        `a ${layoutFor(fmt).countFieldSize}-byte column count`,
        `${Math.max(0, range.end - range.start)} bytes in the row`,
      ),
    );
  }
  return { ok: true, value: r.value };
}

export interface NullMask {
  readonly columnCount: number;
  /** Page-local position of the first mask byte. */
  readonly start: number;
  /** Mask length in bytes: ceil(columnCount / 8). */
  readonly length: number;
  /** A view of the mask bytes in the page. */
  readonly bytes: Uint8Array;
}

/** Number of Null_Mask bytes for a column count. */
export function nullMaskLength(columnCount: number): number {
  return Math.ceil(columnCount / 8);
}

/**
 * Reads the Null_Mask: the last ceil(columnCount / 8) bytes of the row (R6.1). Fails when the
 * mask would overlap the row's column-count field or fall outside the page.
 */
export function readNullMask(
  src: Source,
  page: Page,
  fmt: RowFormat,
  range: ByteRange,
  columnCount: number,
): Read<NullMask> {
  const length = nullMaskLength(columnCount);
  const start = range.end - length;
  const floor = range.start + layoutFor(fmt).countFieldSize;
  if (
    !Number.isSafeInteger(columnCount) ||
    columnCount < 0 ||
    start < floor ||
    range.end > page.bytes.length
  ) {
    return fail(
      diag(
        src,
        page,
        range.start,
        `a ${length}-byte null mask at the end of the row`,
        `a row of ${Math.max(0, range.end - range.start)} bytes`,
      ),
    );
  }
  return {
    ok: true,
    value: { columnCount, start, length, bytes: page.bytes.subarray(start, range.end) },
  };
}

/**
 * Null_Mask bit `columnNumber`: true when the column has a value, false when it is null (a
 * clear bit). For a BOOL column the same bit is the value itself (R8.1). A column number at or
 * beyond the row's own column count is reported as absent (R6.4).
 */
export function nullMaskBit(mask: NullMask, columnNumber: number): boolean {
  if (!Number.isSafeInteger(columnNumber) || columnNumber < 0 || columnNumber >= mask.columnCount) {
    return false;
  }
  const byte = mask.bytes[columnNumber >> 3];
  if (byte === undefined) return false;
  return (byte & (1 << (columnNumber & 7))) !== 0;
}

export interface VarOffsetTable {
  /** Number of variable-length columns this row stores. */
  readonly count: number;
  /** Page-local start of each variable value; `count + 1` entries, the last is the data end. */
  readonly positions: readonly number[];
  /** Page-local lowest position of the offset table; variable data must end at or before it. */
  readonly dataLimit: number;
  /** Page-local lowest position variable data may start at (after the column-count field). */
  readonly dataFloor: number;
}

/**
 * Reads the variable-offset table at the end of the row, in front of the Null_Mask (R6.3).
 * Jet4 and Ace: a u16 count, then `count + 1` u16 offsets stored back to front. Jet3: a 1-byte
 * count, a jump table when the row is 256 bytes or longer, then `count + 1` 1-byte offsets, with
 * 256 added for every jump passed. Offsets are relative to the row start. Fails when the count
 * or table do not fit inside the row.
 */
export function readVarOffsetTable(
  src: Source,
  page: Page,
  fmt: RowFormat,
  range: ByteRange,
  maskLength: number,
): Read<VarOffsetTable> {
  const local = makeSource(page.bytes);
  const c = code('MDB_ROW_BOUNDS_INVALID');
  const dataFloor = range.start + layoutFor(fmt).countFieldSize;
  const bad = (expected: string, found: string): Read<VarOffsetTable> =>
    fail(diag(src, page, range.start, expected, found));
  const rowLength = range.end - range.start;
  if (range.end > page.bytes.length || maskLength < 0) {
    return bad('a variable-offset table inside the page', `a row of ${rowLength} bytes`);
  }

  if (!isJet3(fmt)) {
    const countAt = range.end - maskLength - 2;
    if (countAt < dataFloor) {
      return bad('a variable column count before the null mask', `a row of ${rowLength} bytes`);
    }
    const n = readU16LE(local, countAt, c);
    if (!n.ok) return bad('a variable column count', `a row of ${rowLength} bytes`);
    const count = n.value;
    // Entry i sits at end - mask - 4 - 2i. The lowest entry must stay clear of the count field.
    const lowest = range.end - maskLength - 4 - 2 * count;
    if (lowest < dataFloor) {
      return bad(
        `${count + 1} variable-offset entries inside the row`,
        `a row of ${rowLength} bytes`,
      );
    }
    const positions: number[] = [];
    for (let i = 0; i <= count; i++) {
      const e = readU16LE(local, range.end - maskLength - 4 - 2 * i, c);
      if (!e.ok) return bad('a variable-offset entry', `a row of ${rowLength} bytes`);
      positions.push(range.start + e.value);
    }
    return { ok: true, value: { count, positions, dataLimit: lowest, dataFloor } };
  }

  // Jet3. Positions below use the inclusive last byte of the row.
  const last = range.end - 1;
  const countAt = last - maskLength;
  if (countAt < dataFloor) {
    return bad('a variable column count before the null mask', `a row of ${rowLength} bytes`);
  }
  const n = readU8(local, countAt, c);
  if (!n.ok) return bad('a variable column count', `a row of ${rowLength} bytes`);
  const count = n.value;
  let jumps = Math.floor((rowLength - 1) / 256);
  const entry0 = last - maskLength - jumps - 1;
  const lowest = entry0 - count;
  if (entry0 < dataFloor || lowest < dataFloor) {
    return bad(
      `${count + 1} variable-offset entries and ${jumps} jump entries inside the row`,
      `a row of ${rowLength} bytes`,
    );
  }
  // The last jump is a placeholder when the data area is too short to have crossed that
  // boundary.
  if (Math.trunc((entry0 - range.start - count) / 256) < jumps) jumps--;
  const positions: number[] = [];
  let used = 0;
  for (let i = 0; i <= count; i++) {
    while (used < jumps) {
      const j = readU8(local, last - maskLength - used - 1, c);
      if (!j.ok) return bad('a jump-table entry', `a row of ${rowLength} bytes`);
      if (j.value !== i) break;
      used++;
    }
    const e = readU8(local, entry0 - i, c);
    if (!e.ok) return bad('a variable-offset entry', `a row of ${rowLength} bytes`);
    positions.push(range.start + e.value + used * 256);
  }
  return { ok: true, value: { count, positions, dataLimit: lowest, dataFloor } };
}

export type VarColumnBounds =
  /** The row stores fewer variable columns than this index: null, no diagnostic (R6.4). */
  | { readonly kind: 'absent' }
  | { readonly kind: 'range'; readonly range: ByteRange }
  /** The table's entries place the value outside the row's variable-data area (R6.5). */
  | { readonly kind: 'invalid' };

/** Bounds of variable column `index` (its position among the table's variable columns). */
export function varColumnBounds(table: VarOffsetTable, index: number): VarColumnBounds {
  if (!Number.isSafeInteger(index) || index < 0 || index >= table.count) {
    return { kind: 'absent' };
  }
  const start = table.positions[index];
  const end = table.positions[index + 1];
  if (
    start === undefined ||
    end === undefined ||
    start < table.dataFloor ||
    start > end ||
    end > table.dataLimit
  ) {
    return { kind: 'invalid' };
  }
  return { kind: 'range', range: { start, end } };
}

// ---------------------------------------------------------------------------------------------
// decodeRow and decodeTable (task 8.2).
// ---------------------------------------------------------------------------------------------

/** Source type byte of BOOL: its value is the Null_Mask bit, not Row bytes (R7, R8.1). */
const TYPE_BOOL = 0x01;
/** Bit 0x01 of the column flags: set means the column is stored in the fixed-length area (R6.9). */
const COLUMN_FLAG_FIXED = 0x01;
/** Data Page type byte. */
const PAGE_TYPE_DATA = 0x01;

/** The part of a TDEF column header block that locates the column's bytes in a row. */
export interface RowColumnLayout {
  readonly sourceType: number;
  readonly columnNumber: number;
  readonly flags: number;
  readonly variableTableIndex: number;
  readonly fixedDataOffset: number;
  readonly fixedLength: number;
}

/**
 * What decodeRow hands a column decoder. `data` is the column's byte range in `page`, already
 * bounds-checked against the row, or null for a BOOL column (which has no row bytes). The decoder
 * is called only when the column has a value (`inRow` and `maskBit`), except for BOOL, which is
 * always called because a clear mask bit is the value `false`, not null.
 */
export interface ColumnDecodeInput {
  readonly src: Source;
  readonly page: Page;
  readonly header: RowFormat;
  /** The whole row, page-local. */
  readonly row: ByteRange;
  readonly data: ByteRange | null;
  /** The column number lies below the row's own column count (R6.4). */
  readonly inRow: boolean;
  /** The row's Null_Mask bit for the column. */
  readonly maskBit: boolean;
}

export interface ColumnDecodeResult {
  readonly value: AccessValue;
  readonly diagnostics: Diagnostic[];
}

/**
 * The per-column plan decodeRow consumes. columns/index.ts's `ColumnPlan` satisfies it
 * structurally once its `decode` takes a `ColumnDecodeInput` (the signature in design.md does not
 * carry the null-mask bit or the located byte range).
 */
export interface RowColumnPlan {
  readonly raw: RowColumnLayout;
  readonly decode: (input: ColumnDecodeInput) => ColumnDecodeResult;
}

export interface DecodedRow {
  deleted: boolean;
  /** One per column plan, in plan order. */
  values: AccessValue[];
}

export interface DecodeRowResult {
  readonly row: DecodedRow;
  readonly diagnostics: Diagnostic[];
}

function allNull(columns: readonly RowColumnPlan[], deleted: boolean): DecodedRow {
  return { deleted, values: columns.map(() => null) };
}

/** Decodes the row bytes in `range` of `page`. Failures degrade to null values. */
function decodeRowBytes(
  src: Source,
  page: Page,
  header: RowFormat,
  range: ByteRange,
  columns: readonly RowColumnPlan[],
  deleted: boolean,
): DecodeRowResult {
  const diagnostics: Diagnostic[] = [];
  const countRead = readRowColumnCount(src, page, header, range);
  if (!countRead.ok) {
    diagnostics.push(countRead.diagnostic);
    return { row: allNull(columns, deleted), diagnostics };
  }
  const columnCount = countRead.value;
  const maskRead = readNullMask(src, page, header, range, columnCount);
  if (!maskRead.ok) {
    diagnostics.push(maskRead.diagnostic);
    return { row: allNull(columns, deleted), diagnostics };
  }
  const mask = maskRead.value;
  const fixedBase = range.start + layoutFor(header).countFieldSize;

  // The variable-offset table is read at most once per row, and only when a column needs it.
  let varTable: Read<VarOffsetTable> | null = null;
  let varTableReported = false;

  const values: AccessValue[] = [];
  for (const column of columns) {
    const raw = column.raw;
    const inRow = raw.columnNumber < columnCount;
    const maskBit = nullMaskBit(mask, raw.columnNumber);

    if (raw.sourceType === TYPE_BOOL) {
      const r = column.decode({ src, page, header, row: range, data: null, inRow, maskBit });
      values.push(r.value);
      diagnostics.push(...r.diagnostics);
      continue;
    }
    if (!inRow || !maskBit) {
      values.push(null);
      continue;
    }

    let data: ByteRange | null = null;
    if ((raw.flags & COLUMN_FLAG_FIXED) !== 0) {
      const start = fixedBase + raw.fixedDataOffset;
      const end = start + raw.fixedLength;
      if (
        Number.isSafeInteger(start) &&
        Number.isSafeInteger(end) &&
        raw.fixedDataOffset >= 0 &&
        raw.fixedLength >= 0 &&
        end <= mask.start
      ) {
        data = { start, end };
      } else {
        diagnostics.push(
          diag(
            src,
            page,
            range.start,
            `a fixed column of ${raw.fixedLength} bytes at row offset ${raw.fixedDataOffset} inside the row`,
            `a row of ${range.end - range.start} bytes`,
          ),
        );
      }
    } else {
      varTable ??= readVarOffsetTable(src, page, header, range, mask.length);
      if (!varTable.ok) {
        if (!varTableReported) {
          diagnostics.push(varTable.diagnostic);
          varTableReported = true;
        }
      } else {
        const bounds = varColumnBounds(varTable.value, raw.variableTableIndex);
        if (bounds.kind === 'range') {
          data = bounds.range;
        } else if (bounds.kind === 'invalid') {
          diagnostics.push(
            diag(
              src,
              page,
              range.start,
              `variable column ${raw.variableTableIndex} inside the row's variable data`,
              'offsets outside the row',
            ),
          );
        }
        // 'absent': the row stores fewer variable columns than this index: null, no diagnostic.
      }
    }
    if (data === null) {
      values.push(null);
      continue;
    }
    const r = column.decode({ src, page, header, row: range, data, inRow, maskBit });
    values.push(r.value);
    diagnostics.push(...r.diagnostics);
  }
  return { row: { deleted, values }, diagnostics };
}

/** Follows an overflow pointer. The target slot's own flags are ignored (R6.11). */
function followOverflow(
  src: Source,
  page: Page,
  header: RowFormat,
  slot: RowSlot,
): Read<{ page: Page; range: ByteRange }> {
  const unreadable = (found: string): Read<{ page: Page; range: ByteRange }> => ({
    ok: false,
    diagnostic: makeDiag(
      src,
      code('MDB_OVERFLOW_ROW_UNREADABLE'),
      page.offsetInFile + (slot.range?.start ?? 0),
      'a readable row at the overflow pointer target',
      found,
    ),
  });
  const pointer = readOverflowPointer(src, page, slot);
  if (!pointer.ok) return unreadable('an unreadable overflow pointer');
  const target = pageAt(src, header.pageSize, pointer.value.pageNumber);
  if (target === null) {
    return unreadable(`page ${pointer.value.pageNumber}, which is outside the file`);
  }
  const targetSlot = readRowSlot(src, target, header, pointer.value.rowNumber);
  if (!targetSlot.ok || targetSlot.value.range === null) {
    return unreadable(
      `page ${pointer.value.pageNumber} row ${pointer.value.rowNumber}, which is not readable`,
    );
  }
  return { ok: true, value: { page: target, range: targetSlot.value.range } };
}

function decodeSlot(
  src: Source,
  page: Page,
  header: RowFormat,
  slot: RowSlot,
  columns: readonly RowColumnPlan[],
): DecodeRowResult {
  if (slot.range === null) {
    return {
      row: allNull(columns, slot.deleted),
      diagnostics: [slotOutOfBoundsDiagnostic(src, page, header, slot)],
    };
  }
  if (slot.overflow) {
    const target = followOverflow(src, page, header, slot);
    if (!target.ok) {
      return { row: allNull(columns, slot.deleted), diagnostics: [target.diagnostic] };
    }
    return decodeRowBytes(
      src,
      target.value.page,
      header,
      target.value.range,
      columns,
      slot.deleted,
    );
  }
  return decodeRowBytes(src, page, header, slot.range, columns, slot.deleted);
}

/**
 * Decodes one row of a data page by its row number (R6). A deleted row is returned with
 * `deleted: true` and its values (R6.6). An overflow row is read through its pointer (R6.7), and
 * when the slot is also deleted both apply (R6.8). Never throws.
 */
export function decodeRow(
  src: Source,
  page: Page,
  rowSlotIndex: number,
  columns: readonly RowColumnPlan[],
  header: RowFormat,
): DecodeRowResult {
  const slot = readRowSlot(src, page, header, rowSlotIndex);
  if (!slot.ok) return { row: allNull(columns, false), diagnostics: [slot.diagnostic] };
  return decodeSlot(src, page, header, slot.value, columns);
}

/** The TDEF `num_rows` value and the file offset it was read from (R5.7). */
export interface DeclaredRowCount {
  readonly value: number;
  readonly offset: number;
}

export interface DecodeTableResult {
  /** Every row present in the data pages, deleted rows included, overflow targets excluded. */
  readonly rows: DecodedRow[];
  readonly diagnostics: Diagnostic[];
}

/**
 * A deleted slot whose body is too short to hold what its flags need: zero bytes, or an overflow
 * flag with fewer than the 4 pointer bytes. Slots outside the page (`range: null`) are not empty.
 */
function isEmptyDeletedSlot(slot: RowSlot): boolean {
  if (!slot.deleted || slot.range === null) return false;
  const length = slot.range.end - slot.range.start;
  return length === 0 || (slot.overflow && length < 4);
}

function targetKey(pageNumber: number, rowNumber: number): string {
  return `${pageNumber}:${rowNumber}`;
}

/**
 * Decodes every row of a table (R6). Pass 1 collects the (page, row) target of every overflow
 * pointer across the table's pages (R6.10). Pass 2 decodes the slots, skipping each target as a
 * row of its own whatever its deleted flag says, so a relocated row is returned once and never
 * counted as deleted (R6.11, R6.12). Slots no pointer names are ordinary rows, and deleted ones
 * are returned with `deleted: true`. A deleted slot with no recoverable bytes is not a row; one
 * MDB_DELETED_SLOT_EMPTY warning per table counts them. The declared row count is compared with the rows found and
 * never drives iteration (R5.7).
 */
export function decodeTable(
  src: Source,
  header: RowFormat,
  dataPages: readonly number[],
  columns: readonly RowColumnPlan[],
  declared?: DeclaredRowCount,
): DecodeTableResult {
  const diagnostics: Diagnostic[] = [];
  const rows: DecodedRow[] = [];

  interface PageSlots {
    readonly page: Page;
    readonly slots: readonly RowSlot[];
  }
  const loaded: PageSlots[] = [];
  const targets = new Set<string>();

  // Pass 1: read slots and overflow pointers only. No values are decoded.
  for (const pageNumber of dataPages) {
    const page = pageAt(src, header.pageSize, pageNumber);
    if (page === null) {
      const at = pageNumber * header.pageSize;
      diagnostics.push(
        makeDiag(
          src,
          code('MDB_ROW_BOUNDS_INVALID'),
          Number.isSafeInteger(at) ? at : 0,
          `data page ${pageNumber} inside the file`,
          `a file of ${src.length} bytes`,
        ),
      );
      continue;
    }
    if (pageType(page) !== PAGE_TYPE_DATA) {
      diagnostics.push(
        makeDiag(
          src,
          code('MDB_ROW_BOUNDS_INVALID'),
          page.offsetInFile,
          `data page ${pageNumber} with page type 0x01`,
          `page type ${pageType(page)}`,
        ),
      );
      continue;
    }
    const table = readRowSlots(src, page, header);
    diagnostics.push(...table.diagnostics);
    for (const slot of table.slots) {
      if (!slot.overflow) continue;
      const pointer = readOverflowPointer(src, page, slot);
      if (pointer.ok) targets.add(targetKey(pointer.value.pageNumber, pointer.value.rowNumber));
    }
    loaded.push({ page, slots: table.slots });
  }

  // Pass 2: decode.
  let emptyDeleted = 0;
  let firstEmptyDeletedAt = 0;
  for (const { page, slots } of loaded) {
    for (const slot of slots) {
      if (targets.has(targetKey(page.pageNumber, slot.rowNumber))) continue;
      if (isEmptyDeletedSlot(slot)) {
        // A deleted slot without enough bytes holds nothing to recover: no row, one warning.
        if (emptyDeleted === 0) firstEmptyDeletedAt = page.offsetInFile + (slot.range?.start ?? 0);
        emptyDeleted++;
        continue;
      }
      const result = decodeSlot(src, page, header, slot, columns);
      rows.push(result.row);
      diagnostics.push(...result.diagnostics);
    }
  }

  if (emptyDeleted > 0) {
    diagnostics.push(
      makeDiag(
        src,
        code('MDB_DELETED_SLOT_EMPTY'),
        firstEmptyDeletedAt,
        'a deleted record with recoverable bytes',
        `${emptyDeleted} empty deleted slots`,
      ),
    );
  }

  if (declared !== undefined && declared.value !== rows.length) {
    diagnostics.push(
      makeDiag(
        src,
        code('MDB_RECORD_COUNT_MISMATCH'),
        declared.offset,
        String(rows.length),
        String(declared.value),
      ),
    );
  }
  return { rows, diagnostics };
}
