import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import type { DbfColumn, DbfTable, DbfValue } from '@exhumed/core';
import { buildTablePreview, shapePreviewColumns } from '../src/preview.js';
import type { TablePreview } from '../src/preview.js';

const utf8 = new TextEncoder();

function serializedSize(preview: TablePreview): number {
  return utf8.encode(JSON.stringify(preview)).length;
}

const arbValue: fc.Arbitrary<DbfValue> = fc.oneof(
  fc.constant(null),
  fc.integer(),
  fc.boolean(),
  fc.string({ maxLength: 16 }),
  // Long strings, including multi-byte characters.
  fc.string({ minLength: 200, maxLength: 2000 }),
  fc.string({ unit: 'grapheme', minLength: 50, maxLength: 300 }),
  fc.uint8Array({ maxLength: 16 }),
  fc.uint8Array({ minLength: 200, maxLength: 1500 }),
);

const arbTable: fc.Arbitrary<DbfTable> = fc
  .record({
    names: fc.array(
      fc.oneof(fc.string({ maxLength: 12 }), fc.string({ minLength: 100, maxLength: 400 })),
      {
        maxLength: 8,
      },
    ),
    rowCount: fc.integer({ min: 0, max: 120 }),
  })
  .chain(({ names, rowCount }) =>
    fc
      .array(fc.array(arbValue, { minLength: names.length, maxLength: names.length }), {
        minLength: rowCount,
        maxLength: rowCount,
      })
      .map((valueRows): DbfTable => {
        const columns = names.map((name, index): DbfColumn => ({
          index,
          name,
          sourceType: 'C',
          type: 'string',
          length: 10,
          decimals: 0,
          nullable: false,
        }));
        return {
          version: { byte: 0x03, family: 'DBASE_III' },
          header: {
            declared: { recordCount: rowCount, headerLength: 0, recordLength: 0 },
            computed: { recordCount: rowCount, headerLength: 0, recordLength: 0 },
            languageDriver: 0,
            codepage: 'CP437',
          },
          columns,
          rows: valueRows.map((values) => ({ deleted: false, values })),
        };
      }),
  );

const arbLimit = fc.oneof(
  fc.constant(0),
  fc.integer({ min: 0, max: 600 }),
  fc.integer({ min: 0, max: 20_000 }),
  fc.integer({ min: 0, max: 2_000_000 }),
);

const arbMaxRows = fc.oneof(
  fc.constant(undefined),
  fc.integer({ min: -5, max: 80 }),
  fc.constantFrom(Number.NaN, 50, 0),
);

// Feature: mcp, Property 8: Table preview serialization never exceeds the byte bound
describe('buildTablePreview byte limit', () => {
  it('serializes within the limit unless rows are empty and columns alone exceed it', () => {
    // **Validates: Requirements 3.6**
    fc.assert(
      fc.property(arbTable, arbMaxRows, arbLimit, (table, maxRows, limit) => {
        const preview = buildTablePreview(table, maxRows, limit);
        if (preview.rows.length > 0) {
          expect(serializedSize(preview)).toBeLessThanOrEqual(limit);
        } else if (serializedSize(preview) > limit) {
          // Only permitted when the columns alone (zero-row preview) exceed the limit.
          const columnsOnly: TablePreview = {
            columns: shapePreviewColumns(table.columns),
            rows: [],
            totalRows: table.rows.length,
            includedRows: 0,
            rowsOmitted: table.rows.length > 0,
          };
          expect(serializedSize(columnsOnly)).toBeGreaterThan(limit);
        }
      }),
      { numRuns: 200 },
    );
  });

  it('states includedRows equal to the number of row entries present', () => {
    // **Validates: Requirements 3.6**
    fc.assert(
      fc.property(arbTable, arbMaxRows, arbLimit, (table, maxRows, limit) => {
        const preview = buildTablePreview(table, maxRows, limit);
        expect(preview.includedRows).toBe(preview.rows.length);
        expect(preview.totalRows).toBe(table.rows.length);
        expect(preview.rowsOmitted).toBe(preview.rows.length < table.rows.length);
        expect(preview.columns).toHaveLength(table.columns.length);
      }),
      { numRuns: 200 },
    );
  });

  it('returns zero rows for a limit of 0 and never drops columns', () => {
    // **Validates: Requirements 3.6**
    fc.assert(
      fc.property(arbTable, (table) => {
        const preview = buildTablePreview(table, undefined, 0);
        expect(preview.rows).toHaveLength(0);
        expect(preview.includedRows).toBe(0);
        expect(preview.columns).toEqual(shapePreviewColumns(table.columns));
      }),
      { numRuns: 100 },
    );
  });
});
