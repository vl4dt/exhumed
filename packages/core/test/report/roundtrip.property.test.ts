import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { DbfValue } from '../../src/dbf/types.js';
import { exhumeDbf } from '../../src/exhume.js';
import { columnChecksum, deletionFlagsChecksum } from '../../src/report/checksum.js';
import { arbValidFile, type ValidFile } from '../arbitraries.js';
import type { ColumnType } from '../writer/model.js';

// Validates: Requirements 16.6
//
// The expected figures come from `file.spec` (the generated `TableSpec` handed to the test
// writer). Nothing below reads the parsed table, `buildReport`, or `dbfTableToGeneric`.

const NORMALIZED_TYPE: Readonly<Record<ColumnType, string>> = {
  C: 'string',
  N: 'number',
  F: 'float',
  L: 'boolean',
  D: 'date',
  M: 'memo',
  I: 'integer',
  O: 'double',
  B: 'double',
  Y: 'currency',
  T: 'datetime',
  '@': 'datetime',
};

/** The value a spec cell stands for. A `raw` cell is not generated; it would be unknown here. */
function expectedValue(file: ValidFile, row: number, col: number): DbfValue {
  const cell = file.spec.rows[row]?.cells[col];
  if (cell === undefined || cell.kind === 'null') return null;
  if (cell.kind === 'value') return cell.value;
  return null;
}

function isEmpty(v: DbfValue): boolean {
  return v === '' || (v instanceof Uint8Array && v.length === 0);
}

describe('report round-trip fidelity against an independent count', () => {
  // Feature: verification-report, Property 17: Round-trip fidelity against an independent count
  it('matches counts and checksums computed from the generated table', () => {
    fc.assert(
      fc.property(arbValidFile, (file) => {
        expect(file.problems).toEqual([]);
        const rows = file.spec.rows;
        const exhumation =
          file.memo === undefined ? exhumeDbf(file.dbf) : exhumeDbf(file.dbf, file.memo);
        expect(exhumation.ok).toBe(true);
        const report = exhumation.report;
        expect(report.outcome).toBe('RECOVERED');

        // Rows, deleted flags.
        const deletedCount = rows.filter((r) => r.deleted).length;
        expect(report.rows.returned).toBe(rows.length);
        expect(report.rows.deleted).toBe(deletedCount);
        expect(report.rows.live).toBe(rows.length - deletedCount);
        expect(report.rows.computed).toBe(rows.length);
        expect(report.rows.declared).toBe(rows.length);
        expect(report.rows.deletionFlagsChecksum).toBe(
          deletionFlagsChecksum(rows.map((r) => r.deleted)),
        );

        // Columns.
        expect(report.columns.length).toBe(file.spec.columns.length);
        file.spec.columns.forEach((spec, j) => {
          const column = report.columns[j];
          expect(column).toBeDefined();
          if (column === undefined) return;
          const values = rows.map((_, r) => expectedValue(file, r, j));
          const nulls = values.filter((v) => v === null).length;
          const empties = values.filter(isEmpty).length;

          expect(column.index).toBe(j);
          expect(column.name).toBe(spec.name);
          expect(column.sourceType).toBe(spec.type);
          expect(column.normalizedType).toBe(NORMALIZED_TYPE[spec.type]);
          expect(column.length).toBe(spec.length);
          expect(column.decimals).toBe(spec.decimals);
          expect(column.valueCount).toBe(rows.length);
          expect(column.nullCount).toBe(nulls);
          expect(column.emptyCount).toBe(empties);
          expect(column.presentCount).toBe(rows.length - nulls);
          expect(column.checksum.algorithm).toBe('SHA-256/exhumed-column-v1');
          expect(column.checksum.value).toBe(columnChecksum(NORMALIZED_TYPE[spec.type], values));
        });
      }),
      { numRuns: 200 },
    );
  });

  // Feature: verification-report, Property 17: Round-trip fidelity against an independent count
  it('keeps null, 0 and empty string distinct in counts and checksums', () => {
    fc.assert(
      fc.property(arbValidFile, (file) => {
        const exhumation =
          file.memo === undefined ? exhumeDbf(file.dbf) : exhumeDbf(file.dbf, file.memo);
        file.spec.columns.forEach((spec, j) => {
          const column = exhumation.report.columns[j];
          if (column === undefined) return;
          const values = file.spec.rows.map((_, r) => expectedValue(file, r, j));
          // Counting zeros and empties as present, and nulls as absent.
          const zeros = values.filter((v) => v === 0).length;
          const present = values.filter((v) => v !== null).length;
          expect(column.presentCount).toBe(present);
          expect(column.presentCount).toBeGreaterThanOrEqual(zeros);
          // Swapping every null for 0 or '' must change the checksum when a null exists.
          if (column.nullCount > 0) {
            const swapped = values.map((v) => (v === null ? (spec.type === 'C' ? '' : 0) : v));
            expect(column.checksum.value).not.toBe(
              columnChecksum(NORMALIZED_TYPE[spec.type], swapped),
            );
          }
        });
      }),
      { numRuns: 100 },
    );
  });
});
