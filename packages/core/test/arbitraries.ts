// Generators for the DBF parser property tests (design.md 9.2).
//
// Everything is composed from fast-check combinators so that shrinking works. There are no
// hand-written random loops.
//
// The file has two sections:
//   1. VALID-FILE ARBITRARIES (task 14.1)  tables the test writer can encode without `problems`,
//      each paired with the table a correct parse must return.
//   2. DAMAGE AND HOSTILE-INPUT ARBITRARIES (task 14.2)  appended after the end marker of
//      section 1.

import fc from 'fast-check';
import type { DbfColumn, DbfTable, DbfValue } from '../src/dbf/types.js';
import { definedBytes, encode, encodableChars, type WriterCodepage } from './writer/codepage.js';
import { planLayout } from './writer/header.js';
import {
  writeDbf,
  type CellSpec,
  type ColumnSpec,
  type ColumnType,
  type Family,
  type MemoBlockSpec,
  type RowSpec,
  type TableSpec,
} from './writer/model.js';

// =================================================================================================
// SECTION 1: VALID-FILE ARBITRARIES (task 14.1)
// =================================================================================================

export const FAMILIES: readonly Family[] = ['DBASE_III', 'DBASE_IV', 'FOXPRO_2', 'VFP'];

/** Language driver byte (R9.1) and the codepage it selects. */
export interface LanguageDriver {
  byte: number;
  codepage: WriterCodepage;
}

export const LANGUAGE_DRIVERS: readonly LanguageDriver[] = [
  { byte: 0x01, codepage: 'CP437' },
  { byte: 0x02, codepage: 'CP850' },
  { byte: 0x03, codepage: 'CP1252' },
  { byte: 0x64, codepage: 'CP852' },
  { byte: 0x65, codepage: 'CP866' },
];

/** Version bytes that R1.1 to R1.4 map to each family. */
const VERSION_BYTES: Readonly<Record<Family, readonly number[]>> = {
  DBASE_III: [0x03, 0x83],
  DBASE_IV: [0x04, 0x7b, 0x8b, 0x8e],
  FOXPRO_2: [0x02, 0xf5, 0xfb],
  VFP: [0x30, 0x31, 0x32],
};

const COLUMN_TYPES: Readonly<Record<Family, readonly ColumnType[]>> = {
  DBASE_III: ['C', 'N', 'L', 'D', 'M'],
  DBASE_IV: ['C', 'N', 'F', 'L', 'D', 'M'],
  FOXPRO_2: ['C', 'N', 'F', 'L', 'D', 'M'],
  VFP: ['C', 'N', 'F', 'L', 'D', 'M', 'I', 'O', 'B', 'Y', 'T', '@'],
};

/** Types whose empty form reads back as `null` (R4.3, R5.2, R5.6, R5.9, R10.4). */
const HAS_EMPTY_FORM: ReadonlySet<ColumnType> = new Set<ColumnType>([
  'N',
  'F',
  'L',
  'D',
  'M',
  'T',
  '@',
]);

export interface TableOptions {
  /** Families to draw from. Default: all four. */
  families?: readonly Family[];
  /** Default 8. */
  maxColumns?: number;
  /** Default 40. */
  maxRows?: number;
  /** Allow `M` columns. Default true. */
  memo?: boolean;
  /**
   * Fix the EOF marker. Default: true, so a generated file is complete. `false` writes a file
   * that ends at the last record. A table with no columns never gets one.
   */
  eofMarker?: boolean;
}

/** A generated table spec and the table a correct parse of its bytes returns. */
export interface GeneratedTable {
  spec: TableSpec;
  expected: ExpectedTable;
}

export interface ExpectedTable {
  table: DbfTable;
  /**
   * Codes a clean parse emits, in parser emit order: `DBF_NO_FIELDS` for a table with no
   * columns, then `DBF_EOF_MARKER_MISSING` when the file carries no marker. A table with no
   * columns never carries one, so it gets both. Otherwise empty.
   */
  warningCodes: string[];
}

export interface ValidFile extends GeneratedTable {
  dbf: Uint8Array;
  memo?: Uint8Array;
  /** Writer problems. Always empty for a generated file. */
  problems: string[];
}

// ---- Text ------------------------------------------------------------------------------------

interface CharSets {
  /** Characters for `C` values: encoded byte is 0x20 or above. */
  field: string[];
  /** Characters for memo text: the same plus CR and LF. */
  memo: string[];
}

const charSets = new Map<WriterCodepage, CharSets>();

