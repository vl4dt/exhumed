import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { parseDbf } from '../../src/dbf-parse.js';
import type { DbfTable } from '../../src/dbf/types.js';
import { sha256Hex } from '../../src/hash/sha256.js';
import { buildReport } from '../../src/report/build.js';
import { columnChecksum, deletionFlagsChecksum } from '../../src/report/checksum.js';
import type { ReportInput } from '../../src/report/types.js';
import { arbDamagedFile, arbValidFile } from '../arbitraries.js';

// Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 17.1, 17.2

const RUNS = { numRuns: 150 };

function inputOf(bytes: Uint8Array, memo: Uint8Array | undefined): ReportInput {
  return memo === undefined
    ? { dbfByteLength: bytes.length }
    : { dbfByteLength: bytes.length, memoByteLength: memo.length };
}

/** Written from R4.5: ASCII 'exhumed.deleted.v1:' + decimal count + LF, then one byte per row. */
function deletionStream(flags: readonly boolean[]): Uint8Array {
  const header = `exhumed.deleted.v1:${String(flags.length)}\n`;
  const out = new Uint8Array(header.length + flags.length);
  for (let i = 0; i < header.length; i += 1) {
    out[i] = header.charCodeAt(i);
  }
  flags.forEach((flag, i) => {
    out[header.length + i] = flag ? 0x01 : 0x00;
  });
  return out;
}

function checkRowTotals(table: DbfTable, bytes: Uint8Array, memo: Uint8Array | undefined): void {
  const report = buildReport({ ok: true, value: table, warnings: [] }, inputOf(bytes, memo));
  const rows = report.rows;

  // Counts derived from the table, not from build.ts.
  let deleted = 0;
  for (const row of table.rows) {
    if (row.deleted) deleted += 1;
  }
  const returned = table.rows.length;

  expect(report.outcome).toBe('RECOVERED');
  expect(rows.declared).toBe(table.header.declared.recordCount); // 4.1
  expect(rows.computed).toBe(table.header.computed.recordCount); // 4.2
  expect(rows.returned).toBe(returned); // 4.3
  expect(rows.deleted).toBe(deleted); // 4.4
  expect(rows.live).toBe(returned - deleted); // 4.4
  expect((rows.deleted ?? -1) + (rows.live ?? -1)).toBe(rows.returned); // 17.1
  expect(rows.declaredMatchesComputed).toBe(
    table.header.declared.recordCount === table.header.computed.recordCount,
  ); // 4.6, 4.7

  const flags = table.rows.map((r) => r.deleted);
  expect(rows.deletionFlagsChecksum).toBe(sha256Hex(deletionStream(flags))); // 4.5

  // 4.8, 17.2: deleted rows stay in every column count and checksum.
  expect(report.columns.length).toBe(table.columns.length);
  report.columns.forEach((column, j) => {
    expect(column.valueCount).toBe(returned);
    expect(column.nullCount + column.presentCount).toBe(returned);
    const allValues = table.rows.map((r) => r.values[j] ?? null);
    expect(column.checksum.value).toBe(
      columnChecksum(table.columns[j]?.type ?? 'unknown', allValues),
    );
  });

  const detail = report.checks.find((c) => c.id === 'ROWS_DECLARED_EQUALS_COMPUTED')?.detail ?? '';
  if (rows.declaredMatchesComputed === false) {
    expect(detail).toContain(String(rows.declared));
    expect(detail).toContain(String(rows.computed));
  }
}

function checkParsed(bytes: Uint8Array, memo: Uint8Array | undefined): void {
  const result = parseDbf(bytes, memo);
  fc.pre(result.ok);
  if (result.ok) checkRowTotals(result.value, bytes, memo);
}

describe('row totals', () => {
  // Feature: verification-report, Property 6: Row totals agree with the table
  it('agree with the table for valid files', () => {
    fc.assert(
      fc.property(arbValidFile, (file) => {
        checkParsed(file.dbf, file.memo);
      }),
      RUNS,
    );
  });

  // Feature: verification-report, Property 6: Row totals agree with the table
  it('agree with the table for damaged files that still parse', () => {
    fc.assert(
      fc.property(arbDamagedFile, (file) => {
        checkParsed(file.dbf, file.memo);
      }),
      { ...RUNS, numRuns: 200 },
    );
  });

  // Feature: verification-report, Property 6: Row totals agree with the table
  it('a deleted row is counted in returned, valueCount and the checksums', () => {
    fc.assert(
      fc.property(arbValidFile, fc.nat(), (file, k) => {
        const result = parseDbf(file.dbf, file.memo);
        fc.pre(result.ok && result.value.rows.length > 0);
        if (!result.ok) return;
        const table = result.value;
        const at = k % table.rows.length;
        const flip = (deleted: boolean): DbfTable => ({
          ...table,
          rows: table.rows.map((r, i) => (i === at ? { ...r, deleted } : r)),
        });
        const live = buildReport(
          { ok: true, value: flip(false), warnings: [] },
          inputOf(file.dbf, file.memo),
        );
        const gone = buildReport(
          { ok: true, value: flip(true), warnings: [] },
          inputOf(file.dbf, file.memo),
        );
        expect(gone.rows.returned).toBe(live.rows.returned);
        expect(gone.rows.deleted).toBe((live.rows.deleted ?? 0) + 1);
        expect(gone.rows.live).toBe((live.rows.live ?? 0) - 1);
        expect(gone.rows.deletionFlagsChecksum).not.toBe(live.rows.deletionFlagsChecksum);
        expect(gone.columns.map((c) => c.valueCount)).toEqual(
          live.columns.map((c) => c.valueCount),
        );
        expect(gone.columns.map((c) => c.checksum.value)).toEqual(
          live.columns.map((c) => c.checksum.value),
        );
      }),
      RUNS,
    );
  });

  // Feature: verification-report, Property 6: Row totals agree with the table
  it('flipping any single deleted flag changes the deletion checksum', () => {
    fc.assert(
      fc.property(fc.array(fc.boolean(), { minLength: 1, maxLength: 40 }), fc.nat(), (flags, k) => {
        const at = k % flags.length;
        const flipped = flags.map((f, i) => (i === at ? !f : f));
        expect(deletionFlagsChecksum(flipped)).not.toBe(deletionFlagsChecksum(flags));
        expect(deletionFlagsChecksum(flags)).toBe(sha256Hex(deletionStream(flags)));
      }),
      RUNS,
    );
  });
});
