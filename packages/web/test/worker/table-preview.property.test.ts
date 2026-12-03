// Property 19: A table preview request returns at most the preview limit, matching that table.
// Test-first for tasks 18.6 (src/worker/handler.ts, createHandler) and 18.7
// (src/model/table-preview.ts, TablePreview and PREVIEW_LIMIT).
// Assertions use response kinds and fields only, never message text.
//
// The Access exhumation is generated locally: a counting fake returns an AccessExhumation-shaped
// value with several tables and many rows. Core test writers cannot be imported across packages.
// Reports come from the real parsers so that buildOutputSet accepts the value.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { exhumeAccess, exhumeDbf } from '@exhumed/core';
import type { AccessExhumation, AccessValue } from '@exhumed/core';
import { createHandler } from '../../src/worker/handler.js';
import type { WorkerRequest, WorkerResponse } from '../../src/worker/handler.js';
import { PREVIEW_LIMIT } from '../../src/model/table-preview.js';
import type { TablePreview } from '../../src/model/table-preview.js';
import {
  ACE,
  JET,
  arbAccessLike,
  createCountingExhume,
  toArrayBuffer,
  writeDbf,
} from './arbitraries.js';

const RUNS = 100;
const RUN_ID = 7;

// Templates for the report parts that buildOutputSet needs but this property does not vary.
const templateTableReport = exhumeDbf(writeDbf({ rows: [], withMemo: false }).bytes).report;
const templateFileReport = exhumeAccess(Uint8Array.from([0, 0, 0, 0, ...JET])).fileReport;

interface GenRow {
  deleted: boolean;
  values: AccessValue[];
}
interface GenTable {
  name: string;
  columnNames: string[];
  rows: GenRow[];
}

const arbValue: fc.Arbitrary<AccessValue> = fc.oneof(
  fc.constant(null),
  fc.constant(0),
  fc.constant(-0),
  fc.constant(''),
  fc.constant(true),
  fc.constant(false),
  fc.double({ noNaN: true, noDefaultInfinity: true }),
  fc.string({ maxLength: 12 }),
  fc.uint8Array({ minLength: 0, maxLength: 8 }),
);

const arbRowCount = fc.oneof(
  fc.integer({ min: 0, max: PREVIEW_LIMIT + 2 }),
  fc.integer({ min: 0, max: PREVIEW_LIMIT * 3 }),
);

const arbTable: fc.Arbitrary<GenTable> = fc
  .tuple(
    fc.string({ minLength: 1, maxLength: 8 }),
    fc.array(fc.string({ minLength: 1, maxLength: 8 }), { minLength: 1, maxLength: 4 }),
  )
  .chain(([name, columnNames]) =>
    arbRowCount.chain((count) =>
      fc
        .array(
          fc.record({
            deleted: fc.boolean(),
            values: fc.array(arbValue, {
              minLength: columnNames.length,
              maxLength: columnNames.length,
            }),
          }),
          { minLength: count, maxLength: count },
        )
        .map((rows) => ({ name, columnNames, rows })),
    ),
  );

const arbTables = fc.array(arbTable, { minLength: 1, maxLength: 4 });

function toExhumation(tables: readonly GenTable[]): AccessExhumation {
  return {
    ok: true,
    database: {
      version: { formatByte: 0, subVersionByte: 0, engine: 'JET4' },
      pageSize: 4096,
      encoding: { codepage: null, textEncoding: 'UCS2' },
      encrypted: false,
      tables: tables.map((t, i) => ({
        name: t.name,
        tableDefPage: i + 1,
        columns: t.columnNames.map((name, index) => ({
          index,
          name,
          sourceType: 0,
          type: 'unknown' as const,
          length: 0,
          decimals: 0,
          nullable: true,
        })),
        rows: t.rows.map((r) => ({ deleted: r.deleted, values: [...r.values] })),
        header: {
          declared: { recordCount: t.rows.length },
          computed: { recordCount: t.rows.length },
        },
        diagnostics: [],
      })),
      skippedObjects: [],
    },
    fileReport: templateFileReport,
    tableReports: tables.map(() => templateTableReport),
  };
}

function runRequest(bytes: Uint8Array): WorkerRequest {
  return {
    kind: 'run',
    runId: RUN_ID,
    format: null,
    bytes: toArrayBuffer(bytes),
    memoBytes: null,
    stem: 'sample',
  };
}

function startRun(tables: readonly GenTable[], bytes: Uint8Array) {
  const exhumation = toExhumation(tables);
  const counting = createCountingExhume({ exhumeAccess: () => exhumation });
  const handle = createHandler(counting.deps);
  const result = handle(runRequest(bytes));
  return { handle, result };
}

function expectPreview(response: WorkerResponse): TablePreview {
  if (response.kind !== 'preview') {
    throw new Error(`Expected a preview response, found kind ${response.kind}.`);
  }
  return response.preview;
}

