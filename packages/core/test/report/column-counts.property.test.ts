import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { parseDbf } from '../../src/dbf-parse.js';
import type { DbfColumn, DbfTable, DbfValue } from '../../src/dbf/types.js';
import { buildReport } from '../../src/report/build.js';
import type { GenericTable } from '../../src/report/generic-table.js';
import type { Report, ReportInput } from '../../src/report/types.js';
import { arbDamagedFile, arbValidFile } from '../arbitraries.js';
import {
  arbGenericColumn,
  arbGenericTable,
  arbGenericValue,
  NORMALIZED_TYPES,
} from './arbitraries.js';

// Validates: Requirements 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 17.3, 5.9

const RUNS = { numRuns: 150 };

function inputOf(bytes: Uint8Array, memo: Uint8Array | undefined): ReportInput {
  return memo === undefined
    ? { dbfByteLength: bytes.length }
    : { dbfByteLength: bytes.length, memoByteLength: memo.length };
}

/** Wraps generic columns into a DbfTable. Rows are the transpose of the column value lists. */
function tableOf(generic: GenericTable): DbfTable {
  const rowCount = generic.columns[0]?.values.length ?? generic.deleted.length;
  const columns: DbfColumn[] = generic.columns.map((c, index) => ({
    index,
    name: c.name,
    sourceType: c.sourceType,
    type: c.normalizedType as DbfColumn['type'],
    length: c.length,
    decimals: c.decimals,
    nullable: false,
  }));
  const rows: DbfTable['rows'] = [];
  for (let i = 0; i < rowCount; i += 1) {
    rows.push({
      deleted: generic.deleted[i] ?? false,
      values: generic.columns.map((c) => c.values[i] ?? null),
    });
  }
  const counts = { recordCount: rowCount, headerLength: 33, recordLength: 1 };
  return {
    version: { byte: 0x03, family: 'DBASE_III' },
    header: {
      declared: { ...counts },
      computed: { ...counts },
      languageDriver: 0x01,
      codepage: 'CP437',
    },
    columns,
    rows,
  };
}

function isEmptyValue(v: DbfValue): boolean {
  return v === '' || (v instanceof Uint8Array && v.length === 0);
}

/** Counts written from R6, independent of build.ts. */
function checkCounts(table: DbfTable, report: Report): void {
  expect(report.outcome).toBe('RECOVERED');
  const returned = table.rows.length;
  expect(report.columns.length).toBe(table.columns.length); // 17.3
  let lossy = 0;
  report.columns.forEach((column, j) => {
    const source = table.columns[j];
    expect(source).toBeDefined();
    if (source === undefined) return;
    // identity and order
    expect(column.index).toBe(j);
    expect(column.name).toBe(source.name);
    expect(column.sourceType).toBe(source.sourceType);
    expect(column.normalizedType).toBe(source.type);
    expect(column.length).toBe(source.length);
    expect(column.decimals).toBe(source.decimals);

    const values = table.rows.map((r) => r.values[j] ?? null);
    const nulls = values.filter((v) => v === null).length;
    const empties = values.filter(isEmptyValue).length;
    const nonNull = values.filter((v) => v !== null).length;

    expect(column.valueCount).toBe(values.length); // 6.1
    expect(column.valueCount).toBe(returned);
    expect(column.nullCount).toBe(nulls); // 6.2
    expect(column.emptyCount).toBe(empties); // 6.4
    expect(column.presentCount).toBe(column.valueCount - column.nullCount); // 6.3
    expect(column.presentCount).toBe(nonNull); // 0, false and '' are present
    expect(column.nullCount + column.presentCount).toBe(column.valueCount); // 6.5
    expect(column.emptyCount).toBeLessThanOrEqual(column.presentCount); // disjoint from null
    expect(column.lossy).toBe(column.lossReasons.length > 0); // 6.6
    if (column.lossy) lossy += 1;
  });
  expect(report.lossyColumnCount).toBe(lossy); // 5.9
}