function charsFor(codepage: WriterCodepage): CharSets {
  const cached = charSets.get(codepage);
  if (cached !== undefined) return cached;
  const field = encodableChars(codepage).filter((ch) => {
    const r = encode(ch, codepage);
    return r.ok && r.bytes.length === 1 && (r.bytes[0] ?? 0) >= 0x20;
  });
  const memo = [...field, '\r', '\n'].filter((ch) => encode(ch, codepage).ok);
  const sets: CharSets = { field, memo };
  charSets.set(codepage, sets);
  return sets;
}

function arbText(chars: readonly string[], maxLength: number): fc.Arbitrary<string> {
  return fc.array(fc.constantFrom(...chars), { maxLength }).map((a) => a.join(''));
}

/** `C` value: at most `length` bytes, no trailing space (it would read back as padding, R5.1). */
function arbCharacterValue(length: number, codepage: WriterCodepage): fc.Arbitrary<string> {
  return arbText(charsFor(codepage).field, length).map((s) => s.replace(/ +$/, ''));
}

function arbMemoText(codepage: WriterCodepage): fc.Arbitrary<string> {
  const chars = charsFor(codepage).memo;
  return fc.oneof(
    { weight: 4, arbitrary: arbText(chars, 40) },
    { weight: 1, arbitrary: arbText(chars, 600) },
  );
}

// ---- Columns ---------------------------------------------------------------------------------

const NAME_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_'.split('');

/** ASCII, 1-10 bytes, never the reserved VFP name `_NullFlags`. */
const arbName: fc.Arbitrary<string> = fc
  .array(fc.constantFrom(...NAME_CHARS), { minLength: 1, maxLength: 10 })
  .map((a) => a.join(''))
  .filter((n) => n.toLowerCase() !== '_nullflags');

interface Shape {
  length: number;
  decimals: number;
}

function arbShape(type: ColumnType, family: Family): fc.Arbitrary<Shape> {
  switch (type) {
    case 'C':
      return fc
        .oneof(
          { weight: 4, arbitrary: fc.integer({ min: 1, max: 40 }) },
          { weight: 1, arbitrary: fc.integer({ min: 41, max: 254 }) },
        )
        .map((length) => ({ length, decimals: 0 }));
    case 'N':
    case 'F':
      // At most 15 digits, so no precision-loss warning (R5.5). Decimals leave room for the
      // sign, the point, and a leading zero.
      return fc
        .integer({ min: 1, max: 15 })
        .chain((length) =>
          fc
            .integer({ min: 0, max: Math.min(6, Math.max(0, length - 3)) })
            .map((decimals) => ({ length, decimals })),
        );
    case 'M':
      // VFP reads a 4-byte pointer as u32 and any other width as ASCII digits (R10.3).
      return (family === 'VFP' ? fc.constantFrom(4, 10) : fc.constant(10)).map((length) => ({
        length,
        decimals: 0,
      }));
    case 'L':
      return fc.constant({ length: 1, decimals: 0 });
    case 'I':
      return fc.constant({ length: 4, decimals: 0 });
    default:
      // D, O, B, Y, T, @
      return fc.constant({ length: 8, decimals: 0 });
  }
}

function arbColumnOf(family: Family, allowMemo: boolean): fc.Arbitrary<ColumnSpec> {
  const types = COLUMN_TYPES[family].filter((t) => allowMemo || t !== 'M');
  return fc.constantFrom(...types).chain((type) =>
    fc
      .record({
        name: arbName,
        shape: arbShape(type, family),
        nullable: family === 'VFP' ? fc.boolean() : fc.constant(false),
      })
      .map(({ name, shape, nullable }) => ({
        name,
        type,
        length: shape.length,
        decimals: shape.decimals,
        nullable,
      })),
  );
}

/** A column the writer can encode for `family`. `nullable` is set only for VFP. */
export function arbColumn(family: Family): fc.Arbitrary<ColumnSpec> {
  return arbColumnOf(family, true);
}

// ---- Cell values -----------------------------------------------------------------------------

function pad(n: number, width: number): string {
  return String(n).padStart(width, '0');
}

const arbDateText: fc.Arbitrary<string> = fc.oneof(
  fc
    .tuple(
      fc.integer({ min: 1, max: 9999 }),
      fc.integer({ min: 1, max: 12 }),
      fc.integer({ min: 1, max: 28 }),
    )
    .map(([y, m, d]) => `${pad(y, 4)}-${pad(m, 2)}-${pad(d, 2)}`),
  fc.constantFrom('0001-01-01', '1900-02-28', '2000-02-29', '2024-02-29', '9999-12-31'),
);

