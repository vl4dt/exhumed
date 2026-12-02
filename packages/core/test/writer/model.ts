// Test-only DBF writer: model and top-level assembly (design.md 9.1).
//
// Independent of the parser. Nothing here imports from `src/`. The writer is not exported from
// the package and is excluded from the `files` list.
//
// Plug-in points for the sibling writer tasks
// -------------------------------------------
// writeDbf(spec, hooks?) delegates three jobs through `WriterHooks`. Each has a stub in
// `stubHooks` so this file works alone. Later tasks replace one stub each and wire the
// replacement into `defaultHooks` (a one-line change per task), or tests pass `hooks` explicitly.
//
//   13.2 test/writer/cells.ts    export `encodeCell: CellEncoder`
//        Writes the `column.length` bytes of one field: the valid and empty form for each of
//        C N F L D M I O B Y T @. Returns `{ ok: false, problem }` for a value the format cannot
//        carry. For M and memo-B columns it reads `ctx.memoPointer` and `ctx.memoPointerEncoding`.
//        The stub writes space-padding for `null` cells and rejects every `value` cell.
//        The VFP `_NullFlags` bytes, the deletion flag, and the null-bit order (R3.9) are written
//        by this file, not by the cell encoder.
//   13.3 test/writer/memo.ts     export `buildMemo: MemoBuilder`
//        Builds the sidecar bytes for a `MemoSpec` and returns the block number of each block, in
//        `memo.blocks` order. The stub rejects every non-empty `MemoSpec`.
//   13.4 test/writer/codepage.ts export `textEncoderFor: (languageDriver) => TextEncodeFn`
//        Inverse codepage encoder built from `test/data/*.json`. The stub encodes ASCII
//        (0x00-0x7F) only and reports anything else as unencodable.
//
// No hook throws. A hook reports failure through its result, and `writeDbf` collects the text in
// `WriteResult.problems`. Output is still produced on a best-effort basis, so tests that need a
// clean write assert `problems` is empty.

import { buildMemo } from './memo.js';
import { encodeCell } from './cells.js';
import { textEncoderFor } from './codepage.js';
import {
  defaultVersionByte,
  planLayout,
  writeHeaderAndDescriptors,
  type Layout,
} from './header.js';

export type Family = 'DBASE_III' | 'DBASE_IV' | 'FOXPRO_2' | 'VFP';

/** Descriptor type characters the writer can produce. */
export type ColumnType = 'C' | 'N' | 'F' | 'L' | 'D' | 'M' | 'I' | 'O' | 'B' | 'Y' | 'T' | '@';

export interface ColumnSpec {
  /** ASCII, at most 11 bytes. Empty is allowed so that quirk files can be written. */
  name: string;
  type: ColumnType;
  /** Field width in bytes. Written to descriptor byte 16 (see `clipperExtended`). */
  length: number;
  /** Descriptor byte 17. Ignored for a Clipper-extended `C` column. */
  decimals: number;
  /** VFP only. Sets descriptor flag 0x02 and assigns the next `_NullFlags` bit. */
  nullable: boolean;
}

/** Same shape as the parser's `DbfValue`, declared here to keep the writer independent. */
export type CellValue = string | number | boolean | Uint8Array | null;

export type CellSpec =
  /** Empty form for the type, or the null flag bit in a nullable VFP column. */
  | { kind: 'null' }
  | { kind: 'value'; value: CellValue }
  /** Exact field bytes, written as given. For hostile or undecodable field content. */
  | { kind: 'raw'; bytes: Uint8Array };

export interface RowSpec {
  deleted: boolean;
  /** One entry per `TableSpec.columns` entry. A missing entry is treated as `{ kind: 'null' }`. */
  cells: CellSpec[];
}

export interface MemoBlockSpec {
  /** `[row index, column index]` into `TableSpec.rows` and `TableSpec.columns`. */
  pointerOwner: [row: number, col: number];
  /** Block content, already encoded. */
  data: Uint8Array;
  /** `.fpt` block type. 1 is text. Ignored for `.dbt`. */
  fptType?: number;
}

export interface MemoSpec {
  format: 'dbt3' | 'dbt4' | 'fpt';
  blockSize: number;
  blocks: MemoBlockSpec[];
}

