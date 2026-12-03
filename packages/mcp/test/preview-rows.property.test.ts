import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import type { DbfTable, DbfValue } from '@exhumed/core';
import { buildTablePreview } from '../src/preview.js';

const NO_BYTE_LIMIT = Number.MAX_SAFE_INTEGER;

const arbValue: fc.Arbitrary<DbfValue> = fc.oneof(
  fc.constant(null),
  fc.constant(0),
  fc.constant(''),
  fc.string({ maxLength: 8 }),
  fc.integer(),
  fc.boolean(),
  fc.uint8Array({ maxLength: 6 }),
);

function makeTable(rows: { deleted: boolean; values: DbfValue[] }[]): DbfTable {
  return {
    version: { byte: 0x03, family: 'DBASE_III' },
    header: {
      declared: { recordCount: rows.length, headerLength: 0, recordLength: 0 },
      computed: { recordCount: rows.length, headerLength: 0, recordLength: 0 },
      languageDriver: 0,
      codepage: 'CP437',
    },
    columns: [
      {
        index: 0,
        name: 'A',
        sourceType: 'C',
        type: 'string',
        length: 8,
        decimals: 0,
        nullable: false,
      },
      {
        index: 1,
        name: 'B',
        sourceType: 'N',
        type: 'number',
        length: 8,
        decimals: 0,
        nullable: false,
      },
    ],
    rows,
  };
}

const arbTable: fc.Arbitrary<DbfTable> = fc
  .array(
    fc.record({
      deleted: fc.boolean(),
      values: fc.array(arbValue, { minLength: 2, maxLength: 2 }),
    }),
    {
      maxLength: 120,
    },
  )
  .map(makeTable);

// Absent, negative, zero, in range, and above the 50-row cap.
const arbMaxRows: fc.Arbitrary<number | undefined> = fc.oneof(
  fc.constant(undefined),
  fc.integer({ min: -20, max: 0 }),
  fc.integer({ min: 0, max: 50 }),
  fc.integer({ min: 51, max: 1000 }),
);

describe('table preview row bounding', () => {
  // Feature: mcp, Property 5: Table preview row count is bounded and truthfully reported
  // **Validates: Requirements 3.2, 3.3, 3.4**
  it('includes min(n, clamp(maxRows ?? 50, 0, 50)) rows and reports totals truthfully', () => {
    fc.assert(
      fc.property(arbTable, arbMaxRows, (table, maxRows) => {
        const n = table.rows.length;
        const expected = Math.min(n, Math.min(50, Math.max(0, maxRows ?? 50)));
        const preview = buildTablePreview(table, maxRows, NO_BYTE_LIMIT);
        expect(preview.rows).toHaveLength(expected);
        expect(preview.includedRows).toBe(expected);
        expect(preview.totalRows).toBe(n);
        expect(preview.rowsOmitted).toBe(expected < n);
      }),
      { numRuns: 200 },
    );
  });

  // Feature: mcp, Property 5: Table preview row count is bounded and truthfully reported
  // **Validates: Requirements 3.2, 3.3, 3.4**
  it('includes the leading rows of the table in order', () => {
    fc.assert(
      fc.property(arbTable, arbMaxRows, (table, maxRows) => {
        const full = buildTablePreview(table, 50, NO_BYTE_LIMIT);
        const preview = buildTablePreview(table, maxRows, NO_BYTE_LIMIT);
        expect(preview.rows).toEqual(full.rows.slice(0, preview.includedRows));
      }),
      { numRuns: 100 },
    );
  });

  // Feature: mcp, Property 5: Table preview row count is bounded and truthfully reported
  // **Validates: Requirements 3.2, 3.3, 3.4**
  it('never exceeds 50 rows for a table of 51 or more rows with maxRows above 50', () => {
    const rows = Array.from({ length: 80 }, () => ({
      deleted: false,
      values: [null, 0] as DbfValue[],
    }));
    const preview = buildTablePreview(makeTable(rows), 500, NO_BYTE_LIMIT);
    expect(preview.includedRows).toBe(50);
    expect(preview.totalRows).toBe(80);
    expect(preview.rowsOmitted).toBe(true);
  });
});
