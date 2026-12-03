import { makeDiag } from '../bytes/diag.js';
import { readU16LE, readU32LE, readU8 } from '../bytes/read.js';
import type { Source } from '../bytes/source.js';
import { makeSource } from '../bytes/source.js';
import type { DiagnosticCode } from '../codes.js';
import type { Diagnostic, ParseResult } from '../result.js';
import { decodeJet3Text, decodeJet4Text, jet3CodepageFor } from './codepage.js';
import type { DatabaseHeader } from './header.js';
import { CODE_PAGE_OFFSET } from './header.js';
import { pageAt, pageType } from './page.js';
import type { RowColumnLayout } from './rows.js';
// Table_Definition_Page (TDEF) parsing (R5).
//
// Layout (Jackcess JetFormat / TableImpl, read as reference only). Every offset below is measured
// from the start of the first TDEF page, so the Jet4 header block is 63 bytes long:
//   0x00      page type, 0x02
//   0x04      u32 next TDEF page, 0 for none
//   0x08      u32 tdef_len
//   0x10      u32 row count (Jet4; 0x0C for Jet3). Includes deleted rows; declared only (R5.7)
//   0x28      u8 table type (0x4E user, 0x53 system)
//   0x29      u16 max columns        0x2B u16 variable column count     0x2D u16 column count
//   0x2F      u32 logical index slots   0x33 u32 real index count
//   0x37      owned-pages usage map pointer   0x3B free-pages usage map pointer (not read here)
//   0x3F      real-index entries, 12 bytes each in Jet4 (8 in Jet3)
//   then      `numCols` column blocks of 25 bytes (18 in Jet3)
//   then      `numCols` names, each a u16 byte length (u8 in Jet3) and the name bytes
//   then      index column blocks, logical index info blocks and index names, never read here (R5.5)
// A continuation page contributes its bytes from offset 8 onward, after the pointer at offset 4.
//
// The index definitions sit in two places. Only the short per-real-index entries lie between the
// header and the column blocks, so they are the only index bytes skipped to reach the columns.
// The 52-byte (Jet4) and 39-byte (Jet3) index column blocks follow the names and are not needed.
//
// Nothing here throws. Every read is checked against the gathered TDEF bytes, loops are bounded
// by the bytes present, and nothing is allocated from a declared count.
/**
 * Codes this module raises, listed here because codes.ts does not register them yet:
 *   MDB_TDEF_UNREADABLE
 *   MDB_TDEF_CHAIN_BROKEN
 *   MDB_TDEF_TRUNCATED
 *   MDB_TDEF_TABLE_TYPE_UNKNOWN
 * Registered in codes.ts by task 22.1.
 */
type TdefCode =
  | 'MDB_TDEF_UNREADABLE'
  | 'MDB_TDEF_CHAIN_BROKEN'
  | 'MDB_TDEF_TRUNCATED'
  | 'MDB_TDEF_TABLE_TYPE_UNKNOWN';
// Same temporary bridge as header.ts. Remove the cast once task 22.1 registers the codes above.
function code(c: TdefCode): DiagnosticCode {
  return c as string as DiagnosticCode;
}
const PAGE_TYPE_TDEF = 0x02;
/** Page offset of the u32 next-page pointer, both engines. */
const NEXT_PAGE_OFFSET = 4;
/** Bytes at the start of a continuation page that are not TDEF content. */
const CONTINUATION_PREFIX = 8;
const TABLE_TYPE_USER = 0x4e;
const TABLE_TYPE_SYSTEM = 0x53;
/** Source type byte of NUMERIC, the only type whose precision and scale bytes are read. */
const TYPE_NUMERIC = 0x10;
/** Source type byte of COMPLEX, the only type that carries a complex id. */
const TYPE_COMPLEX = 0x12;
/** Column flag bit: set means fixed-length storage (R6.9). */
export const COLUMN_FLAG_FIXED = 0x01;
/**
 * Byte offsets and sizes of one engine family. Offsets of the TDEF header and of column block
 * fields are from the start of the page and of the block respectively. A `null` offset means the
 * engine has no such field. Task 18.2 adds or adjusts the Jet3 entry here.
 */