export interface TableSpec {
  family: Family;
  /** Version byte. Defaults from `defaultVersionByte(family, hasMemoColumn)`. */
  versionByte?: number;
  languageDriver: number;
  columns: ColumnSpec[];
  rows: RowSpec[];
  eofMarker: boolean;
  /** VFP only: write the 263-byte backlink area after the descriptor terminator. */
  vfpBacklink: boolean;
  /** `C` columns over 255 bytes use descriptor byte 17 as the high length byte. */
  clipperExtended: boolean;
  /** Overrides for the declared header values. The body is not changed. */
  header: {
    declaredRecordCount?: number;
    declaredHeaderLength?: number;
    declaredRecordLength?: number;
  };
  /** Last-update date bytes (YY, MM, DD). Defaults to 24, 1, 1. */
  lastUpdate?: [yy: number, mm: number, dd: number];
  memo?: MemoSpec;
}

export interface WriteResult {
  dbf: Uint8Array;
  memo?: Uint8Array;
  /** Reasons the spec could not be written faithfully. Empty for a clean write. */
  problems: string[];
}

// ---- Hook interfaces -------------------------------------------------------------------------

export type TextEncodeResult = { ok: true; bytes: Uint8Array } | { ok: false; problem: string };
export type TextEncodeFn = (text: string) => TextEncodeResult;

export interface CellContext {
  family: Family;
  /** Index into `TableSpec.rows`. */
  row: number;
  /** Index into `TableSpec.columns`. */
  col: number;
  /** Encodes text with the codepage selected by the table's language driver. */
  encodeText: TextEncodeFn;
  /** Block number for this cell from the memo builder, or undefined when no block is owned. */
  memoPointer: number | undefined;
  /** `u32le` for VFP with a 4-byte field, otherwise ASCII digits (R10.3). */
  memoPointerEncoding: 'ascii' | 'u32le';
}

export type CellEncodeResult = { ok: true; bytes: Uint8Array } | { ok: false; problem: string };

/** Returns exactly `column.length` bytes for the cell. `cell.kind` is `null` or `value`. */
export type CellEncoder = (
  column: ColumnSpec,
  cell: { kind: 'null' } | { kind: 'value'; value: CellValue },
  ctx: CellContext,
) => CellEncodeResult;

export type MemoBuildResult =
  { ok: true; bytes: Uint8Array; blockNumbers: number[] } | { ok: false; problem: string };

/** `blockNumbers[i]` is the block number written into the pointers of `memo.blocks[i]`. */
export type MemoBuilder = (memo: MemoSpec) => MemoBuildResult;

export interface WriterHooks {
  encodeCell: CellEncoder;
  buildMemo: MemoBuilder;
  textEncoderFor: (languageDriver: number) => TextEncodeFn;
}

const SPACE = 0x20;

const stubEncodeCell: CellEncoder = (column, cell) => {
  if (cell.kind === 'value') {
    return {
      ok: false,
      problem: `cell encoder not installed (task 13.2): column "${column.name}" type ${column.type}`,
    };
  }
  return { ok: true, bytes: new Uint8Array(column.length).fill(SPACE) };
};

const stubBuildMemo: MemoBuilder = (memo) => {
  if (memo.blocks.length === 0) return { ok: true, bytes: new Uint8Array(0), blockNumbers: [] };
  return { ok: false, problem: 'memo writer not installed (task 13.3)' };
};

const stubTextEncoderFor = (_languageDriver: number): TextEncodeFn => {
  return (text) => {
    const bytes = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (c > 0x7f) {
        return { ok: false, problem: `U+${c.toString(16).toUpperCase()} is not ASCII (task 13.4)` };
      }
      bytes[i] = c;
    }
    return { ok: true, bytes };
  };
};

/** Placeholders for tasks 13.2 to 13.4. Each task swaps its entry in `defaultHooks`. */
export const stubHooks: WriterHooks = {
  encodeCell: stubEncodeCell,
  buildMemo: stubBuildMemo,
  textEncoderFor: stubTextEncoderFor,
};

export const defaultHooks: WriterHooks = { ...stubHooks, buildMemo, encodeCell, textEncoderFor };

// ---- Version bytes ---------------------------------------------------------------------------

export { defaultVersionByte };

// ---- writeDbf --------------------------------------------------------------------------------

function memoKey(row: number, col: number): string {
  return `${row},${col}`;
}

