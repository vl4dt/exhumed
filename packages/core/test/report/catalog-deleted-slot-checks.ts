// Shared checks for the catalog deleted-slot attribution tests (spec deleted-slot-attribution).
//
// `checkCatalogSlots` states the expected behavior of `exhumeAccess` for a file whose catalog
// (MSysObjects) holds empty deleted slots: one catalog code at file level, inside a catalog data
// page, and no deleted-slot code in any table report except the table's own. Assertions use
// `Diagnostic.code` only. The catalog data pages are found from the bytes, not from the parser:
// a type 0x01 page whose table-definition pointer is page 2, where the writer puts MSysObjects.

import { expect } from 'vitest';
import { exhumeAccess } from '../../src/access-exhume.js';
import { UNREGISTERED_EXPLANATION, explanationFor } from '../../src/report/explanations.js';
import type { AccessEngine, AccessSpec, AccessTableSpec } from '../access-writer/model.js';
import { writeAccess } from '../access-writer/writer.js';

export const CATALOG_CODE = 'MDB_CATALOG_DELETED_SLOT_EMPTY';
export const TABLE_CODE = 'MDB_DELETED_SLOT_EMPTY';

const CATALOG_TDEF_PAGE = 2;

/** Byte ranges `[start, end)` of the catalog data pages. */
export function catalogDataPageRanges(bytes: Uint8Array): Array<[number, number]> {
  const pageSize = bytes[0x14] === 0x00 ? 2048 : 4096;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: Array<[number, number]> = [];
  for (let p = 1; (p + 1) * pageSize <= bytes.length; p++) {
    if (
      bytes[p * pageSize] === 0x01 &&
      view.getUint32(p * pageSize + 4, true) === CATALOG_TDEF_PAGE
    ) {
      out.push([p * pageSize, (p + 1) * pageSize]);
    }
  }
  return out;
}

export function codesOf(entries: ReadonlyArray<{ code: string }>): string[] {
  return entries.map((e) => e.code);
}

function count(codes: readonly string[], code: string): number {
  return codes.filter((c) => c === code).length;
}

/**
 * `tableSlots[i]` is the number of empty deleted slots written into user table `i`; each table
 * with `n >= 1` owns exactly one `MDB_DELETED_SLOT_EMPTY`, every other table owns none.
 */
export function checkCatalogSlots(bytes: Uint8Array, tableSlots: readonly number[]): void {
  const result = exhumeAccess(bytes);
  expect(result.ok).toBe(true);
  if (!result.ok) return;

  const fileCodes = codesOf(result.fileReport.diagnostics);
  expect(count(fileCodes, CATALOG_CODE)).toBe(1);
  expect(count(fileCodes, TABLE_CODE)).toBe(0);

  const entry = result.fileReport.diagnostics.find((d) => d.code === CATALOG_CODE);
  expect(entry).toBeDefined();
  const offset = entry?.offset ?? -1;
  expect(offset).toBeGreaterThanOrEqual(0);
  expect(offset).toBeLessThanOrEqual(bytes.length);
  const inCatalogPage = catalogDataPageRanges(bytes).some(([s, e]) => offset >= s && offset < e);
  expect(inCatalogPage).toBe(true);

  expect(result.tableReports).toHaveLength(tableSlots.length);
  expect(result.database.tables).toHaveLength(tableSlots.length);
  tableSlots.forEach((slots, i) => {
    const reportCodes = codesOf(result.tableReports[i]?.diagnostics ?? []);
    const parsedCodes = codesOf(result.database.tables[i]?.diagnostics ?? []);
    for (const codes of [reportCodes, parsedCodes]) {
      expect(count(codes, CATALOG_CODE)).toBe(0);
      expect(count(codes, TABLE_CODE)).toBe(slots > 0 ? 1 : 0);
    }
  });

  const explanation = explanationFor(CATALOG_CODE);
  expect(explanation).not.toBe(UNREGISTERED_EXPLANATION);
  const text = `${explanation.meaning} ${explanation.effect} ${explanation.action}`;
  expect(text.toLowerCase()).not.toContain('per table');
}

// ---- Spec building -----------------------------------------------------------------------------

export interface TableShape {
  /** Values of live rows, one LONGINT column. */
  values: readonly number[];
  /** Empty deleted slots written into this table. */
  emptySlots: number;
}

export function buildSpec(
  engine: AccessEngine,
  tables: readonly TableShape[],
  catalogEmptyDeleted: number,
): AccessSpec {
  const specs = tables.map((t, i): AccessTableSpec => ({
    name: `T${i}`,
    columns: [{ name: 'Id', type: 'LONGINT' }],
    rows: [
      ...t.values.map((v) => ({
        deleted: false,
        cells: [{ kind: 'value' as const, value: v }],
      })),
      ...Array.from({ length: t.emptySlots }, () => ({
        deleted: true,
        emptyDeletedOverflow: true,
        cells: [],
      })),
    ],
  }));
  return { engine, tables: specs, catalogEmptyDeleted };
}

export function writeChecked(spec: AccessSpec): Uint8Array {
  const written = writeAccess(spec);
  expect(written.problems).toEqual([]);
  return written.bytes;
}
