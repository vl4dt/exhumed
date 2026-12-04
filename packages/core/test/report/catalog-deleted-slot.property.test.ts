// Property 1 (bug condition), spec deleted-slot-attribution.
//
// **Validates: Requirements 2.1, 2.2, 2.3**
//
// Files whose system catalog holds 1 to 5 empty deleted slots, and whose user tables hold none,
// give one MDB_CATALOG_DELETED_SLOT_EMPTY at file level, inside a catalog data page, and no
// deleted-slot code in any table report. The mixed case adds empty slots to one user table.
// Assertions use `Diagnostic.code` only.

import fc from 'fast-check';
import { describe, it } from 'vitest';
import type { AccessEngine } from '../access-writer/model.js';
import {
  buildSpec,
  checkCatalogSlots,
  writeChecked,
  type TableShape,
} from './catalog-deleted-slot-checks.js';

const arbEngine: fc.Arbitrary<AccessEngine> = fc.constantFrom<AccessEngine>(
  'JET3',
  'JET4',
  'ACE_2007',
  'ACE_2010',
);

const arbValues: fc.Arbitrary<number[]> = fc.array(fc.integer({ min: -1000, max: 1000 }), {
  maxLength: 3,
});

const arbCleanTable: fc.Arbitrary<TableShape> = arbValues.map((values) => ({
  values,
  emptySlots: 0,
}));

const arbCatalogSlots = fc.integer({ min: 1, max: 5 });

describe('catalog empty deleted slots carry their own code at file level', () => {
  it('lists one catalog code at file level and leaves every table report clean', () => {
    fc.assert(
      fc.property(
        arbEngine,
        fc.array(arbCleanTable, { maxLength: 4 }),
        arbCatalogSlots,
        (engine, tables, slots) => {
          const bytes = writeChecked(buildSpec(engine, tables, slots));
          checkCatalogSlots(
            bytes,
            tables.map(() => 0),
          );
        },
      ),
    );
  });

  it('keeps the table code in the one table that holds empty slots (mixed file)', () => {
    fc.assert(
      fc.property(
        arbEngine,
        fc.array(arbCleanTable, { minLength: 1, maxLength: 4 }),
        fc.nat(),
        fc.integer({ min: 1, max: 3 }),
        arbCatalogSlots,
        (engine, tables, pick, tableSlots, slots) => {
          const target = pick % tables.length;
          const shaped = tables.map((t, i) =>
            i === target ? { ...t, emptySlots: tableSlots } : t,
          );
          const bytes = writeChecked(buildSpec(engine, shaped, slots));
          checkCatalogSlots(
            bytes,
            shaped.map((t) => t.emptySlots),
          );
        },
      ),
    );
  });
});
