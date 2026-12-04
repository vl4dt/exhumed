// Properties 2 and 3 (preservation and attribution), spec deleted-slot-attribution.
//
// **Validates: Requirements 2.4, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6**
//
// Baseline recorded on the code before the fix. The file-level catalog code is named only through
// the shared helpers, to check it stays out of table reports and rows. The reference for
// "unchanged" is the same spec
// written with `catalogEmptyDeleted` set to 0: catalog slots cannot affect user tables, so
// per-table reports, rows and checksums must equal that reference. Full reports are not
// snapshotted, because the file-level diagnostic is the part that changes.
//
// DBF guard: the existing DBF golden files (test/golden/golden.test.ts, test/golden/report.test.ts)
// pin DBF output byte for byte and stay in the suite unchanged. No new DBF byte check is added.
//
// Assertions use `Diagnostic.code` only.

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { exhumeAccess } from '../../src/access-exhume.js';
import type { AccessEngine } from '../access-writer/model.js';
import {
  buildSpec,
  CATALOG_CODE,
  codesOf,
  TABLE_CODE,
  writeChecked,
  type TableShape,
} from './catalog-deleted-slot-checks.js';

const arbEngine: fc.Arbitrary<AccessEngine> = fc.constantFrom<AccessEngine>(
  'JET3',
  'JET4',
  'ACE_2007',
  'ACE_2010',
);

const arbTable: fc.Arbitrary<TableShape> = fc.record({
  values: fc.array(fc.integer({ min: -1000, max: 1000 }), { maxLength: 3 }),
  emptySlots: fc.integer({ min: 0, max: 3 }),
});

const arbTables = fc.array(arbTable, { maxLength: 4 });
const arbCatalogSlots = fc.integer({ min: 1, max: 5 });

function count(codes: readonly string[], code: string): number {
  return codes.filter((c) => c === code).length;
}

describe('per-table output does not depend on catalog empty slots', () => {
  it('equals the same file without catalog slots: reports, rows and checksums', () => {
    fc.assert(
      fc.property(arbEngine, arbTables, arbCatalogSlots, (engine, tables, slots) => {
        const reference = exhumeAccess(writeChecked(buildSpec(engine, tables, 0)));
        const subject = exhumeAccess(writeChecked(buildSpec(engine, tables, slots)));
        expect(reference.ok).toBe(true);
        expect(subject.ok).toBe(true);
        if (!reference.ok || !subject.ok) return;
        // The input digest names the bytes of the file, which differ by design; all else must match.
        const withoutDigest = (r: typeof subject): unknown[] =>
          r.tableReports.map((t) => ({
            ...t,
            source: { ...t.source, inputs: { ...t.source.inputs, dbf: null } },
          }));
        expect(withoutDigest(subject)).toEqual(withoutDigest(reference));
        expect(subject.tableReports.map((t) => t.source.inputs.dbf.byteLength)).toEqual(
          reference.tableReports.map((t) => t.source.inputs.dbf.byteLength),
        );
        expect(subject.database.tables).toEqual(reference.database.tables);
        expect(subject.fileReport.tables).toEqual(reference.fileReport.tables);
        expect(subject.fileReport.skippedObjects).toEqual(reference.fileReport.skippedObjects);
        const checksums = (r: typeof subject): unknown[] =>
          r.tableReports.map((t) => t.columns.map((c) => c.checksum));
        expect(checksums(subject)).toEqual(checksums(reference));
        const rowCounts = (r: typeof subject): unknown[] => r.tableReports.map((t) => t.rows);
        expect(rowCounts(subject)).toEqual(rowCounts(reference));
      }),
    );
  });
});

describe('files without a catalog empty slot', () => {
  it('lists no deleted-slot code at file level and keeps table output as written', () => {
    fc.assert(
      fc.property(arbEngine, arbTables, (engine, tables) => {
        const result = exhumeAccess(writeChecked(buildSpec(engine, tables, 0)));
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(count(codesOf(result.fileReport.diagnostics), TABLE_CODE)).toBe(0);
        expect(result.tableReports).toHaveLength(tables.length);
        expect(result.fileReport.tables).toHaveLength(tables.length);
        tables.forEach((t, i) => {
          expect(result.tableReports[i]?.rows.live).toBe(t.values.length);
        });
      }),
    );
  });
});

describe('empty deleted slots of a user table stay in that table report', () => {
  it('lists one table code in the owning table, counts it, and not at file level', () => {
    fc.assert(
      fc.property(arbEngine, arbTables, fc.integer({ min: 0, max: 5 }), (engine, tables, slots) => {
        const result = exhumeAccess(writeChecked(buildSpec(engine, tables, slots)));
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        // Fixed behaviour: catalog slots raise the catalog code at file level, never the table code.
        expect(count(codesOf(result.fileReport.diagnostics), TABLE_CODE)).toBe(0);
        expect(count(codesOf(result.fileReport.diagnostics), CATALOG_CODE)).toBe(slots > 0 ? 1 : 0);
        tables.forEach((t, i) => {
          const report = result.tableReports[i];
          const own = count(codesOf(report?.diagnostics ?? []), TABLE_CODE);
          expect(own).toBe(t.emptySlots > 0 ? 1 : 0);
          expect(count(codesOf(result.database.tables[i]?.diagnostics ?? []), TABLE_CODE)).toBe(
            own,
          );
          if (report === undefined) return;
          const warnings = report.diagnostics.filter((d) => d.severity === 'warning').length;
          expect(report.summary.warningCount).toBe(warnings);
          if (t.emptySlots > 0) expect(report.summary.warningCount).toBeGreaterThanOrEqual(1);
          const summarized = report.diagnosticSummary.find((s) => s.code === TABLE_CODE);
          expect(summarized?.count ?? 0).toBe(own);
          expect(result.fileReport.tables[i]?.diagnosticCount).toBe(report.diagnostics.length);
        });
      }),
    );
  });
});

describe('idempotence and bounds', () => {
  it('gives equal results on two runs, leaves input unchanged, offsets inside the input', () => {
    fc.assert(
      fc.property(arbEngine, arbTables, fc.integer({ min: 0, max: 5 }), (engine, tables, slots) => {
        const bytes = writeChecked(buildSpec(engine, tables, slots));
        const copy = bytes.slice();
        const first = exhumeAccess(bytes);
        const second = exhumeAccess(bytes);
        expect(second).toEqual(first);
        expect(bytes).toEqual(copy);
        const all = [
          ...first.fileReport.diagnostics,
          ...first.tableReports.flatMap((t) => t.diagnostics),
        ];
        for (const d of all) {
          expect(d.offset).toBeGreaterThanOrEqual(0);
          expect(d.offset).toBeLessThanOrEqual(bytes.length);
        }
      }),
    );
  });
});
