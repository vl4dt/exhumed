import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { DecodedRow, RowColumnPlan, RowFormat } from '../../src/access/rows.js';
import { decodeTable } from '../../src/access/rows.js';
import type { AccessValue } from '../../src/access/types.js';
import { makeSource } from '../../src/bytes/source.js';
import type {
  AccessCellSpec,
  AccessColumnSpec,
  AccessColumnType,
  AccessEngine,
  AccessRowSpec,
  AccessSpec,
  OverflowPlacement,
} from '../access-writer/model.js';
import { COLUMN_TYPE_BYTE } from '../access-writer/model.js';
import { writeAccess } from '../access-writer/writer.js';

const RUNS = { numRuns: 150 };

const PAGE_SIZE = 4096;
/** TDEF page of the first user table: the writer puts MSysObjects on page 2, then this table. */
const TABLE_TDEF_PAGE = 3;
const TYPE_BOOL = 0x01;
const FLAG_FIXED = 0x01;

const WRITABLE_ENGINES: readonly AccessEngine[] = ['JET4', 'ACE_2007', 'ACE_2010', 'ACE_2016'];

// ---- Column plan: a raw-bytes decoder, BOOL through the mask bit --------------------------------

const FIXED_WIDTH: Readonly<Partial<Record<AccessColumnType, number>>> = {
  BOOL: 1,
  BYTE: 1,
  INT: 2,
  LONGINT: 4,
  DOUBLE: 8,
  DATETIME: 8,
};

function planFor(columns: readonly AccessColumnSpec[]): RowColumnPlan[] {
  let fixedOffset = 0;
  let varIndex = 0;
  return columns.map((spec, columnNumber): RowColumnPlan => {
    const width = FIXED_WIDTH[spec.type];
    const sourceType = COLUMN_TYPE_BYTE[spec.type];
    let fixedDataOffset = 0;
    let variableTableIndex = 0;
    if (width !== undefined) {
      // BOOL occupies no row bytes and sits at offset 0, as the writer declares it.
      if (spec.type !== 'BOOL') {
        fixedDataOffset = fixedOffset;
        fixedOffset += width;
      }
    } else {
      variableTableIndex = varIndex++;
    }
    return {
      raw: {
        sourceType,
        columnNumber,
        flags: width === undefined ? 0 : FLAG_FIXED,
        variableTableIndex,
        fixedDataOffset,
        fixedLength: width ?? 0,
      },
      decode: (input) => {
        let value: AccessValue = null;
        if (sourceType === TYPE_BOOL) value = input.maskBit;
        else if (input.data !== null)
          value = input.page.bytes.slice(input.data.start, input.data.end);
        return { value, diagnostics: [] };
      },
    };
  });
}

// ---- Generators -----------------------------------------------------------------------------------

const COLUMN_TYPES: readonly AccessColumnType[] = [
  'BOOL',
  'BYTE',
  'INT',
  'LONGINT',
  'DOUBLE',
  'DATETIME',
  'TEXT',
  'BINARY',
];

function arbCell(type: AccessColumnType): fc.Arbitrary<AccessCellSpec> {
  const nullCell: AccessCellSpec = { kind: 'null' };
  const orNull = (
    value: fc.Arbitrary<number | string | Uint8Array>,
  ): fc.Arbitrary<AccessCellSpec> =>
    fc.oneof(
      { weight: 1, arbitrary: fc.constant(nullCell) },
      {
        weight: 4,
        arbitrary: value.map((v): AccessCellSpec => ({ kind: 'value', value: v })),
      },
    );
  switch (type) {
    case 'BOOL':
      return fc.boolean().map((v): AccessCellSpec => ({ kind: 'value', value: v }));
    case 'BYTE':
      return orNull(fc.integer({ min: 0, max: 0xff }));
    case 'INT':
      return orNull(fc.integer({ min: -0x8000, max: 0x7fff }));
    case 'LONGINT':
      return orNull(fc.integer({ min: -0x80000000, max: 0x7fffffff }));
    case 'DOUBLE':
    case 'DATETIME':
      return orNull(fc.double({ noNaN: true }));
    case 'TEXT':
      return orNull(fc.string({ maxLength: 60 }));
    default:
      return orNull(fc.uint8Array({ maxLength: 120 }));
  }
}

