import type { CsvTable, DbfValue } from '@exhumed/core';

/** Most rows a preview carries. */
export const PREVIEW_LIMIT = 50;

export interface TablePreview {
  /** Index into the Access tables; null for a dBase table. */
  tableIndex: number | null;
  columns: readonly { name: string }[];
  rows: readonly { deleted: boolean; values: readonly DbfValue[] }[];
  totalRowCount: number;
  /** True when totalRowCount > rows.length. */
  truncated: boolean;
}

/**
 * Builds the preview of a table: its columns and its first PREVIEW_LIMIT rows, in order.
 * Deleted flags and values are carried over unchanged; byte values keep their identity.
 * Takes the structural type of a DbfTable or an AccessTable. Does not mutate the table.
 */
export function sliceTablePreview(table: CsvTable, tableIndex: number | null): TablePreview {
  const rows = table.rows.slice(0, PREVIEW_LIMIT).map((row) => ({
    deleted: row.deleted,
    values: row.values.slice(),
  }));
  return {
    tableIndex,
    columns: table.columns.map((column) => ({ name: column.name })),
    rows,
    totalRowCount: table.rows.length,
    truncated: table.rows.length > rows.length,
  };
}