const arbDateTimeText: fc.Arbitrary<string> = fc
  .tuple(
    arbDateText,
    fc.integer({ min: 0, max: 23 }),
    fc.integer({ min: 0, max: 59 }),
    fc.integer({ min: 0, max: 59 }),
    fc.integer({ min: 0, max: 999 }),
  )
  .map(([date, h, m, s, ms]) => `${date}T${pad(h, 2)}:${pad(m, 2)}:${pad(s, 2)}.${pad(ms, 3)}`);

const INT64_MIN = -(2n ** 63n);
const INT64_MAX = 2n ** 63n - 1n;

const arbCurrencyText: fc.Arbitrary<string> = fc
  .bigInt({ min: INT64_MIN, max: INT64_MAX })
  .map((scaled) => {
    const abs = scaled < 0n ? -scaled : scaled;
    const sign = scaled < 0n ? '-' : '';
    return `${sign}${abs / 10000n}.${String(abs % 10000n).padStart(4, '0')}`;
  });

/** A number the writer writes exactly into an `N` or `F` field of this shape. */
function arbNumeric(column: ColumnSpec): fc.Arbitrary<number> {
  const digits = column.length - 1 - (column.decimals > 0 ? 1 : 0);
  const max = 10 ** digits - 1;
  return fc.integer({ min: max === 0 ? 0 : -max, max }).map((k) => k / 10 ** column.decimals);
}

/** A non-null value of the column's type, in the form the parser returns. */
function arbValue(column: ColumnSpec, codepage: WriterCodepage): fc.Arbitrary<DbfValue> {
  switch (column.type) {
    case 'C':
      return arbCharacterValue(column.length, codepage);
    case 'N':
    case 'F':
      return arbNumeric(column);
    case 'L':
      return fc.boolean();
    case 'D':
      return arbDateText;
    case 'M':
      return arbMemoText(codepage);
    case 'I':
      return fc.integer({ min: -2147483648, max: 2147483647 });
    case 'O':
    case 'B':
      // The parser returns 0 for -0 (R4.7), so the expected value is never -0.
      return fc.double({ noNaN: true, noDefaultInfinity: true }).map((v) => (v === 0 ? 0 : v));
    case 'Y':
      return arbCurrencyText;
    case 'T':
    case '@':
      return arbDateTimeText;
  }
}

/**
 * A cell value. `null` appears only where the writer can carry it: a nullable VFP column, or a
 * type with an empty form. A `C` cell is never `null` outside a nullable column, because blank
 * `C` reads back as `""`.
 */
function arbCellValue(column: ColumnSpec, codepage: WriterCodepage): fc.Arbitrary<DbfValue> {
  const value = arbValue(column, codepage);
  if (!column.nullable && !HAS_EMPTY_FORM.has(column.type)) return value;
  return fc.oneof(
    { weight: 1, arbitrary: fc.constant<DbfValue>(null) },
    { weight: 4, arbitrary: value },
  );
}

// ---- Table -----------------------------------------------------------------------------------

type MemoFormat = 'dbt3' | 'dbt4' | 'fpt';

function arbMemoFormat(family: Family): fc.Arbitrary<MemoFormat> {
  switch (family) {
    case 'DBASE_III':
      return fc.constant<MemoFormat>('dbt3');
    case 'DBASE_IV':
      return fc.constantFrom<MemoFormat[]>('dbt3', 'dbt4');
    case 'FOXPRO_2':
    case 'VFP':
      return fc.constant<MemoFormat>('fpt');
  }
}

interface Base {
  family: Family;
  versionByte: number;
  driver: LanguageDriver;
  columns: ColumnSpec[];
  eofMarker: boolean;
  vfpBacklink: boolean;
  memoFormat: MemoFormat;
  /** `.dbt` is always 512. `.fpt` takes any size. */
  fptBlockSize: number;
}

function arbBase(family: Family, opts: TableOptions): fc.Arbitrary<Base> {
  return fc.record({
    family: fc.constant(family),
    versionByte: fc.constantFrom(...VERSION_BYTES[family]),
    driver: fc.constantFrom(...LANGUAGE_DRIVERS),
    columns: fc.uniqueArray(arbColumnOf(family, opts.memo !== false), {
      maxLength: opts.maxColumns ?? 8,
      // Names are unique ASCII case-insensitively (R3.6).
      selector: (c) => c.name.toLowerCase(),
    }),
    eofMarker: opts.eofMarker === undefined ? fc.constant(true) : fc.constant(opts.eofMarker),
    vfpBacklink: fc.boolean(),
    memoFormat: arbMemoFormat(family),
    fptBlockSize: fc.constantFrom(1, 33, 64, 512, 1024, 4096),
  });
}