interface RowDraw {
  deleted: boolean;
  overflow: boolean;
  placement: OverflowPlacement;
  cells: AccessCellSpec[];
}

interface Generated {
  spec: AccessSpec;
  columns: AccessColumnSpec[];
}

const arbGenerated: fc.Arbitrary<Generated> = fc
  .record({
    engine: fc.constantFrom(...WRITABLE_ENGINES),
    types: fc.array(fc.constantFrom(...COLUMN_TYPES), { maxLength: 5 }),
    dataPageCount: fc.integer({ min: 0, max: 4 }),
  })
  .chain(({ engine, types, dataPageCount }) => {
    // Column 0 is a LONGINT row id, always present, so every row is identifiable.
    const columns: AccessColumnSpec[] = ['LONGINT' as const, ...types].map((type, i) => ({
      name: `c${i}`,
      type,
    }));
    const arbRow = fc.record({
      deleted: fc.boolean(),
      overflow: fc.boolean(),
      placement: fc.constantFrom<OverflowPlacement>('unowned', 'owned-deleted'),
      cells: fc.tuple(...types.map(arbCell)),
    });
    return fc.array(arbRow, { minLength: 1, maxLength: 30 }).map((draws): Generated => {
      const rows = draws.map((d: RowDraw, i): AccessRowSpec => ({
        deleted: d.deleted,
        overflow: d.overflow,
        overflowPlacement: d.placement,
        cells: [{ kind: 'value', value: i }, ...d.cells],
      }));
      return {
        spec: { engine, tables: [{ name: 'T', columns, rows, dataPageCount }] },
        columns,
      };
    });
  });

// ---- Helpers --------------------------------------------------------------------------------------

function dataPagesWithin(bytes: Uint8Array, n: number): number[] {
  const pages: number[] = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let p = 1; p * PAGE_SIZE + 8 <= n; p++) {
    const at = p * PAGE_SIZE;
    if (bytes[at] === 0x01 && view.getUint32(at + 4, true) === TABLE_TDEF_PAGE) pages.push(p);
  }
  return pages;
}

function decodeCut(
  bytes: Uint8Array,
  n: number,
  engine: AccessEngine,
  plans: readonly RowColumnPlan[],
): { rows: DecodedRow[]; diagnostics: { offset: number }[]; pages: number[] } {
  const cut = bytes.slice(0, n);
  const pages = dataPagesWithin(cut, n);
  const header: RowFormat = { engine, pageSize: PAGE_SIZE };
  const result = decodeTable(makeSource(cut), header, pages, plans);
  return { rows: result.rows, diagnostics: result.diagnostics, pages };
}

function rowId(row: DecodedRow): number | null {
  const v = row.values[0];
  if (!(v instanceof Uint8Array) || v.length !== 4) return null;
  return new DataView(v.buffer, v.byteOffset, v.byteLength).getInt32(0, true);
}

const arbCut = fc.record({
  atBoundary: fc.boolean(),
  a: fc.nat({ max: 0x3fffffff }),
  b: fc.integer({ min: -20, max: 20 }),
});

function cutPoint(length: number, c: { atBoundary: boolean; a: number; b: number }): number {
  if (c.atBoundary) {
    const pageCount = Math.floor(length / PAGE_SIZE);
    const n = (c.a % (pageCount + 1)) * PAGE_SIZE + c.b;
    return Math.min(length, Math.max(0, n));
  }
  return c.a % (length + 1);
}

// ---- Properties -----------------------------------------------------------------------------------

