import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import type { DbfColumn } from '@exhumed/core';
import { shapePreviewColumns } from '../src/preview.js';

const COLUMN_TYPES: readonly DbfColumn['type'][] = [
  'string',
  'number',
  'float',
  'boolean',
  'date',
  'datetime',
  'memo',
  'integer',
  'double',
  'currency',
  'unknown',
];

const arbColumnName = fc.oneof(
  fc.stringMatching(/^[A-Z_][A-Z0-9_]{0,9}$/),
  fc.string({ maxLength: 12 }),
  fc.constant(''),
);

const arbColumns: fc.Arbitrary<DbfColumn[]> = fc
  .array(
    fc.record({
      name: arbColumnName,
      sourceType: fc.constantFrom('C', 'N', 'F', 'L', 'D', 'T', 'M', 'I', 'B', 'Y', '?'),
      type: fc.constantFrom(...COLUMN_TYPES),
      length: fc.integer({ min: 0, max: 255 }),
      decimals: fc.integer({ min: 0, max: 15 }),
      nullable: fc.boolean(),
    }),
    { maxLength: 20 },
  )
  .map((cols) => cols.map((c, index): DbfColumn => ({ index, ...c })));

describe('table preview column shaping', () => {
  // Feature: mcp, Property 6: Table preview columns are preserved
  // **Validates: Requirements 3.1**
  it('preserves length, order, index, name and type of every column', () => {
    fc.assert(
      fc.property(arbColumns, (columns) => {
        const shaped = shapePreviewColumns(columns);
        expect(shaped).toHaveLength(columns.length);
        columns.forEach((source, i) => {
          expect(shaped[i]).toEqual({
            index: source.index,
            name: source.name,
            type: source.type,
          });
        });
      }),
      { numRuns: 200 },
    );
  });

  // Feature: mcp, Property 6: Table preview columns are preserved
  // **Validates: Requirements 3.1**
  it('does not mutate its input', () => {
    fc.assert(
      fc.property(arbColumns, (columns) => {
        const copy = structuredClone(columns);
        shapePreviewColumns(columns);
        expect(columns).toEqual(copy);
      }),
      { numRuns: 100 },
    );
  });
});