interface GeneratedRow {
  deleted: boolean;
  values: DbfValue[];
}

function arbRow(
  columns: readonly ColumnSpec[],
  codepage: WriterCodepage,
): fc.Arbitrary<GeneratedRow> {
  return fc.record({
    deleted: fc.oneof(
      { weight: 4, arbitrary: fc.constant(false) },
      { weight: 1, arbitrary: fc.constant(true) },
    ),
    values: fc.tuple(...columns.map((c) => arbCellValue(c, codepage))),
  });
}

const NORMALIZED_TYPE: Readonly<Record<ColumnType, DbfColumn['type']>> = {
  C: 'string',
  N: 'number',
  F: 'float',
  L: 'boolean',
  D: 'date',
  M: 'memo',
  I: 'integer',
  O: 'double',
  B: 'double', // only VFP columns are generated with `B`
  Y: 'currency',
  T: 'datetime',
  '@': 'datetime',
};

function assemble(base: Base, rows: readonly GeneratedRow[]): GeneratedTable {
  const { family, columns } = base;
  const codepage = base.driver.codepage;

  const specRows: RowSpec[] = rows.map((row) => ({
    deleted: row.deleted,
    cells: row.values.map((value): CellSpec =>
      value === null ? { kind: 'null' } : { kind: 'value', value },
    ),
  }));

  const blocks: MemoBlockSpec[] = [];
  rows.forEach((row, r) => {
    columns.forEach((column, c) => {
      const value = row.values[c];
      if (column.type === 'M' && typeof value === 'string') {
        const encoded = encode(value, codepage);
        blocks.push({
          pointerOwner: [r, c],
          data: encoded.ok ? encoded.bytes : new Uint8Array(0),
        });
      }
    });
  });

  const hasMemoColumn = columns.some((c) => c.type === 'M');
  const spec: TableSpec = {
    family,
    versionByte: base.versionByte,
    languageDriver: base.driver.byte,
    columns,
    rows: specRows,
    // With no columns a record is one byte, and the marker would parse as a record (R6.3).
    eofMarker: base.eofMarker && columns.length > 0,
    vfpBacklink: family === 'VFP' && base.vfpBacklink,
    clipperExtended: false,
    header: {},
    ...(hasMemoColumn
      ? {
          memo: {
            format: base.memoFormat,
            blockSize: base.memoFormat === 'fpt' ? base.fptBlockSize : 512,
            blocks,
          },
        }
      : {}),
  };

  const layout = planLayout(spec, []);
  const layoutSizes = {
    recordCount: rows.length,
    headerLength: layout.headerLength,
    recordLength: layout.recordLength,
  };
  const table: DbfTable = {
    version: { byte: base.versionByte, family },
    header: {
      declared: { ...layoutSizes },
      computed: { ...layoutSizes },
      languageDriver: base.driver.byte,
      codepage,
    },
    columns: columns.map((c, index) => ({
      index,
      name: c.name,
      sourceType: c.type,
      type: NORMALIZED_TYPE[c.type],
      length: c.length,
      decimals: c.decimals,
      nullable: c.nullable,
    })),
    rows: rows.map((row) => ({ deleted: row.deleted, values: [...row.values] })),
  };

  return {
    spec,
    expected: {
      table,
      warningCodes: [
        ...(columns.length === 0 ? ['DBF_NO_FIELDS'] : []),
        ...(spec.eofMarker ? [] : ['DBF_EOF_MARKER_MISSING']),
      ],
    },
  };
}

/**
 * A table spec (0-8 columns, 0-40 rows by default) with the table a correct parse returns.
 * Covers the four families, the five language drivers, memo columns with `.dbt` and `.fpt`,
 * deleted flags, the EOF marker on and off, VFP null flags and the VFP backlink.
 */
export function arbTable(opts: TableOptions = {}): fc.Arbitrary<GeneratedTable> {
  const families = opts.families ?? FAMILIES;
  const maxRows = opts.maxRows ?? 40;
  return fc
    .constantFrom(...families)
    .chain((family) => arbBase(family, opts))
    .chain((base) =>
      fc
        .array(arbRow(base.columns, base.driver.codepage), { maxLength: maxRows })
        .map((rows) => assemble(base, rows)),
    );
}

