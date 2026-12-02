// Three small synthetic tables for the writer self-check (task 13.5). Shared by writer.test.ts.
// All content is invented.

import type { ColumnSpec, ColumnType, TableSpec } from './model.js';

function col(
  name: string,
  type: ColumnType,
  length: number,
  decimals = 0,
  nullable = false,
): ColumnSpec {
  return { name, type, length, decimals, nullable };
}

const base = {
  eofMarker: true,
  vfpBacklink: false,
  clipperExtended: false,
  header: {},
  lastUpdate: [26, 10, 15] as [number, number, number],
};

/** dBASE III, CP437: C, N, D, L; one deleted row; blank number and date. */
export const ledger: TableSpec = {
  ...base,
  family: 'DBASE_III',
  languageDriver: 0x01,
  columns: [
    col('NAME', 'C', 10),
    col('AMOUNT', 'N', 8, 2),
    col('BORN', 'D', 8),
    col('PAID', 'L', 1),
  ],
  rows: [
    {
      deleted: false,
      cells: [
        { kind: 'value', value: 'Alice' },
        { kind: 'value', value: 12.5 },
        { kind: 'value', value: '1980-02-29' },
        { kind: 'value', value: true },
      ],
    },
    {
      deleted: true,
      cells: [
        { kind: 'value', value: 'Bob' },
        { kind: 'null' },
        { kind: 'null' },
        { kind: 'null' },
      ],
    },
    {
      deleted: false,
      cells: [
        { kind: 'value', value: 'Cy' },
        { kind: 'value', value: -0.75 },
        { kind: 'value', value: '2026-01-01' },
        { kind: 'value', value: false },
      ],
    },
  ],
};

/** dBASE IV with a `.dbt` memo: one memo value, one blank pointer. */
export const notes: TableSpec = {
  ...base,
  family: 'DBASE_IV',
  languageDriver: 0x01,
  columns: [col('ID', 'N', 4), col('NOTE', 'M', 10)],
  rows: [
    {
      deleted: false,
      cells: [
        { kind: 'value', value: 1 },
        { kind: 'value', value: 'First note' },
      ],
    },
    { deleted: false, cells: [{ kind: 'value', value: 2 }, { kind: 'null' }] },
  ],
  memo: {
    format: 'dbt4',
    blockSize: 512,
    blocks: [
      {
        pointerOwner: [0, 1],
        data: Uint8Array.of(0x46, 0x69, 0x72, 0x73, 0x74, 0x20, 0x6e, 0x6f, 0x74, 0x65),
      },
    ],
  },
};

/** Visual FoxPro: nullable C and Y with the `_NullFlags` byte, plus I and T. */
export const stock: TableSpec = {
  ...base,
  family: 'VFP',
  languageDriver: 0x03,
  columns: [
    col('SKU', 'C', 5, 0, true),
    col('QTY', 'I', 4),
    col('PRICE', 'Y', 8, 4, true),
    col('SEEN', 'T', 8),
  ],
  rows: [
    {
      deleted: false,
      cells: [
        { kind: 'value', value: 'A-100' },
        { kind: 'value', value: -7 },
        { kind: 'value', value: '19.9900' },
        { kind: 'value', value: '2026-03-04T05:06:07.089' },
      ],
    },
    {
      deleted: false,
      cells: [
        { kind: 'null' },
        { kind: 'value', value: 0 },
        { kind: 'null' },
        { kind: 'value', value: '1999-12-31T23:59:59.000' },
      ],
    },
  ],
};

export const tables = { ledger, notes, stock } as const;