function checkParsed(bytes: Uint8Array, memo: Uint8Array | undefined): void {
  const result = parseDbf(bytes, memo);
  fc.pre(result.ok);
  if (!result.ok) return;
  const report = buildReport(result, inputOf(bytes, memo));
  checkCounts(result.value, report);
  for (const column of report.columns) {
    expect(column.valueCount).toBe(report.rows.returned);
  }
}

function checkConstructed(generic: GenericTable): void {
  const table = tableOf(generic);
  const report = buildReport({ ok: true, value: table, warnings: [] }, { dbfByteLength: 0 });
  checkCounts(table, report);
}

/** Columns whose values are any DbfValue shape, whatever the declared type. */
const arbAnyValueTable: fc.Arbitrary<GenericTable> = fc
  .integer({ min: 0, max: 8 })
  .chain((rows) =>
    fc.record({
      columns: fc.array(
        arbGenericColumn({ rowCount: rows }).chain((column) =>
          fc
            .array(arbGenericValue(), { minLength: rows, maxLength: rows })
            .map((values) => ({ ...column, values })),
        ),
        { maxLength: 5 },
      ),
      deleted: fc.array(fc.boolean(), { minLength: rows, maxLength: rows }),
    }),
  )
  .map(({ columns, deleted }): GenericTable => ({
    columns,
    deleted,
    declaredRowCount: deleted.length,
    computedRowCount: deleted.length,
    hasDeletionConcept: true,
  }));

describe('column counts', () => {
  // Feature: verification-report, Property 7: Column counts partition every value exactly once
  it('partition every value for valid files', () => {
    fc.assert(
      fc.property(arbValidFile, (file) => {
        checkParsed(file.dbf, file.memo);
      }),
      RUNS,
    );
  });

  // Feature: verification-report, Property 7: Column counts partition every value exactly once
  it('partition every value for damaged files that still parse', () => {
    fc.assert(
      fc.property(arbDamagedFile, (file) => {
        checkParsed(file.dbf, file.memo);
      }),
      { ...RUNS, numRuns: 200 },
    );
  });

  // Feature: verification-report, Property 7: Column counts partition every value exactly once
  it('partition every value for constructed typed tables', () => {
    fc.assert(
      fc.property(arbGenericTable(), (generic) => {
        checkConstructed(generic);
      }),
      RUNS,
    );
  });

  // Feature: verification-report, Property 7: Column counts partition every value exactly once
  it('partition every value of any shape in any column type', () => {
    fc.assert(
      fc.property(arbAnyValueTable, (generic) => {
        checkConstructed(generic);
      }),
      RUNS,
    );
  });

  // Feature: verification-report, Property 7: Column counts partition every value exactly once
  it('count 0, false, empty string and zero-length bytes as present', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...NORMALIZED_TYPES),
        fc.array(
          fc.constantFrom<DbfValue>(
            null,
            0,
            -0,
            false,
            '',
            'x',
            new Uint8Array(0),
            new Uint8Array([0]),
            '\uFFFD',
          ),
          { maxLength: 12 },
        ),
        (type, values) => {
          const generic: GenericTable = {
            columns: [
              {
                name: 'C',
                sourceType: 'C',
                normalizedType: type,
                length: 10,
                decimals: 0,
                values,
              },
            ],
            deleted: values.map(() => false),
            declaredRowCount: values.length,
            computedRowCount: values.length,
            hasDeletionConcept: true,
          };
          const table = tableOf(generic);
          const report = buildReport(
            { ok: true, value: table, warnings: [] },
            { dbfByteLength: 0 },
          );
          const column = report.columns[0];
          expect(column?.valueCount).toBe(values.length);
          expect(column?.nullCount).toBe(values.filter((v) => v === null).length);
          expect(column?.presentCount).toBe(values.filter((v) => v !== null).length);
          expect(column?.emptyCount).toBe(
            values.filter((v) => v === '' || (v instanceof Uint8Array && v.length === 0)).length,
          );
        },
      ),
      RUNS,
    );
  });
});
