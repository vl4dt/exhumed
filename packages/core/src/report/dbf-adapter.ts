import type { DbfTable, DbfValue } from '../dbf/types.js';
import type { GenericColumn, GenericTable } from './generic-table.js';

/**
 * The only DBF-specific step in the report path. Transposes row-major DBF
 * rows into per-column value lists and copies the deletion flags and counts.
 * Does not mutate its input; every array returned is freshly allocated.
 */
export function dbfTableToGeneric(table: DbfTable): GenericTable {
  const columns: GenericColumn[] = table.columns.map((column, j) => {
    const values: DbfValue[] = [];
    for (const row of table.rows) {
      // A row shorter than the column list yields null rather than undefined,
      // so every column holds exactly one value per returned row.
      values.push(row.values[j] ?? null);
    }
    return {
      name: column.name,
      sourceType: column.sourceType,
      normalizedType: column.type,
      length: column.length,
      decimals: column.decimals,
      values,
    };
  });

  return {
    columns,
    deleted: table.rows.map((row) => row.deleted),
    declaredRowCount: table.header.declared.recordCount,
    computedRowCount: table.header.computed.recordCount,
    hasDeletionConcept: true,
  };
}