export interface TdefLayout {
  readonly rowCount: number;
  readonly tableType: number;
  readonly maxCols: number;
  readonly numVarCols: number;
  readonly numCols: number;
  readonly numLogicalIndexes: number;
  readonly numRealIndexes: number;
  /** Where the real-index entries start, which is also the header block size. */
  readonly indexDefBlock: number;
  /** Size of one real-index entry between the header and the column blocks. */
  readonly indexEntrySize: number;
  readonly columnBlockSize: number;
  /** Width of the length prefix of a column name. */
  readonly nameLengthSize: 1 | 2;
  readonly columnType: number;
  readonly columnNumber: number;
  readonly columnVariableIndex: number;
  readonly columnPrecision: number;
  readonly columnScale: number;
  readonly columnFlags: number;
  readonly columnExtFlags: number | null;
  readonly columnFixedOffset: number;
  readonly columnLength: number;
  readonly columnComplexId: number | null;
}
const JET4_TDEF_LAYOUT: TdefLayout = {
  rowCount: 16,
  tableType: 40,
  maxCols: 41,
  numVarCols: 43,
  numCols: 45,
  numLogicalIndexes: 47,
  numRealIndexes: 51,
  indexDefBlock: 63,
  indexEntrySize: 12,
  columnBlockSize: 25,
  nameLengthSize: 2,
  columnType: 0,
  columnNumber: 5,
  columnVariableIndex: 7,
  columnPrecision: 11,
  columnScale: 12,
  columnFlags: 15,
  columnExtFlags: 16,
  columnFixedOffset: 21,
  columnLength: 23,
  columnComplexId: null,
};
// Ace is the Jet4 layout plus a complex id at column block offset 11 (Jackcess V2007 and later).
const ACE_TDEF_LAYOUT: TdefLayout = { ...JET4_TDEF_LAYOUT, columnComplexId: 11 };
// Jet3 values are Jackcess's Jet3 format. They are not exercised until task 18.2 adds the writer.
const JET3_TDEF_LAYOUT: TdefLayout = {
  rowCount: 12,
  tableType: 20,
  maxCols: 21,
  numVarCols: 23,
  numCols: 25,
  numLogicalIndexes: 27,
  numRealIndexes: 31,
  indexDefBlock: 43,
  indexEntrySize: 8,
  columnBlockSize: 18,
  nameLengthSize: 1,
  columnType: 0,
  columnNumber: 1,
  columnVariableIndex: 3,
  columnPrecision: 11,
  columnScale: 12,
  columnFlags: 13,
  columnExtFlags: null,
  columnFixedOffset: 14,
  columnLength: 16,
  columnComplexId: null,
};
/** The layout for an engine. UNKNOWN uses the Jet4 layout, as header.ts and rows.ts do. */
export function tdefLayoutFor(engine: DatabaseHeader['engine']): TdefLayout {
  switch (engine) {
    case 'JET3':
      return JET3_TDEF_LAYOUT;
    case 'ACE_2007':
    case 'ACE_2010':
    case 'ACE_2016':
    case 'ACE_2019':
      return ACE_TDEF_LAYOUT;
    default:
      return JET4_TDEF_LAYOUT;
  }
}
export interface TdefHeader {
  tdefLength: number;
  /** The table's stored row count. A declared count only (R5.7). */
  declaredRowCount: number;
  /** 0x4E user, 0x53 system. Any other byte is reported as read. */
  tableType: number;
  maxCols: number;
  numVarCols: number;
  /** The column count the TDEF declares. `rawColumns` can be shorter when bytes are missing. */
  numCols: number;
  numRealIndexes: number;
  numLogicalIndexes: number;
  /** Absolute file offset of the declared row count field, for MDB_RECORD_COUNT_MISMATCH (R5.7). */
  declaredRowCountOffset: number;
}
export interface RawColumnHeader extends RowColumnLayout {
  /** Ext flags byte (Jet4 and Ace, bit 0x01 = compressed text), 0 for Jet3. `flags` bit 0x01 set means fixed. */
  extFlags: number;
  /** NUMERIC only, else 0. */
  scale: number;
  /** NUMERIC only, else 0. */
  precision: number;
  /** COMPLEX columns of Ace engines only, else null. */
  complexId: number | null;
}
export interface TdefParse {
  tdef: TdefHeader;
  /** One entry per complete column block, in TDEF order. */
  rawColumns: RawColumnHeader[];
  /**
   * Names in TDEF order. Names follow all `numCols` blocks, so when fewer blocks are present
   * there are no names. Otherwise names stop at the first one that is cut short.
   */
  columnNames: string[];
}
/** One run of TDEF bytes: `length` bytes at `streamStart` in the gathered stream, at `fileOffset`. */
interface Segment {
  readonly streamStart: number;
  readonly fileOffset: number;
  readonly length: number;
}
/** Maps a position in the gathered TDEF stream to an absolute offset in the input. */
function absoluteOffset(segments: readonly Segment[], pos: number): number {
  let last: Segment | undefined;
  for (const s of segments) {
    if (pos >= s.streamStart) last = s;
    else break;
  }
  if (last === undefined) return 0;
  return last.fileOffset + Math.min(pos - last.streamStart, last.length);
}
interface Gathered {
  readonly stream: Uint8Array;
  readonly segments: Segment[];
  readonly diagnostics: Diagnostic[];
}
/** Follows the next-page chain from `first` and concatenates the TDEF bytes (R5.1, R5.2). */
function gather(
  src: Source,
  pageSize: 2048 | 4096,
  first: NonNullable<ReturnType<typeof pageAt>>,
): Gathered {
  const diagnostics: Diagnostic[] = [];
  const segments: Segment[] = [
    { streamStart: 0, fileOffset: first.offsetInFile, length: first.bytes.length },
  ];
  const chunks: Uint8Array[] = [first.bytes];
  let total = first.bytes.length;
  const visited = new Set<number>([first.pageNumber]);
  const maxPages = Math.floor(src.length / pageSize) + 1;
  let next = readU32LE(makeSource(first.bytes), NEXT_PAGE_OFFSET, code('MDB_TDEF_TRUNCATED'));
  let nextValue = next.ok ? next.value : 0;
  for (let followed = 0; nextValue !== 0 && followed < maxPages; followed++) {
    const page = pageAt(src, pageSize, nextValue);
    if (page === null) {
      diagnostics.push(
        makeDiag(
          src,
          code('MDB_TDEF_TRUNCATED'),
          nextValue * pageSize,
          `TDEF continuation page ${nextValue} inside the file`,
          'page beyond the end of the file',
        ),
      );
      break;
    }
    if (pageType(page) !== PAGE_TYPE_TDEF || visited.has(nextValue)) {
      diagnostics.push(
        makeDiag(
          src,
          code('MDB_TDEF_CHAIN_BROKEN'),
          page.offsetInFile,
          `TDEF continuation page (type 0x02) not read before, page ${nextValue}`,
          visited.has(nextValue)
            ? 'a page already in the chain'
            : `page type 0x${pageType(page).toString(16).toUpperCase().padStart(2, '0')}`,
        ),
      );
      break;
    }
    visited.add(nextValue);
    const body = page.bytes.subarray(Math.min(CONTINUATION_PREFIX, page.bytes.length));
    segments.push({
      streamStart: total,
      fileOffset: page.offsetInFile + CONTINUATION_PREFIX,
      length: body.length,
    });
    chunks.push(body);
    total += body.length;
    next = readU32LE(makeSource(page.bytes), NEXT_PAGE_OFFSET, code('MDB_TDEF_TRUNCATED'));
    nextValue = next.ok ? next.value : 0;
  }
  const stream = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    stream.set(c, at);
    at += c.length;
  }
  return { stream, segments, diagnostics };
}
function hex2(n: number): string {
  return '0x' + n.toString(16).toUpperCase().padStart(2, '0');
}
/** Reads an unsigned value of `width` bytes at `pos` of the stream, or null when it overruns. */
function readAt(s: Source, pos: number, width: 1 | 2 | 4): number | null {
  const c = code('MDB_TDEF_TRUNCATED');
  const r =
    width === 1 ? readU8(s, pos, c) : width === 2 ? readU16LE(s, pos, c) : readU32LE(s, pos, c);
  return r.ok ? r.value : null;
}
function readColumnBlock(
  s: Source,
  at: number,
  layout: TdefLayout,
  complexIdAllowed: boolean,
): RawColumnHeader | null {
  const sourceType = readAt(s, at + layout.columnType, 1);
  const columnNumber = readAt(s, at + layout.columnNumber, 2);
  const variableTableIndex = readAt(s, at + layout.columnVariableIndex, 2);
  const flags = readAt(s, at + layout.columnFlags, 1);
  const fixedDataOffset = readAt(s, at + layout.columnFixedOffset, 2);
  const fixedLength = readAt(s, at + layout.columnLength, 2);
  if (
    sourceType === null ||
    columnNumber === null ||
    variableTableIndex === null ||
    flags === null ||
    fixedDataOffset === null ||
    fixedLength === null
  ) {
    return null;
  }
  const extFlags =
    layout.columnExtFlags === null ? 0 : (readAt(s, at + layout.columnExtFlags, 1) ?? 0);
  const numeric = sourceType === TYPE_NUMERIC;
  const precision = numeric ? (readAt(s, at + layout.columnPrecision, 1) ?? 0) : 0;
  const scale = numeric ? (readAt(s, at + layout.columnScale, 1) ?? 0) : 0;
  const complexId =
    complexIdAllowed && sourceType === TYPE_COMPLEX && layout.columnComplexId !== null
      ? readAt(s, at + layout.columnComplexId, 4)
      : null;
  return {
    sourceType,
    columnNumber,
    flags,
    variableTableIndex,
    fixedDataOffset,
    fixedLength,
    extFlags,
    scale,
    precision,
    complexId,
  };
}
/**
 * Parses the table definition that starts at `firstPageNumber`.
 *
 * Returns `ok: false` only when the first page is missing, is not a TDEF page, or is too short
 * to hold the header fields through the real index count. A broken chain, a missing continuation
 * page, or too few column bytes degrade to warnings and a shorter column list (R5.2, R5.6).
 */
