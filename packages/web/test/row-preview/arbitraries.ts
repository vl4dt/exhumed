// Generators for the RowPreview tests (web-app, task 30.1).
// Requirements 11.2, 11.3, 11.4, 11.5.
//
// TablePreview values are built by the real sliceTablePreview from generated CsvTable values,
// so the generated shape always matches the shipped type. Core's DbfValue (and AccessValue,
// which is the same union) is string | number | boolean | Uint8Array | null. It has no Date and
// no bigint member, so none is generated. number includes NaN, Infinity, -Infinity and -0.
// Built from fast-check combinators only, so shrinking works.

import fc from 'fast-check';
import type { AccessValue, CsvTable, DbfValue } from '@exhumed/core';
import { PREVIEW_LIMIT, sliceTablePreview } from '../../src/model/table-preview.js';
import type { TablePreview } from '../../src/model/table-preview.js';
import { arbHostileText } from '../report-view/arbitraries.js';

export { PREVIEW_LIMIT };

import { CELL_DISPLAY_LIMIT } from '../../src/components/RowPreview.js';

export { CELL_DISPLAY_LIMIT };

// ---- Values ----------------------------------------------------------------------------------

const arbPair: fc.Arbitrary<string> = fc
  .tuple(fc.integer({ min: 0xd800, max: 0xdbff }), fc.integer({ min: 0xdc00, max: 0xdfff }))
  .map(([hi, lo]) => String.fromCharCode(hi, lo));

/**
 * A string of 1 to 40 code points over the limit, built from surrogate pairs. Each pair is one
 * code point and two UTF-16 units, so the code point count and the .length differ.
 */
export const arbLongString: fc.Arbitrary<string> = fc
  .tuple(fc.array(arbPair, { minLength: 1, maxLength: 40 }), fc.constantFrom(0, 1, 2))
  .map(([extra, pad]) => {
    const unit = extra[0] ?? '';
    // Fill to the limit with pairs, then add the extra pairs. Optionally pad with ASCII.
    return unit.repeat(CELL_DISPLAY_LIMIT) + extra.join('') + 'a'.repeat(pad);
  });

/** A string of exactly CELL_DISPLAY_LIMIT code points, or one fewer or more (boundary). */
export const arbBoundaryString: fc.Arbitrary<string> = fc
  .tuple(arbPair, fc.constantFrom(-1, 0, 1))
  .map(([pair, delta]) => pair.repeat(CELL_DISPLAY_LIMIT + delta));

const arbNumber: fc.Arbitrary<number> = fc.oneof(
  { weight: 3, arbitrary: fc.integer() },
  { weight: 3, arbitrary: fc.double({ noNaN: true, noDefaultInfinity: true }) },
  { weight: 1, arbitrary: fc.constantFrom(0, -0, NaN, Infinity, -Infinity) },
);

const arbBytes: fc.Arbitrary<Uint8Array> = fc.uint8Array({ minLength: 0, maxLength: 64 });

/** A cell value. null, 0, -0, "" and arbitrary bytes are always reachable. */
export const arbValue: fc.Arbitrary<DbfValue> = fc.oneof(
  { weight: 2, arbitrary: fc.constant(null) },
  { weight: 2, arbitrary: fc.constantFrom<DbfValue>(0, -0, '') },
  { weight: 2, arbitrary: arbNumber },
  { weight: 2, arbitrary: fc.boolean() },
  { weight: 3, arbitrary: arbBytes },
  { weight: 3, arbitrary: arbHostileText },
  { weight: 1, arbitrary: arbLongString },
  { weight: 1, arbitrary: arbBoundaryString },
);

/** Same union as arbValue, typed as the Access value. */
export const arbAccessValue: fc.Arbitrary<AccessValue> = arbValue;

// ---- Tables ----------------------------------------------------------------------------------

/** Hostile column names, including the empty string. */
export const arbColumnName: fc.Arbitrary<string> = fc.oneof(
  { weight: 2, arbitrary: fc.string({ minLength: 0, maxLength: 12 }) },
  { weight: 3, arbitrary: arbHostileText },
);

const arbRowOf = (width: number): fc.Arbitrary<CsvTable['rows'][number]> =>
  fc.record({
    deleted: fc.boolean(),
    values: fc.array(arbValue, { minLength: width, maxLength: width }),
  });

const arbTableWithRows = (rowCount: fc.Arbitrary<number>): fc.Arbitrary<CsvTable> =>
  fc
    .tuple(fc.array(arbColumnName, { minLength: 0, maxLength: 6 }), rowCount)
    .chain(([names, n]) =>
      fc
        .array(arbRowOf(names.length), { minLength: n, maxLength: n })
        .map((rows): CsvTable => ({ columns: names.map((name) => ({ name })), rows })),
    );

/** Row counts that reach zero and stay at or under PREVIEW_LIMIT. */
const arbSmallCount = fc.integer({ min: 0, max: PREVIEW_LIMIT });

/** Row counts above PREVIEW_LIMIT, so the preview is truncated. */
const arbLargeCount = fc.integer({ min: PREVIEW_LIMIT + 1, max: PREVIEW_LIMIT + 30 });

/** A table of 0 to PREVIEW_LIMIT rows, with deleted rows, zero columns possible. */
export const arbSmallTable: fc.Arbitrary<CsvTable> = arbTableWithRows(arbSmallCount);

/** A table with more than PREVIEW_LIMIT rows. */
export const arbLargeTable: fc.Arbitrary<CsvTable> = arbTableWithRows(arbLargeCount);

/** A table with no columns and some rows (each row has no values). */
export const arbZeroColumnTable: fc.Arbitrary<CsvTable> = fc
  .tuple(fc.array(fc.boolean(), { minLength: 0, maxLength: 5 }))
  .map(([flags]): CsvTable => ({
    columns: [],
    rows: flags.map((deleted) => ({ deleted, values: [] })),
  }));

/** A table with columns and no rows. */
export const arbZeroRowTable: fc.Arbitrary<CsvTable> = fc
  .array(arbColumnName, { minLength: 0, maxLength: 6 })
  .map((names): CsvTable => ({ columns: names.map((name) => ({ name })), rows: [] }));

/** Any table: small, large, zero-column or zero-row. */
export const arbCsvTable: fc.Arbitrary<CsvTable> = fc.oneof(
  { weight: 4, arbitrary: arbSmallTable },
  { weight: 2, arbitrary: arbLargeTable },
  { weight: 1, arbitrary: arbZeroColumnTable },
  { weight: 1, arbitrary: arbZeroRowTable },
);

const arbTableIndex: fc.Arbitrary<number | null> = fc.oneof(
  fc.constant(null),
  fc.integer({ min: 0, max: 20 }),
);

const toPreview = ([table, index]: [CsvTable, number | null]): TablePreview =>
  sliceTablePreview(table, index);

/** A TablePreview built by sliceTablePreview from any generated table. */
export const arbTablePreview: fc.Arbitrary<TablePreview> = fc
  .tuple(arbCsvTable, arbTableIndex)
  .map(toPreview);

/** A TablePreview that is truncated (totalRowCount > PREVIEW_LIMIT). */
export const arbTruncatedPreview: fc.Arbitrary<TablePreview> = fc
  .tuple(arbLargeTable, arbTableIndex)
  .map(toPreview);

/** A TablePreview with 0 to PREVIEW_LIMIT rows (not truncated). */
export const arbUntruncatedPreview: fc.Arbitrary<TablePreview> = fc
  .tuple(arbSmallTable, arbTableIndex)
  .map(toPreview);
