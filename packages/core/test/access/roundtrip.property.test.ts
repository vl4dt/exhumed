import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ColumnPlan } from '../../src/access/columns/index.js';
import { planColumn } from '../../src/access/columns/index.js';
import type { DatabaseHeader } from '../../src/access/header.js';
import { parseDatabaseDefinitionPage } from '../../src/access/header.js';
import { decodeTable } from '../../src/access/rows.js';
import { COLUMN_FLAG_FIXED, parseTableDefinition } from '../../src/access/tdef.js';
import type { TdefParse } from '../../src/access/tdef.js';
import type { AccessValue } from '../../src/access/types.js';
import { iterateTablePages } from '../../src/access/usagemap.js';
import { makeSource } from '../../src/bytes/source.js';
import type {
  AccessCellSpec,
  AccessColumnSpec,
  AccessEngine,
  AccessRowSpec,
  AccessSpec,
  LongValueForm,
  OverflowPlacement,
} from '../access-writer/model.js';
import { COLUMN_TYPE_BYTE } from '../access-writer/model.js';
import { writeAccess } from '../access-writer/writer.js';

const RUNS = { numRuns: 150 };

const PAGE_SIZE = 4096;
/** The writer puts MSysObjects on page 2 and the first user table's TDEF on page 3. */
const TABLE_TDEF_PAGE = 3;
/** Offset in the TDEF header of the owned-pages usage-map pointer (row low byte, page above). */
const TDEF_OWNED_POINTER_OFFSET = 55;

const WRITABLE_ENGINES: readonly AccessEngine[] = ['JET4', 'ACE_2007', 'ACE_2010', 'ACE_2016'];

// ---- Expected values, computed here and not by the parser ---------------------------------------

/** `sign`, whole digits, then `scale` fraction digits, from a signed integer scaled by 10^scale. */
function decimalText(scaled: bigint, scale: number): string {
  const negative = scaled < 0n;
  const digits = (negative ? -scaled : scaled).toString().padStart(scale + 1, '0');
  const whole = digits.slice(0, digits.length - scale);
  const fraction = digits.slice(digits.length - scale);
  return (negative ? '-' : '') + whole + (scale > 0 ? '.' + fraction : '');
}