export function parseTableDefinition(
  src: Source,
  header: DatabaseHeader,
  firstPageNumber: number,
): ParseResult<TdefParse> {
  const first = pageAt(src, header.pageSize, firstPageNumber);
  const unreadable = (offset: number, expected: string, found: string): ParseResult<TdefParse> => ({
    ok: false,
    error: makeDiag(src, code('MDB_TDEF_UNREADABLE'), offset, expected, found),
    warnings: [],
  });
  if (first === null) {
    return unreadable(
      Number.isSafeInteger(firstPageNumber) ? firstPageNumber * header.pageSize : 0,
      `TDEF page ${firstPageNumber} inside the file`,
      'page beyond the end of the file',
    );
  }
  if (pageType(first) !== PAGE_TYPE_TDEF) {
    return unreadable(
      first.offsetInFile,
      'a TDEF page (type 0x02)',
      `page type ${hex2(Math.max(pageType(first), 0))}`,
    );
  }
  const layout = tdefLayoutFor(header.engine);
  const { stream, segments, diagnostics } = gather(src, header.pageSize, first);
  const s = makeSource(stream);
  const warnings: Diagnostic[] = [...diagnostics];
  const abs = (pos: number): number => absoluteOffset(segments, pos);
  const needed = layout.numRealIndexes + 4;
  if (stream.length < needed) {
    return unreadable(
      abs(stream.length),
      `at least ${needed} TDEF header bytes`,
      `${stream.length} bytes`,
    );
  }
  const tdefLength = readAt(s, 8, 4) ?? 0;
  const declaredRowCount = readAt(s, layout.rowCount, 4) ?? 0;
  const tableType = readAt(s, layout.tableType, 1) ?? 0;
  const maxCols = readAt(s, layout.maxCols, 2) ?? 0;
  const numVarCols = readAt(s, layout.numVarCols, 2) ?? 0;
  const numCols = readAt(s, layout.numCols, 2) ?? 0;
  const numLogicalIndexes = readAt(s, layout.numLogicalIndexes, 4) ?? 0;
  const numRealIndexes = readAt(s, layout.numRealIndexes, 4) ?? 0;
  if (tableType !== TABLE_TYPE_USER && tableType !== TABLE_TYPE_SYSTEM) {
    warnings.push(
      makeDiag(
        src,
        code('MDB_TDEF_TABLE_TYPE_UNKNOWN'),
        abs(layout.tableType),
        'a table type of 0x4E (user) or 0x53 (system)',
        hex2(tableType),
      ),
    );
  }
  const tdef: TdefHeader = {
    tdefLength,
    declaredRowCount,
    tableType,
    maxCols,
    numVarCols,
    numCols,
    numRealIndexes,
    numLogicalIndexes,
    declaredRowCountOffset: abs(layout.rowCount),
  };
  // Column blocks start after the real-index entries. Both counts come from the file, so the
  // arithmetic is only compared against the bytes present, never used to allocate.
  const blocksStart = layout.indexDefBlock + numRealIndexes * layout.indexEntrySize;
  const complete =
    blocksStart <= stream.length
      ? Math.floor((stream.length - blocksStart) / layout.columnBlockSize)
      : 0;
  const complexAllowed = layout.columnComplexId !== null;
  const rawColumns: RawColumnHeader[] = [];
  for (let i = 0; i < Math.min(numCols, complete); i++) {
    const block = readColumnBlock(
      s,
      blocksStart + i * layout.columnBlockSize,
      layout,
      complexAllowed,
    );
    if (block === null) break;
    rawColumns.push(block);
  }
  if (rawColumns.length < numCols) {
    const stoppedAt = Math.min(
      blocksStart + rawColumns.length * layout.columnBlockSize,
      stream.length,
    );
    warnings.push(
      makeDiag(
        src,
        code('MDB_TDEF_TRUNCATED'),
        abs(stoppedAt),
        `${numCols} column blocks of ${layout.columnBlockSize} bytes`,
        `${rawColumns.length} complete column blocks`,
      ),
    );
    return { ok: true, value: { tdef, rawColumns, columnNames: [] }, warnings };
  }
  const columnNames = readNames(
    src,
    s,
    header,
    layout,
    blocksStart + numCols * layout.columnBlockSize,
    numCols,
    abs,
    warnings,
  );
  return { ok: true, value: { tdef, rawColumns, columnNames }, warnings };
}
function readNames(
  src: Source,
  s: Source,
  header: DatabaseHeader,
  layout: TdefLayout,
  start: number,
  count: number,
  abs: (pos: number) => number,
  warnings: Diagnostic[],
): string[] {
  const names: string[] = [];
  const jet3 = header.engine === 'JET3';
  const codepage = jet3 ? jet3CodepageFor(src, header.codepage, CODE_PAGE_OFFSET).codepage : null;
  let pos = start;
  for (let i = 0; i < count; i++) {
    const length = pos <= s.length ? readAt(s, pos, layout.nameLengthSize) : null;
    const bodyStart = pos + layout.nameLengthSize;
    if (length === null || bodyStart + length > s.length) {
      warnings.push(
        makeDiag(
          src,
          code('MDB_TDEF_TRUNCATED'),
          abs(Math.min(pos, s.length)),
          `${count} column names, name ${i} with ${length ?? layout.nameLengthSize} bytes`,
          `${names.length} complete column names`,
        ),
      );
      break;
    }
    const bytes = s.bytes.subarray(bodyStart, bodyStart + length);
    const decoded =
      codepage === null
        ? decodeJet4Text(src, bytes, abs(bodyStart))
        : decodeJet3Text(src, bytes, abs(bodyStart), codepage);
    names.push(decoded.text);
    warnings.push(...decoded.diagnostics);
    pos = bodyStart + length;
  }
  return names;
}
