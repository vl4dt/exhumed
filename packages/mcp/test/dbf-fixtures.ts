/**
 * Shared test helpers: hand-built minimal DBF bytes. Test only; never ships.
 *
 * STABLE API. Sibling test files depend on it; extend it, do not change it.
 *
 *   buildDbf({ columns, rows })            -> { dbf, memo? }
 *   arbDbfTable                            -> fc.Arbitrary<DbfTableSpec>
 *   arbDbfFixture                          -> fc.Arbitrary<DbfFixture>   (built bytes)
 *   damage(bytes, cut)                     -> bytes.slice(0, cut)
 *
 * Layout written (dBase III, version byte 0x03, or 0x83 with a memo column):
 *   header 32 bytes, 32-byte descriptors, 0x0D terminator, records
 *   (1 deletion-flag byte + fields), trailing 0x1A.
 *   Language driver byte 0x03 (Windows 1252).
 *   Memo: .dbt with a 512-byte header block, one 512-byte-aligned block per
 *   non-null memo, text ended by 0x1A 0x1A. Memo field holds the block
 *   number as 10 right-aligned ASCII digits; blank means no memo.
 *
 * Column kinds: 'C' (character), 'N' (numeric, integer), 'L' (logical),
 * 'D' (date YYYYMMDD), 'M' (memo). Cell values: string | number | boolean |
 * null; `null` writes blanks. Strings are restricted to printable ASCII by the
 * arbitrary, so every codepage decodes them identically.
 */
import * as fc from 'fast-check';

export type ColumnKind = 'C' | 'N' | 'L' | 'D' | 'M';

export interface ColumnSpec {
  readonly name: string; // 1 to 10 chars, [A-Z][A-Z0-9_]*
  readonly kind: ColumnKind;
  /** Field length for C and N. Ignored for L (1), D (8), M (10). */
  readonly length: number;
}

export type CellValue = string | number | boolean | null;

export interface RowSpec {
  readonly deleted: boolean;
  readonly cells: readonly CellValue[];
}

export interface DbfTableSpec {
  readonly columns: readonly ColumnSpec[];
  readonly rows: readonly RowSpec[];
}

export interface DbfFixture {
  readonly spec: DbfTableSpec;
  readonly dbf: Uint8Array;
  /** Present only when the table has an 'M' column. */
  readonly memo: Uint8Array | undefined;
}

const MEMO_BLOCK = 512;

function fieldLength(c: ColumnSpec): number {
  switch (c.kind) {
    case 'L':
      return 1;
    case 'D':
      return 8;
    case 'M':
      return 10;
    default:
      return c.length;
  }
}

function ascii(text: string): number[] {
  return [...text].map((ch) => ch.charCodeAt(0) & 0x7f);
}

function pad(text: string, length: number, right: boolean): number[] {
  const clipped = text.slice(0, length);
  const fill = ' '.repeat(length - clipped.length);
  return ascii(right ? fill + clipped : clipped + fill);
}

/** Builds the DBF (and .dbt when a memo column exists) for `spec`. */
export function buildDbf(spec: DbfTableSpec): { dbf: Uint8Array; memo: Uint8Array | undefined } {
  const { columns, rows } = spec;
  const lengths = columns.map(fieldLength);
  const recordLength = 1 + lengths.reduce((a, b) => a + b, 0);
  const headerLength = 32 + 32 * columns.length + 1;
  const hasMemo = columns.some((c) => c.kind === 'M');

  const memoBlocks: number[][] = [];
  const out: number[] = new Array<number>(32).fill(0);
  out[0] = hasMemo ? 0x83 : 0x03;
  out[1] = 24; // 2024-01-01
  out[2] = 1;
  out[3] = 1;
  const view = (n: number, at: number, size: number): void => {
    for (let i = 0; i < size; i++) out[at + i] = Math.floor(n / 2 ** (8 * i)) & 0xff;
  };
  view(rows.length, 4, 4);
  view(headerLength, 8, 2);
  view(recordLength, 10, 2);
  out[29] = 0x03;

  columns.forEach((c, i) => {
    const d = new Array<number>(32).fill(0);
    ascii(c.name.slice(0, 10)).forEach((b, k) => (d[k] = b));
    d[11] = c.kind.charCodeAt(0);
    d[16] = lengths[i] ?? 0;
    out.push(...d);
  });
  out.push(0x0d);

  for (const row of rows) {
    out.push(row.deleted ? 0x2a : 0x20);
    columns.forEach((c, i) => {
      const len = lengths[i] ?? 0;
      const v = row.cells[i] ?? null;
      switch (c.kind) {
        case 'C':
          out.push(...pad(v === null ? '' : String(v), len, false));
          break;
        case 'N':
          out.push(...pad(v === null ? '' : String(v), len, true));
          break;
        case 'L':
          out.push(v === null ? 0x3f : v === true ? 0x54 : 0x46);
          break;
        case 'D':
          out.push(...pad(typeof v === 'string' ? v : '', 8, false));
          break;
        case 'M': {
          if (typeof v !== 'string' || v === '') {
            out.push(...pad('', 10, true));
            break;
          }
          const block = memoBlocks.length + 1;
          const bytes = [...ascii(v), 0x1a, 0x1a];
          while (bytes.length % MEMO_BLOCK !== 0) bytes.push(0);
          memoBlocks.push(bytes);
          out.push(...pad(String(block), 10, true));
          break;
        }
      }
    });
  }
  out.push(0x1a);

  let memo: Uint8Array | undefined;
  if (hasMemo) {
    const header = new Array<number>(MEMO_BLOCK).fill(0);
    const next = memoBlocks.length + 1;
    for (let i = 0; i < 4; i++) header[i] = Math.floor(next / 2 ** (8 * i)) & 0xff;
    memo = Uint8Array.from([...header, ...memoBlocks.flat()]);
  }
  return { dbf: Uint8Array.from(out), memo };
}