function encodeNullFlags(bits: boolean[], length: number): Uint8Array {
  // Bit k is the least-significant-bit-first bit of byte floor(k / 8) (R3.9).
  const out = new Uint8Array(length);
  for (let k = 0; k < bits.length; k++) {
    if (bits[k] === true) {
      const idx = k >> 3;
      if (idx < out.length) out[idx] = (out[idx] ?? 0) | (1 << (k & 7));
    }
  }
  return out;
}

export function writeDbf(spec: TableSpec, hooks: WriterHooks = defaultHooks): WriteResult {
  const problems: string[] = [];
  const layout: Layout = planLayout(spec, problems);
  const visibleCount = spec.columns.length;

  // Memo sidecar first: it assigns the block numbers the pointers need.
  let memoBytes: Uint8Array | undefined;
  const pointers = new Map<string, number>();
  if (spec.memo !== undefined) {
    const built = hooks.buildMemo(spec.memo);
    if (built.ok) {
      memoBytes = built.bytes;
      spec.memo.blocks.forEach((block, i) => {
        const key = memoKey(block.pointerOwner[0], block.pointerOwner[1]);
        const n = built.blockNumbers[i];
        if (n === undefined) {
          problems.push(`memo builder returned no block number for block ${i}`);
        } else if (pointers.has(key)) {
          problems.push(`memo block ${i}: cell ${key} already owns a block`);
        } else {
          pointers.set(key, n);
        }
      });
    } else {
      problems.push(built.problem);
      memoBytes = new Uint8Array(0);
    }
  }

  const header = writeHeaderAndDescriptors(spec, layout, problems);
  const recordLength = layout.recordLength;
  const total = layout.headerLength + spec.rows.length * recordLength + (spec.eofMarker ? 1 : 0);
  const dbf = new Uint8Array(total);
  dbf.set(header.subarray(0, Math.min(header.length, layout.headerLength)), 0);

  const encodeText = hooks.textEncoderFor(spec.languageDriver);

  spec.rows.forEach((row, r) => {
    const base = layout.headerLength + r * recordLength;
    dbf[base] = row.deleted ? 0x2a : SPACE;
    if (row.cells.length > visibleCount) {
      problems.push(`row ${r}: ${row.cells.length} cells for ${visibleCount} columns`);
    }
    const nullBits: boolean[] = [];

    for (let c = 0; c < visibleCount; c++) {
      const column = spec.columns[c];
      const colLayout = layout.columns[c];
      if (column === undefined || colLayout === undefined) continue;
      const cell: CellSpec = row.cells[c] ?? { kind: 'null' };
      const at = base + colLayout.offset;

      if (colLayout.nullBit !== null) nullBits[colLayout.nullBit] = cell.kind === 'null';

      let field: Uint8Array;
      if (cell.kind === 'raw') {
        field = cell.bytes;
      } else {
        const pointer = pointers.get(memoKey(r, c));
        const ctx: CellContext = {
          family: spec.family,
          row: r,
          col: c,
          encodeText,
          memoPointer: pointer,
          memoPointerEncoding: spec.family === 'VFP' && column.length === 4 ? 'u32le' : 'ascii',
        };
        const result = hooks.encodeCell(column, cell, ctx);
        if (result.ok) {
          field = result.bytes;
        } else {
          problems.push(`row ${r}, column "${column.name}": ${result.problem}`);
          field = new Uint8Array(0);
        }
      }
      if (field.length !== colLayout.length) {
        if (field.length > 0 || cell.kind === 'raw') {
          problems.push(
            `row ${r}, column "${column.name}": field is ${field.length} bytes, expected ${colLayout.length}`,
          );
        }
        const fixed = new Uint8Array(colLayout.length).fill(SPACE);
        fixed.set(field.subarray(0, colLayout.length));
        field = fixed;
      }
      dbf.set(field, at);
    }

    if (layout.nullFlags !== null) {
      const flags = encodeNullFlags(nullBits, layout.nullFlags.length);
      dbf.set(flags, base + layout.nullFlags.offset);
    }
  });

  if (spec.eofMarker) dbf[total - 1] = 0x1a;

  const result: WriteResult = { dbf, problems };
  if (memoBytes !== undefined) result.memo = memoBytes;
  return result;
}