/** Encodes a generated table with the test writer. */
export function toValidFile(table: GeneratedTable): ValidFile {
  const written = writeDbf(table.spec);
  const file: ValidFile = { ...table, dbf: written.dbf, problems: written.problems };
  if (written.memo !== undefined) file.memo = written.memo;
  return file;
}

export function arbValidFileWith(opts: TableOptions = {}): fc.Arbitrary<ValidFile> {
  return arbTable(opts).map(toValidFile);
}

/** `writeDbf(arbTable())` with the bytes, the memo sidecar, and the expected table. */
export const arbValidFile: fc.Arbitrary<ValidFile> = arbValidFileWith();

// =================================================================================================
// END OF SECTION 1: VALID-FILE ARBITRARIES
// =================================================================================================
// SECTION 2 (task 14.2) goes below this line.

// =================================================================================================
// SECTION 2: DAMAGE AND HOSTILE-INPUT ARBITRARIES (task 14.2)
// =================================================================================================
//
// A mutation is a plain data record. Positions are non-negative integers reduced modulo the
// current buffer length when the mutation is applied, so a mutation is meaningful for any file and
// shrinks toward small values. `applyMutation` is pure and never changes its input.

// ---- Byte helpers ----------------------------------------------------------------------------

function concatBytes(...parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  parts.reduce((at, p) => {
    out.set(p, at);
    return at + p.length;
  }, 0);
  return out;
}

export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

function wrap(at: number, length: number): number {
  return length === 0 ? 0 : at % length;
}

/** Writes `value` little-endian into `size` bytes at `offset`. No-op if it does not fit. */
function putLE(out: Uint8Array, offset: number, size: number, value: number): void {
  if (offset + size > out.length) return;
  for (let i = 0; i < size; i++) out[offset + i] = Math.floor(value / 2 ** (8 * i)) % 256;
}

/**
 * Offsets of the 32-byte field descriptors that precede the first `0x0D` at a descriptor
 * boundary, and the offset of that terminator (`-1` if the scan reaches the end first).
 */
export function scanDescriptors(bytes: Uint8Array): { offsets: number[]; terminator: number } {
  const offsets: number[] = [];
  let p = 32;
  while (p + 32 <= bytes.length && bytes[p] !== 0x0d) {
    offsets.push(p);
    p += 32;
  }
  return { offsets, terminator: p < bytes.length && bytes[p] === 0x0d ? p : -1 };
}

// ---- Mutations of the .dbf -------------------------------------------------------------------

export type HeaderField =
  'recordCount' | 'headerLength' | 'recordLength' | 'version' | 'languageDriver' | 'reserved';

export const HEADER_FIELDS: Readonly<Record<HeaderField, { offset: number; size: number }>> = {
  version: { offset: 0, size: 1 },
  recordCount: { offset: 4, size: 4 },
  headerLength: { offset: 8, size: 2 },
  recordLength: { offset: 10, size: 2 },
  reserved: { offset: 12, size: 4 },
  languageDriver: { offset: 29, size: 1 },
};

export type FieldValue = { kind: 'zero' } | { kind: 'max' } | { kind: 'random'; value: number };

export type Mutation =
  | { kind: 'flipBytes'; at: number; mask: number; count: number }
  | { kind: 'headerField'; field: HeaderField; value: FieldValue }
  | { kind: 'descriptorLength'; index: number; length: 0 | 255 | 65535 }
  | { kind: 'deleteRange'; at: number; length: number }
  | { kind: 'duplicateRange'; at: number; length: number }
  | { kind: 'insertBytes'; at: number; bytes: number[] }
  | { kind: 'setVersion'; version: number }
  | { kind: 'removeTerminator' }
  | { kind: 'appendJunk'; bytes: number[] };

const arbPosition: fc.Arbitrary<number> = fc.integer({ min: 0, max: 0x7fffffff });
const arbByte: fc.Arbitrary<number> = fc.integer({ min: 0, max: 255 });
const arbJunk: fc.Arbitrary<number[]> = fc.array(arbByte, { minLength: 1, maxLength: 16 });
const HEADER_FIELD_NAMES = Object.keys(HEADER_FIELDS) as HeaderField[];

const arbFieldValue: fc.Arbitrary<FieldValue> = fc.oneof(
  fc.constant<FieldValue>({ kind: 'zero' }),
  fc.constant<FieldValue>({ kind: 'max' }),
  fc.integer({ min: 0, max: 0xffffffff }).map((value): FieldValue => ({ kind: 'random', value })),
);