describe('decodeTable over writer files', () => {
  // Feature: access-parser, Property 1: Truncation safety (row decoding)
  // **Validates: Requirements 13.1, 13.2, 13.3, 1.1, 1.6, 4.6, 5.6, 6.11**
  it('returns every row of the uncut file once, deleted rows flagged, overflow targets excluded', () => {
    fc.assert(
      fc.property(arbGenerated, ({ spec, columns }) => {
        const written = writeAccess(spec);
        expect(written.problems).toEqual([]);
        const table = spec.tables[0];
        if (table === undefined) return;
        const plans = planFor(columns);
        const full = decodeCut(written.bytes, written.bytes.length, spec.engine, plans);

        expect(full.diagnostics).toEqual([]);
        expect(full.rows.length).toBe(table.rows.length);
        table.rows.forEach((spec_row, i) => {
          const row = full.rows[i];
          expect(row?.deleted).toBe(spec_row.deleted);
          expect(row === undefined ? null : rowId(row)).toBe(i);
          spec_row.cells.forEach((cell, j) => {
            const value = row?.values[j];
            if (columns[j]?.type === 'BOOL') {
              expect(value).toBe(cell.kind === 'value' ? cell.value : false);
            } else {
              expect(value === null).toBe(cell.kind === 'null');
            }
          });
        });
        const deletedExpected = table.rows.filter((r) => r.deleted).length;
        expect(full.rows.filter((r) => r.deleted).length).toBe(deletedExpected);
      }),
      RUNS,
    );
  });

  // Feature: access-parser, Property 1: Truncation safety (row decoding)
  // **Validates: Requirements 13.1, 13.2, 13.3, 1.1, 1.6, 4.6, 5.6, 6.11**
  it('never throws on a cut file, returns rows equal to the full decode, never reports a target as deleted', () => {
    fc.assert(
      fc.property(arbGenerated, arbCut, ({ spec, columns }, cutDraw) => {
        const written = writeAccess(spec);
        const table = spec.tables[0];
        if (table === undefined) return;
        const plans = planFor(columns);
        const bytes = written.bytes;
        const full = decodeCut(bytes, bytes.length, spec.engine, plans);
        const n = cutPoint(bytes.length, cutDraw);
        const cut = decodeCut(bytes, n, spec.engine, plans);

        expect(cut.rows.length).toBeLessThanOrEqual(full.rows.length);
        expect(cut.pages).toEqual(full.pages.slice(0, cut.pages.length));

        // The deleted count never exceeds the writer's: a relocated row, whose target slot is
        // flagged deleted in both placements, is never counted as deleted (R6.11, R6.12).
        const deletedExpected = table.rows.filter((r) => r.deleted).length;
        expect(cut.rows.filter((r) => r.deleted).length).toBeLessThanOrEqual(deletedExpected);

        // A row with an id equals the matching full row, in order and once. A row without one
        // lies on the cut page, was degraded to nulls, and is reported.
        let degraded = 0;
        let previousId = -1;
        for (const row of cut.rows) {
          const id = rowId(row);
          if (id === null) {
            degraded++;
            expect(row.values.every((v) => v === null)).toBe(true);
            continue;
          }
          expect(id).toBeGreaterThan(previousId);
          previousId = id;
          expect(row).toEqual(full.rows[id]);
        }
        expect(cut.diagnostics.length).toBeGreaterThanOrEqual(degraded);

        for (const d of cut.diagnostics) {
          expect(d.offset).toBeGreaterThanOrEqual(0);
          expect(d.offset).toBeLessThanOrEqual(n);
        }

        // Every owned data page present means the same rows and nothing to report. An unowned
        // overflow target page lies outside that list, so its rows are excluded from this check.
        const lastPage = full.pages[full.pages.length - 1];
        const hasUnownedTarget = table.rows.some(
          (r) => r.overflow === true && r.overflowPlacement === 'unowned',
        );
        if (
          lastPage !== undefined &&
          !hasUnownedTarget &&
          cut.pages.length === full.pages.length &&
          n >= (lastPage + 1) * PAGE_SIZE
        ) {
          expect(cut.rows).toEqual(full.rows);
          expect(cut.diagnostics).toEqual([]);
        }
      }),
      RUNS,
    );
  });
});
