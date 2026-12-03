// Generators for the Access table list tests (web-app, task 32.1).
//
// Each case carries `{ tables, naming }` of equal length, where `naming` comes from the real core
// `slugifyTableNames` so the slugs always match core. Hostile-text and AccessFileReport
// generators are imported from ../report-view/arbitraries.ts. Built from fast-check
// combinators only, so shrinking works.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { exhumeAccess, slugifyTableNames } from '@exhumed/core';
import type { AccessFileReport, TableNamingEntry } from '@exhumed/core';
import { arbAccessFileReport, arbReportText, arbVeryLongText } from '../report-view/arbitraries.js';

/** The `AccessFileReportTable` shape from core (not exported by name). */
export type TableListTable = AccessFileReport['tables'][number];

/** One table list input: the report's tables and the matching core naming entries. */
export interface TableListCase {
  tables: TableListTable[];
  naming: TableNamingEntry[];
}

// ---- Names -----------------------------------------------------------------------------------

/** Names that collide with each other case-insensitively or after sanitizing. */
export const COLLIDING_NAMES: readonly string[] = [
  'A/B',
  'A_B',
  'a_b',
  'A B',
  'a:b',
  'Orders',
  'orders',
  'ORDERS',
  'Orders ',
  'Ünïcode',
  'Ünicode',
  'Ñ',
  'Ö',
];

/** Windows device names, in several cases, with and without a suffix. */
export const DEVICE_NAMES: readonly string[] = [
  'CON',
  'con',
  'Con',
  'PRN',
  'aux',
  'AUX',
  'NUL',
  'nul',
  'COM1',
  'com9',
  'LPT1',
  'lpt9',
  'CON.txt',
  'CON_T',
];

const arbCollidingName: fc.Arbitrary<string> = fc.constantFrom(...COLLIDING_NAMES);
const arbDeviceName: fc.Arbitrary<string> = fc.constantFrom(...DEVICE_NAMES);

/** Names longer than the 100 character slug candidate limit, some sharing a long prefix. */
const arbLongName: fc.Arbitrary<string> = fc.oneof(
  arbVeryLongText,
  fc
    .tuple(fc.integer({ min: 100, max: 300 }), fc.constantFrom('', '1', '2', 'x'))
    .map(([n, tail]) => 'long_table_'.repeat(30).slice(0, n) + tail),
);

/** Any table name: ordinary, hostile, colliding, device, empty or very long. */
export const arbTableName: fc.Arbitrary<string> = fc.oneof(
  { weight: 4, arbitrary: arbReportText },
  { weight: 3, arbitrary: arbCollidingName },
  { weight: 2, arbitrary: arbDeviceName },
  { weight: 1, arbitrary: fc.constant('') },
  { weight: 1, arbitrary: arbLongName },
);

// ---- Tables and cases ------------------------------------------------------------------------

const arbCount: fc.Arbitrary<number> = fc.oneof(
  fc.integer({ min: 0, max: 50 }),
  fc.constantFrom(0, 65535, 0xffffffff),
);

/** Builds tables with positional indexes, as core numbers them, and the matching naming list. */
function buildCase(
  entries: readonly {
    name: string;
    tableDefPage: number;
    rowCount: number;
    diagnosticCount: number;
  }[],
): TableListCase {
  const tables = entries.map((e, index): TableListTable => ({
    index,
    name: e.name,
    tableDefPage: e.tableDefPage,
    rowCount: e.rowCount,
    diagnosticCount: e.diagnosticCount,
  }));
  return { tables, naming: slugifyTableNames(tables.map((t) => t.name)) };
}

const arbEntryWith = (
  name: fc.Arbitrary<string>,
): fc.Arbitrary<{
  name: string;
  tableDefPage: number;
  rowCount: number;
  diagnosticCount: number;
}> =>
  fc.record({
    name,
    tableDefPage: fc.integer({ min: 0, max: 0xffffff }),
    rowCount: arbCount,
    diagnosticCount: arbCount,
  });

const arbCaseWith = (
  name: fc.Arbitrary<string>,
  minLength: number,
  maxLength: number,
): fc.Arbitrary<TableListCase> =>
  fc.array(arbEntryWith(name), { minLength, maxLength }).map(buildCase);

/** The zero-table case. */
export const emptyTableListCase: TableListCase = { tables: [], naming: [] };

/** Cases built from any names, zero to eight tables. */
export const arbMixedTableListCase: fc.Arbitrary<TableListCase> = arbCaseWith(arbTableName, 0, 8);

/** Cases of two to eight tables whose names collide case-insensitively or after sanitizing. */
export const arbCollidingTableListCase: fc.Arbitrary<TableListCase> = arbCaseWith(
  arbCollidingName,
  2,
  8,
);

/** Cases of one to six tables named after Windows devices. */
export const arbDeviceTableListCase: fc.Arbitrary<TableListCase> = arbCaseWith(arbDeviceName, 1, 6);

/** Cases derived from a generated AccessFileReport, tables renumbered by position. */
export const arbReportTableListCase: fc.Arbitrary<TableListCase> = arbAccessFileReport.map(
  (report) => buildCase(report.tables),
);

/** Zero tables, mixed names, colliding names, device names, or tables of a generated report. */
export const arbTableListCase: fc.Arbitrary<TableListCase> = fc.oneof(
  { weight: 1, arbitrary: fc.constant(emptyTableListCase) },
  { weight: 4, arbitrary: arbMixedTableListCase },
  { weight: 3, arbitrary: arbCollidingTableListCase },
  { weight: 1, arbitrary: arbDeviceTableListCase },
  { weight: 2, arbitrary: arbReportTableListCase },
);

/** Cases with at least one table. */
export const arbNonEmptyTableListCase: fc.Arbitrary<TableListCase> = arbTableListCase.filter(
  (c) => c.tables.length > 0,
);

// ---- Real cases ------------------------------------------------------------------------------

const samplesDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'samples');

function realCase(...parts: string[]): TableListCase {
  const bytes = new Uint8Array(readFileSync(join(samplesDir, ...parts)));
  const tables = exhumeAccess(bytes).fileReport.tables;
  return { tables, naming: slugifyTableNames(tables.map((t) => t.name)) };
}

/** Real cases from core exhumeAccess on samples/access/jackcess. */
export const realTableListCases: Readonly<Record<string, TableListCase>> = {
  'testV2007.accdb': realCase('access', 'jackcess', 'testV2007.accdb'),
  'test2V2000.mdb': realCase('access', 'jackcess', 'test2V2000.mdb'),
  'testV1997.mdb': realCase('access', 'jackcess', 'testV1997.mdb'),
  'testTurkishV2003.mdb': realCase('access', 'jackcess', 'testTurkishV2003.mdb'),
};

/** A real unreadable Access input: no tables. */
export const realUnreadableTableListCase: TableListCase = {
  tables: [],
  naming: slugifyTableNames([]),
};