/** One damaging edit (design.md 9.2). */
export const arbMutation: fc.Arbitrary<Mutation> = fc.oneof(
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant<'flipBytes'>('flipBytes'),
      at: arbPosition,
      mask: fc.integer({ min: 1, max: 255 }),
      count: fc.integer({ min: 1, max: 4 }),
    }),
  },
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant<'headerField'>('headerField'),
      field: fc.constantFrom(...HEADER_FIELD_NAMES),
      value: arbFieldValue,
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant<'descriptorLength'>('descriptorLength'),
      index: arbPosition,
      length: fc.constantFrom<(0 | 255 | 65535)[]>(0, 255, 65535),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant<'deleteRange'>('deleteRange'),
      at: arbPosition,
      length: fc.integer({ min: 1, max: 300 }),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant<'duplicateRange'>('duplicateRange'),
      at: arbPosition,
      length: fc.integer({ min: 1, max: 300 }),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant<'insertBytes'>('insertBytes'),
      at: arbPosition,
      bytes: arbJunk,
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({ kind: fc.constant<'setVersion'>('setVersion'), version: arbByte }),
  },
  { weight: 1, arbitrary: fc.constant<Mutation>({ kind: 'removeTerminator' }) },
  {
    weight: 1,
    arbitrary: fc.record({ kind: fc.constant<'appendJunk'>('appendJunk'), bytes: arbJunk }),
  },
);

function fieldValue(value: FieldValue, size: number): number {
  switch (value.kind) {
    case 'zero':
      return 0;
    case 'max':
      return 2 ** (8 * size) - 1;
    case 'random':
      return value.value % 2 ** (8 * size);
  }
}

/** Applies one mutation to a copy of `bytes`. */
export function applyMutation(bytes: Uint8Array, m: Mutation): Uint8Array {
  const out = bytes.slice();
  switch (m.kind) {
    case 'flipBytes': {
      const start = wrap(m.at, out.length);
      for (let i = 0; i < m.count && out.length > 0; i++) {
        const at = (start + i) % out.length;
        out[at] = (out[at] ?? 0) ^ m.mask;
      }
      return out;
    }
    case 'headerField': {
      const { offset, size } = HEADER_FIELDS[m.field];
      putLE(out, offset, size, fieldValue(m.value, size));
      return out;
    }
    case 'descriptorLength': {
      const { offsets } = scanDescriptors(out);
      const at = offsets[wrap(m.index, offsets.length)];
      if (at === undefined) return out;
      // Byte 16 is the length. Byte 17 is the decimals, or the high length byte for Clipper.
      out[at + 16] = m.length === 0 ? 0 : 255;
      if (m.length === 65535) out[at + 17] = 255;
      return out;
    }
    case 'deleteRange': {
      const start = wrap(m.at, out.length);
      return concatBytes(
        out.subarray(0, start),
        out.subarray(Math.min(out.length, start + m.length)),
      );
    }
    case 'duplicateRange': {
      const start = wrap(m.at, out.length);
      const end = Math.min(out.length, start + m.length);
      return concatBytes(out.subarray(0, end), out.subarray(start, end), out.subarray(end));
    }
    case 'insertBytes': {
      const start = wrap(m.at, out.length);
      return concatBytes(out.subarray(0, start), Uint8Array.from(m.bytes), out.subarray(start));
    }
    case 'setVersion':
      putLE(out, 0, 1, m.version);
      return out;
    case 'removeTerminator': {
      const { terminator } = scanDescriptors(out);
      if (terminator >= 0) out[terminator] = 0x20;
      return out;
    }
    case 'appendJunk': {
      const marker = out[out.length - 1] === 0x1a ? [] : [0x1a];
      return concatBytes(out, Uint8Array.from([...marker, ...m.bytes]));
    }
  }
}

// ---- Mutations of the memo sidecar -----------------------------------------------------------

export type MemoFormatName = 'dbt3' | 'dbt4' | 'fpt';

export type MemoMutation =
  | { kind: 'shorten'; at: number }
  | { kind: 'blockSizeZero' }
  | { kind: 'dropBlocks' }
  | { kind: 'clearTerminators' }
  | { kind: 'hugeBlockLength' }
  | { kind: 'flipBytes'; at: number; mask: number };

const MEMO_HEADER_SIZE = 512;