export function buildFixture(spec: DbfTableSpec): DbfFixture {
  return { spec, ...buildDbf(spec) };
}

/** Returns the first `cut` bytes (clamped to the input length). */
export function damage(bytes: Uint8Array, cut: number): Uint8Array {
  return bytes.slice(0, Math.max(0, Math.min(cut, bytes.length)));
}

/** A one-column, one-row table. Handy for example tests. */
export const SMALL_SPEC: DbfTableSpec = {
  columns: [
    { name: 'NAME', kind: 'C', length: 8 },
    { name: 'QTY', kind: 'N', length: 5 },
  ],
  rows: [{ deleted: false, cells: ['Ada', 3] }],
};

/** SMALL_SPEC plus a memo column; `memo` holds the .dbt bytes. */
export const SMALL_MEMO_SPEC: DbfTableSpec = {
  columns: [
    { name: 'NAME', kind: 'C', length: 8 },
    { name: 'NOTES', kind: 'M', length: 10 },
  ],
  rows: [
    { deleted: false, cells: ['Ada', 'first note'] },
    { deleted: true, cells: ['Bob', null] },
  ],
};

const arbPrintable = (maxLength: number): fc.Arbitrary<string> =>
  fc.stringMatching(new RegExp(`^[A-Za-z0-9 .,-]{0,${String(maxLength)}}$`));

const arbColumnKind = fc.constantFrom<ColumnKind>('C', 'N', 'L', 'D', 'M');

function arbCell(c: ColumnSpec): fc.Arbitrary<CellValue> {
  switch (c.kind) {
    case 'C':
      return fc.option(arbPrintable(c.length), { nil: null });
    case 'N':
      return fc.option(fc.integer({ min: 0, max: 10 ** Math.min(c.length, 9) - 1 }), { nil: null });
    case 'L':
      return fc.option(fc.boolean(), { nil: null });
    case 'D':
      return fc.option(
        fc
          .tuple(
            fc.integer({ min: 1950, max: 2030 }),
            fc.integer({ min: 1, max: 12 }),
            fc.integer({ min: 1, max: 28 }),
          )
          .map(
            ([y, m, d]) => `${String(y)}${String(m).padStart(2, '0')}${String(d).padStart(2, '0')}`,
          ),
        { nil: null },
      );
    case 'M':
      return fc.option(arbPrintable(40), { nil: null });
  }
}

/** Generated table: 1-5 columns with unique names, 0-6 rows. Shrinks toward small tables. */
export const arbDbfTable: fc.Arbitrary<DbfTableSpec> = fc
  .array(
    fc.record({
      kind: arbColumnKind,
      length: fc.integer({ min: 1, max: 12 }),
    }),
    { minLength: 1, maxLength: 5 },
  )
  .map((cols) =>
    cols.map((c, i): ColumnSpec => ({ name: `COL${String(i)}`, kind: c.kind, length: c.length })),
  )
  .chain((columns) =>
    fc
      .array(
        fc.record({
          deleted: fc.boolean(),
          cells: fc.tuple(...columns.map(arbCell)),
        }),
        { maxLength: 6 },
      )
      .map((rows): DbfTableSpec => ({ columns, rows })),
  );

/** Generated table already built into bytes. */
export const arbDbfFixture: fc.Arbitrary<DbfFixture> = arbDbfTable.map(buildFixture);