/** Days from 1970-01-01 to a proleptic Gregorian date (Hinnant's civil-days algorithm). */
function daysFromCivil(year: number, month: number, day: number): number {
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const mp = (month + 9) % 12;
  const doy = Math.floor((153 * mp + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

/** Days from the Access epoch 1899-12-30 to 1970-01-01. */
const EPOCH_TO_UNIX_DAYS = 25569;
const MS_PER_DAY = 86_400_000;

function pad(n: number, width: number): string {
  return String(n).padStart(width, '0');
}

interface CivilDateTime {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  ms: number;
}

/** Stored double: whole days, with the time of day added away from zero for dates before 1899-12-30. */
function storedDays(d: CivilDateTime): number {
  const days = daysFromCivil(d.year, d.month, d.day) + EPOCH_TO_UNIX_DAYS;
  const fraction = (((d.hour * 60 + d.minute) * 60 + d.second) * 1000 + d.ms) / MS_PER_DAY;
  return days < 0 ? days - fraction : days + fraction;
}

function datetimeText(d: CivilDateTime): string {
  return (
    `${pad(d.year, 4)}-${pad(d.month, 2)}-${pad(d.day, 2)}` +
    `T${pad(d.hour, 2)}:${pad(d.minute, 2)}:${pad(d.second, 2)}.${pad(d.ms, 3)}`
  );
}

// ---- Generators -----------------------------------------------------------------------------------

interface Pair {
  cell: AccessCellSpec;
  expected: AccessValue;
}

interface ColumnGen {
  spec: Omit<AccessColumnSpec, 'name'>;
  pair: fc.Arbitrary<Pair>;
}

const NULL_PAIR: Pair = { cell: { kind: 'null' }, expected: null };

/** Mostly values, sometimes null. */
function orNull(pair: fc.Arbitrary<Pair>): fc.Arbitrary<Pair> {
  return fc.oneof({ weight: 1, arbitrary: fc.constant(NULL_PAIR) }, { weight: 4, arbitrary: pair });
}

function plain(value: string | number | boolean | Uint8Array, expected: AccessValue): Pair {
  return { cell: { kind: 'value', value }, expected };
}

function numberColumn(
  type: 'BYTE' | 'INT' | 'LONGINT' | 'DOUBLE',
  value: fc.Arbitrary<number>,
): ColumnGen {
  return { spec: { type }, pair: orNull(value.map((v) => plain(v, v))) };
}

const arbFloat32 = fc.float({ noNaN: true });

const arbCivil: fc.Arbitrary<CivilDateTime> = fc.record({
  year: fc.integer({ min: 1, max: 9999 }),
  month: fc.integer({ min: 1, max: 12 }),
  day: fc.integer({ min: 1, max: 28 }),
  hour: fc.integer({ min: 0, max: 23 }),
  minute: fc.integer({ min: 0, max: 59 }),
  second: fc.integer({ min: 0, max: 59 }),
  ms: fc.integer({ min: 0, max: 999 }),
});

const arbBmpUnit = fc.integer({ min: 1, max: 0xd7ff }).map((n) => String.fromCharCode(n));
const arbAstral = fc.integer({ min: 0x10000, max: 0x10ffff }).map((n) => String.fromCodePoint(n));
/** BMP characters below the surrogates, with the occasional surrogate pair. U+FEFF never occurs. */
const arbWideText = (maxLength: number): fc.Arbitrary<string> =>
  fc
    .array(fc.oneof({ weight: 9, arbitrary: arbBmpUnit }, { weight: 1, arbitrary: arbAstral }), {
      maxLength,
    })
    .map((parts) => parts.join(''));
/** Characters U+0001 to U+00FF, the range the compressed form holds. */
const arbLatinText = (maxLength: number): fc.Arbitrary<string> =>
  fc
    .array(
      fc.integer({ min: 1, max: 0xff }).map((n) => String.fromCharCode(n)),
      { maxLength },
    )
    .map((parts) => parts.join(''));

function ucs2(text: string): Uint8Array {
  const out = new Uint8Array(text.length * 2);
  const view = new DataView(out.buffer);
  for (let i = 0; i < text.length; i++) view.setUint16(i * 2, text.charCodeAt(i), true);
  return out;
}

function compressedBytes(text: string): Uint8Array {
  const out = new Uint8Array(2 + text.length);
  out[0] = 0xff;
  out[1] = 0xfe;
  for (let i = 0; i < text.length; i++) out[2 + i] = text.charCodeAt(i);
  return out;
}

const arbForm = fc.constantFrom<LongValueForm>('inline', 'single', 'chained');

/** A Long_Value cell. Empty content is written inline only. */
function longCell(form: LongValueForm, bytes: Uint8Array, chunks: number[]): AccessCellSpec {
  if (bytes.length === 0 || form === 'inline') {
    return { kind: 'long', value: { form: 'inline', bytes } };
  }
  return form === 'single'
    ? { kind: 'long', value: { form, bytes } }
    : { kind: 'long', value: { form, bytes, chunkSizes: chunks } };
}

const arbChunks = fc.array(fc.integer({ min: 1, max: 97 }), { minLength: 1, maxLength: 4 });

function arbMemoPair(): fc.Arbitrary<Pair> {
  const wide = fc.tuple(arbForm, arbWideText(300), arbChunks).map(([form, text, chunks]): Pair => ({
    cell: longCell(form, ucs2(text), chunks),
    expected: text,
  }));
  const compressed = fc
    .tuple(arbForm, arbLatinText(300), arbChunks)
    .map(([form, text, chunks]): Pair => ({
      cell: longCell(form, compressedBytes(text), chunks),
      expected: text,
    }));
  return orNull(fc.oneof(wide, compressed));
}

function arbOlePair(): fc.Arbitrary<Pair> {
  return orNull(
    fc
      .tuple(arbForm, fc.uint8Array({ maxLength: 400 }), arbChunks)
      .map(([form, bytes, chunks]): Pair => ({
        cell: longCell(form, bytes, chunks),
        expected: bytes.slice(),
      })),
  );
}

const arbColumnGen: fc.Arbitrary<ColumnGen> = fc.oneof(
  fc.constant<ColumnGen>({
    spec: { type: 'BOOL' },
    pair: fc.boolean().map((v) => plain(v, v)),
  }),
  fc.constant(numberColumn('BYTE', fc.integer({ min: 0, max: 0xff }))),
  fc.constant(numberColumn('INT', fc.integer({ min: -0x8000, max: 0x7fff }))),
  fc.constant(numberColumn('LONGINT', fc.integer({ min: -0x80000000, max: 0x7fffffff }))),
  fc.constant(numberColumn('DOUBLE', fc.double({ noNaN: true }))),
  fc.constant<ColumnGen>({
    spec: { type: 'FLOAT' },
    pair: orNull(arbFloat32.map((v) => plain(v, v))),
  }),
  fc.constant<ColumnGen>({
    spec: { type: 'MONEY' },
    pair: orNull(
      fc
        .bigInt({ min: -(2n ** 63n), max: 2n ** 63n - 1n })
        .map((n) => plain(decimalText(n, 4), decimalText(n, 4))),
    ),
  }),
  fc.constant<ColumnGen>({
    spec: { type: 'DATETIME' },
    pair: orNull(arbCivil.map((d) => plain(storedDays(d), datetimeText(d)))),
  }),
  fc.constant<ColumnGen>({
    spec: { type: 'REPID' },
    pair: orNull(fc.uuid().map((u) => plain(u, `{${u.toUpperCase()}}`))),
  }),
  fc
    .record({
      scale: fc.integer({ min: 0, max: 8 }),
      storage: fc.constantFrom<'fixed' | 'variable' | undefined>('fixed', 'variable', undefined),
    })
    .map(({ scale, storage }): ColumnGen => {
      const spec: ColumnGen['spec'] = { type: 'NUMERIC', precision: 28, scale };
      if (storage !== undefined) spec.storage = storage;
      return {
        spec,
        pair: orNull(
          fc
            .bigInt({ min: -(10n ** 20n), max: 10n ** 20n })
            .map((n) => plain(decimalText(n, scale), decimalText(n, scale))),
        ),
      };
    }),
  fc.constant<ColumnGen>({
    spec: { type: 'BINARY', length: 255 },
    pair: orNull(fc.uint8Array({ maxLength: 80 }).map((b) => plain(b, b.slice()))),
  }),
  fc
    .record({ fixed: fc.boolean(), width: fc.integer({ min: 1, max: 24 }) })
    .map(({ fixed, width }): ColumnGen => {
      const bytes = fixed
        ? fc.uint8Array({ minLength: width, maxLength: width })
        : fc.uint8Array({ maxLength: 120 });
      return {
        spec: fixed
          ? { type: 'BIGBINARY', storage: 'fixed', length: width }
          : { type: 'BIGBINARY' },
        pair: orNull(bytes.map((b) => plain(b, b.slice()))),
      };
    }),
  fc.record({ compressed: fc.boolean() }).map(({ compressed }): ColumnGen => {
    const text = compressed ? arbLatinText(40) : arbWideText(40);
    // The writer picks the compressed form for a compressed column when every unit fits.
    return {
      spec: compressed ? { type: 'TEXT', compressedText: true } : { type: 'TEXT' },
      pair: orNull(text.map((t) => plain(t, t))),
    };
  }),
  fc.constant<ColumnGen>({ spec: { type: 'MEMO' }, pair: arbMemoPair() }),
  fc.constant<ColumnGen>({ spec: { type: 'OLE' }, pair: arbOlePair() }),
);

interface Generated {
  spec: AccessSpec;
  columns: AccessColumnSpec[];
  expected: AccessValue[][];
}

const arbGenerated: fc.Arbitrary<Generated> = fc
  .record({
    engine: fc.constantFrom(...WRITABLE_ENGINES),
    gens: fc.array(arbColumnGen, { minLength: 1, maxLength: 7 }),
    dataPageCount: fc.integer({ min: 0, max: 3 }),
  })
  .chain(({ engine, gens, dataPageCount }) => {
    const columns: AccessColumnSpec[] = [
      { name: 'Id', type: 'LONGINT' },
      ...gens.map((g, i): AccessColumnSpec => ({ name: `c${i}`, ...g.spec })),
    ];
    const arbRow = fc.record({
      deleted: fc.boolean(),
      overflow: fc.boolean(),
      placement: fc.constantFrom<OverflowPlacement>('unowned', 'owned-deleted'),
      pairs: fc.tuple(...gens.map((g) => g.pair)),
    });
    return fc.array(arbRow, { minLength: 1, maxLength: 20 }).map((draws): Generated => {
      const rows: AccessRowSpec[] = [];
      const expected: AccessValue[][] = [];
      draws.forEach((d, i) => {
        rows.push({
          deleted: d.deleted,
          overflow: d.overflow,
          overflowPlacement: d.placement,
          cells: [{ kind: 'value', value: i }, ...d.pairs.map((p) => p.cell)],
        });
        expected.push([i, ...d.pairs.map((p) => p.expected)]);
      });
      return {
        spec: { engine, tables: [{ name: 'T', columns, rows, dataPageCount }] },
        columns,
        expected,
      };
    });
  });

// ---- Pipeline: header, TDEF, usage map, rows --------------------------------------------------------

function planFor(tdef: TdefParse, header: DatabaseHeader): ColumnPlan[] {
  return tdef.rawColumns.map((raw, i) => {
    const name = tdef.columnNames[i];
    return planColumn(raw, header, name === undefined ? {} : { name });
  });
}

interface Recovered {
  tdef: TdefParse;
  warnings: string[];
  pages: number[];
  usageDiagnostics: string[];
  rows: ReturnType<typeof decodeTable>['rows'];
  tableDiagnostics: string[];
}

function recover(bytes: Uint8Array): Recovered {
  const src = makeSource(bytes);
  const headerResult = parseDatabaseDefinitionPage(src);
  if (!headerResult.ok) return expect.unreachable('writer output has a readable header');
  const header = headerResult.value;
  const tdefResult = parseTableDefinition(src, header, TABLE_TDEF_PAGE);
  if (!tdefResult.ok) return expect.unreachable('writer output has a readable TDEF');
  const tdef = tdefResult.value;

  const pointerBits = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(
    TABLE_TDEF_PAGE * PAGE_SIZE + TDEF_OWNED_POINTER_OFFSET,
    true,
  );
  const usage = iterateTablePages(src, header, TABLE_TDEF_PAGE, {
    rowNumber: pointerBits & 0xff,
    pageNumber: pointerBits >>> 8,
  });
  const decoded = decodeTable(
    src,
    { engine: header.engine, pageSize: header.pageSize },
    usage.pageNumbers,
    planFor(tdef, header),
    { value: tdef.tdef.declaredRowCount, offset: tdef.tdef.declaredRowCountOffset },
  );
  return {
    tdef,
    warnings: tdefResult.warnings.map((d) => d.code),
    pages: usage.pageNumbers,
    usageDiagnostics: usage.diagnostics.map((d) => d.code),
    rows: decoded.rows,
    tableDiagnostics: decoded.diagnostics.map((d) => d.code),
  };
}

function expectedFixed(spec: AccessColumnSpec): boolean {
  switch (spec.type) {
    case 'BOOL':
    case 'BYTE':
    case 'INT':
    case 'LONGINT':
    case 'MONEY':
    case 'FLOAT':
    case 'DOUBLE':
    case 'DATETIME':
    case 'REPID':
      return true;
    case 'NUMERIC':
    case 'BIGBINARY':
      return spec.storage === 'fixed';
    default:
      return false;
  }
}

// ---- Properties -----------------------------------------------------------------------------------

describe('write, parse, decode round trip', () => {
  // Feature: access-parser, Property 2: Round-trip fidelity
  // **Validates: Requirements 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.9, 6.10, 6.11, 6.12, 7.1, 7.4, 8.1, 9.1, 9.2, 10.1, 10.2, 10.3, 10.6, 11.2, 11.3, 11.4, 11.6, 12.1, 12.2, 12.4, 14.1, 14.3**
  it('returns every written value, null and empty kept apart, deleted flags kept, targets once', () => {
    fc.assert(
      fc.property(arbGenerated, ({ spec, columns, expected }) => {
        const written = writeAccess(spec);
        expect(written.problems).toEqual([]);
        const table = spec.tables[0];
        if (table === undefined) return;
        const before = written.bytes.slice();
        const got = recover(written.bytes);

        // Input bytes are not touched.
        expect(written.bytes).toEqual(before);

        // TDEF: names, source types and the fixed flag come back as written.
        expect(got.warnings).toEqual([]);
        expect(got.tdef.columnNames).toEqual(columns.map((c) => c.name));
        expect(got.tdef.rawColumns.map((c) => c.sourceType)).toEqual(
          columns.map((c) => COLUMN_TYPE_BYTE[c.type]),
        );
        expect(got.tdef.rawColumns.map((c) => (c.flags & COLUMN_FLAG_FIXED) !== 0)).toEqual(
          columns.map(expectedFixed),
        );
        columns.forEach((c, i) => {
          if (c.type === 'NUMERIC') expect(got.tdef.rawColumns[i]?.scale).toBe(c.scale);
        });

        // Rows: each written row once, in order, with no diagnostics (this also covers the
        // declared row count, which includes deleted rows and excludes overflow targets).
        expect(got.usageDiagnostics).toEqual([]);
        expect(got.tableDiagnostics).toEqual([]);
        expect(got.rows.length).toBe(table.rows.length);
        got.rows.forEach((row, i) => {
          expect(row.deleted).toBe(table.rows[i]?.deleted);
          expect(row.values).toEqual(expected[i]);
        });
        // Deleted count: the writer's deleted rows only, never a relocated row's target slot.
        expect(got.rows.filter((r) => r.deleted).length).toBe(
          table.rows.filter((r) => r.deleted).length,
        );

        // Decoding again gives the same result.
        expect(recover(written.bytes).rows).toEqual(got.rows);
      }),
      RUNS,
    );
  });

  // Feature: access-parser, Property 2: Round-trip fidelity
  // **Validates: Requirements 6.9, 7.4**
  it('stores NUMERIC variable by default, fixed on request, and BIGBINARY as plain bytes', () => {
    const columns: AccessColumnSpec[] = [
      { name: 'V', type: 'NUMERIC', precision: 10, scale: 2 },
      { name: 'F', type: 'NUMERIC', precision: 10, scale: 2, storage: 'fixed' },
      { name: 'B', type: 'BIGBINARY' },
    ];
    const bytes = Uint8Array.from([1, 2, 3]);
    const written = writeAccess({
      engine: 'JET4',
      tables: [
        {
          name: 'T',
          columns,
          rows: [
            {
              deleted: false,
              cells: [
                { kind: 'value', value: '1.50' },
                { kind: 'value', value: '-0.05' },
                { kind: 'value', value: bytes },
              ],
            },
          ],
        },
      ],
    });
    expect(written.problems).toEqual([]);
    const got = recover(written.bytes);
    expect(got.tdef.rawColumns.map((c) => c.flags & COLUMN_FLAG_FIXED)).toEqual([0, 1, 0]);
    expect(got.rows.map((r) => r.values)).toEqual([['1.50', '-0.05', bytes]]);
  });
});