export const arbMemoMutation: fc.Arbitrary<MemoMutation> = fc.oneof(
  fc.record({ kind: fc.constant<'shorten'>('shorten'), at: arbPosition }),
  fc.constant<MemoMutation>({ kind: 'blockSizeZero' }),
  fc.constant<MemoMutation>({ kind: 'dropBlocks' }),
  fc.constant<MemoMutation>({ kind: 'clearTerminators' }),
  fc.constant<MemoMutation>({ kind: 'hugeBlockLength' }),
  fc.record({
    kind: fc.constant<'flipBytes'>('flipBytes'),
    at: arbPosition,
    mask: fc.integer({ min: 1, max: 255 }),
  }),
);

/**
 * Applies one memo mutation to a copy of `memo`.
 * - `shorten` cuts the file at a position, so some pointers lie past the end.
 * - `blockSizeZero` zeroes the block-size field (`.fpt` offset 6, `.dbt` IV offset 20).
 * - `dropBlocks` keeps only the 512-byte header, so every pointer lies past the end.
 * - `clearTerminators` replaces every `0x1A` with a space, removing `.dbt` text terminators.
 * - `hugeBlockLength` writes `0xFFFFFFFF` at +4 of the first block (the length field in `.fpt`
 *   and in the `.dbt` IV form), a declared length far past the end.
 */
export function applyMemoMutation(
  memo: Uint8Array,
  m: MemoMutation,
  format: MemoFormatName,
): Uint8Array {
  const out = memo.slice();
  switch (m.kind) {
    case 'shorten':
      return out.slice(0, wrap(m.at, out.length));
    case 'blockSizeZero':
      if (format === 'fpt') {
        putLE(out, 6, 2, 0);
      } else {
        putLE(out, 20, 2, 0);
      }
      return out;
    case 'dropBlocks':
      return out.slice(0, MEMO_HEADER_SIZE);
    case 'clearTerminators':
      return out.map((b) => (b === 0x1a ? 0x20 : b));
    case 'hugeBlockLength':
      putLE(out, MEMO_HEADER_SIZE + 4, 4, 0xffffffff);
      return out;
    case 'flipBytes': {
      if (out.length === 0) return out;
      const at = wrap(m.at, out.length);
      out[at] = (out[at] ?? 0) ^ m.mask;
      return out;
    }
  }
}

// ---- Damaged files ---------------------------------------------------------------------------

/**
 * A damaged file. `original` is the valid file the damage started from, with its expected table,
 * so later properties can compare a damaged parse against the undamaged one.
 */
export interface DamagedFile {
  original: ValidFile;
  dbf: Uint8Array;
  memo?: Uint8Array;
  mutations: Mutation[];
  memoMutations: MemoMutation[];
}

function memoFormatOf(file: ValidFile): MemoFormatName {
  return file.spec.memo?.format ?? 'dbt3';
}

function damage(
  original: ValidFile,
  mutations: readonly Mutation[],
  memoMutations: readonly MemoMutation[],
): DamagedFile {
  const dbf = mutations.reduce<Uint8Array>(
    (bytes, m) => applyMutation(bytes, m),
    original.dbf.slice(),
  );
  const format = memoFormatOf(original);
  const result: DamagedFile = {
    original,
    dbf,
    mutations: [...mutations],
    memoMutations: [...memoMutations],
  };
  if (original.memo !== undefined) {
    result.memo = memoMutations.reduce<Uint8Array>(
      (memo, m) => applyMemoMutation(memo, m, format),
      original.memo.slice(),
    );
  }
  return result;
}

export function differsFromOriginal(file: DamagedFile): boolean {
  return (
    !sameBytes(file.dbf, file.original.dbf) ||
    (file.original.memo !== undefined &&
      file.memo !== undefined &&
      !sameBytes(file.memo, file.original.memo))
  );
}

/**
 * A valid file with 1-3 mutations applied to the `.dbf`, and 0-2 memo mutations when the file has
 * a memo sidecar. Mutations that leave every byte unchanged are filtered out.
 */
export const arbDamagedFile: fc.Arbitrary<DamagedFile> = arbValidFile
  .chain((original) =>
    fc
      .record({
        mutations: fc.array(arbMutation, { minLength: 1, maxLength: 3 }),
        memoMutations:
          original.memo === undefined
            ? fc.constant<MemoMutation[]>([])
            : fc.array(arbMemoMutation, { maxLength: 2 }),
      })
      .map(({ mutations, memoMutations }) => damage(original, mutations, memoMutations)),
  )
  .filter(differsFromOriginal);