function expectMatchesTable(preview: TablePreview, table: GenTable, index: number): void {
  const expectedRows = table.rows.slice(0, PREVIEW_LIMIT);
  expect(preview.tableIndex).toBe(index);
  expect(preview.rows.length).toBeLessThanOrEqual(PREVIEW_LIMIT);
  expect(preview.columns.map((c) => c.name)).toEqual(table.columnNames);
  // Order, deleted flags, and every value (null, 0, -0, "", booleans, raw bytes) are preserved.
  expect(preview.rows.map((r) => ({ deleted: r.deleted, values: [...r.values] }))).toEqual(
    expectedRows,
  );
  expect(preview.totalRowCount).toBe(table.rows.length);
  expect(preview.truncated).toBe(table.rows.length > PREVIEW_LIMIT);
}

describe('Property 19: table preview request', () => {
  it('returns at most PREVIEW_LIMIT leading rows and the columns of the requested table', () => {
    // Feature: web-app, Property 19: A table preview request returns at most the preview limit, matching that table
    // **Validates: Requirements 4.7, 11.1**
    fc.assert(
      fc.property(arbTables, arbAccessLike, fc.nat(), (tables, bytes, pick) => {
        const { handle, result } = startRun(tables, bytes);
        expect(result.kind).toBe('result');
        if (result.kind === 'result') {
          const first = tables[0];
          if (first === undefined) throw new Error('Generator produced no table.');
          expectMatchesTable(result.preview, first, 0);
        }
        const index = pick % tables.length;
        const table = tables[index];
        if (table === undefined) throw new Error('Index out of generated range.');
        const response = handle({ kind: 'preview', runId: RUN_ID, tableIndex: index });
        expect(response.runId).toBe(RUN_ID);
        expectMatchesTable(expectPreview(response), table, index);
      }),
      { numRuns: RUNS },
    );
  });

  it('answers every table index in range from the same run', () => {
    fc.assert(
      fc.property(arbTables, arbAccessLike, (tables, bytes) => {
        const { handle } = startRun(tables, bytes);
        tables.forEach((table, index) => {
          const response = handle({ kind: 'preview', runId: RUN_ID, tableIndex: index });
          expectMatchesTable(expectPreview(response), table, index);
        });
      }),
      { numRuns: RUNS },
    );
  });

  it('returns an error response, and does not throw, for an out-of-range index', () => {
    const arbBadIndex = (count: number): fc.Arbitrary<number> =>
      fc.oneof(
        fc.integer({ min: count, max: count + 1000 }),
        fc.integer({ min: -1000, max: -1 }),
        fc.constantFrom(
          Number.NaN,
          Number.POSITIVE_INFINITY,
          Number.NEGATIVE_INFINITY,
          0.5,
          Number.MAX_SAFE_INTEGER,
        ),
      );
    fc.assert(
      fc.property(
        arbTables.chain((tables) => fc.tuple(fc.constant(tables), arbBadIndex(tables.length))),
        arbAccessLike,
        ([tables, badIndex], bytes) => {
          const { handle } = startRun(tables, bytes);
          const response = handle({ kind: 'preview', runId: RUN_ID, tableIndex: badIndex });
          expect(response.kind).toBe('error');
          expect(response.runId).toBe(RUN_ID);
        },
      ),
      { numRuns: RUNS },
    );
  });

  it('returns an error response, and does not throw, for a preview before any run', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -5, max: 20 }),
        fc.integer({ min: 0, max: 1000 }),
        (index, runId) => {
          const counting = createCountingExhume();
          const handle = createHandler(counting.deps);
          const response = handle({ kind: 'preview', runId, tableIndex: index });
          expect(response.kind).toBe('error');
          expect(response.runId).toBe(runId);
          expect(counting.total()).toBe(0);
        },
      ),
      { numRuns: RUNS },
    );
  });

  it('keeps raw-byte values as the same bytes, not dropped or replaced', () => {
    const arbBytesTable = fc
      .array(fc.uint8Array({ minLength: 0, maxLength: 16 }), { minLength: 1, maxLength: 70 })
      .map((blobs): GenTable => ({
        name: 'blobs',
        columnNames: ['DATA'],
        rows: blobs.map((blob) => ({ deleted: false, values: [blob] })),
      }));
    fc.assert(
      fc.property(arbBytesTable, (table) => {
        const { handle } = startRun([table], Uint8Array.from([0, 0, 0, 0, ...ACE]));
        const preview = expectPreview(handle({ kind: 'preview', runId: RUN_ID, tableIndex: 0 }));
        preview.rows.forEach((row, i) => {
          const value = row.values[0];
          const source = table.rows[i]?.values[0];
          expect(value).toBeInstanceOf(Uint8Array);
          expect(value).toEqual(source);
        });
        expect(preview.rows.length).toBe(Math.min(table.rows.length, PREVIEW_LIMIT));
      }),
      { numRuns: RUNS },
    );
  });
});