/**
 * A valid file with a memo sidecar whose memo is damaged by 1-3 memo mutations. The `.dbf` is
 * unchanged. Mutations that leave the memo unchanged are filtered out.
 */
export const arbMemoDamage: fc.Arbitrary<DamagedFile> = arbValidFile
  .filter((file) => file.memo !== undefined && file.memo.length > 0)
  .chain((original) =>
    fc
      .array(arbMemoMutation, { minLength: 1, maxLength: 3 })
      .map((memoMutations) => damage(original, [], memoMutations)),
  )
  .filter(differsFromOriginal);

// ---- Random and hostile input ----------------------------------------------------------------

export const arbRandomBytes: fc.Arbitrary<Uint8Array> = fc.uint8Array({ maxLength: 4096 });

const KNOWN_VERSION_BYTES: readonly number[] = Object.values(VERSION_BYTES).flat();

/** A 32-byte header with a known version byte and plausible lengths, then a random body. */
export const arbHeaderPlusBody: fc.Arbitrary<Uint8Array> = fc
  .record({
    version: fc.constantFrom(...KNOWN_VERSION_BYTES),
    recordCount: fc.integer({ min: 0, max: 1000 }),
    descriptors: fc.integer({ min: 0, max: 8 }),
    recordLength: fc.integer({ min: 1, max: 300 }),
    driver: fc.constantFrom(0, ...LANGUAGE_DRIVERS.map((d) => d.byte)),
    body: fc.uint8Array({ maxLength: 1024 }),
  })
  .map(({ version, recordCount, descriptors, recordLength, driver, body }) => {
    const header = new Uint8Array(32);
    putLE(header, 0, 1, version);
    putLE(header, 4, 4, recordCount);
    putLE(header, 8, 2, 33 + 32 * descriptors);
    putLE(header, 10, 2, recordLength);
    putLE(header, 29, 1, driver);
    return concatBytes(header, body);
  });

/** The hostile values written into a header, kept so tests can check what was generated. */
export interface HostileInput {
  bytes: Uint8Array;
  recordCount: number;
  headerLength: number;
  recordLength: number;
  /** Set when the first descriptor's length bytes were overwritten. */
  descriptorLength?: 0 | 255 | 65535;
}

/**
 * Header fields set to hostile values: count `0xFFFFFFFF` (also `0x80000000` and `0`), header
 * length and record length `0` or `65535`, optionally a descriptor length of `0`, `255` or `65535`.
 * The valid descriptor block follows, then a random body.
 */
export const arbHostileHeader: fc.Arbitrary<HostileInput> = fc
  .record({
    file: arbValidFile,
    recordCount: fc.oneof(
      { weight: 4, arbitrary: fc.constant(0xffffffff) },
      { weight: 1, arbitrary: fc.constantFrom(0x80000000, 0) },
    ),
    headerLength: fc.constantFrom(0, 65535),
    recordLength: fc.constantFrom(0, 65535),
    descriptorLength: fc.option(fc.constantFrom<(0 | 255 | 65535)[]>(0, 255, 65535), {
      nil: undefined,
    }),
    body: fc.uint8Array({ maxLength: 512 }),
  })
  .map(({ file, recordCount, headerLength, recordLength, descriptorLength, body }) => {
    const { terminator } = scanDescriptors(file.dbf);
    const block = file.dbf.slice(0, terminator >= 0 ? terminator + 1 : 32);
    putLE(block, 4, 4, recordCount);
    putLE(block, 8, 2, headerLength);
    putLE(block, 10, 2, recordLength);
    const head =
      descriptorLength === undefined
        ? block
        : applyMutation(block, { kind: 'descriptorLength', index: 0, length: descriptorLength });
    const result: HostileInput = {
      bytes: concatBytes(head, body),
      recordCount,
      headerLength,
      recordLength,
    };
    if (descriptorLength !== undefined) result.descriptorLength = descriptorLength;
    return result;
  });

/** Two arbitrary pads for the subarray-equivalence property. */
export const arbPadding: fc.Arbitrary<{ before: Uint8Array; after: Uint8Array }> = fc.record({
  before: fc.uint8Array({ maxLength: 64 }),
  after: fc.uint8Array({ maxLength: 64 }),
});

/** Bytes drawn only from those the codepage defines. */
export function arbCodepageBytes(codepage: WriterCodepage): fc.Arbitrary<Uint8Array> {
  return fc
    .array(fc.constantFrom(...definedBytes(codepage)), { maxLength: 256 })
    .map((bytes) => Uint8Array.from(bytes));
}
