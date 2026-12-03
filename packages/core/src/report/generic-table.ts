import type { DbfValue } from '../dbf/types.js';

/**
 * Format-neutral column shape consumed by the report builder, checksums, loss
 * analysis and checks. Only the format adapter touches format-specific types.
 */
export interface GenericColumn {
  name: string;
  sourceType: string;
  normalizedType: string;
  length: number;
  decimals: number;
  /** One per returned row, aligned with GenericTable.deleted. */
  values: readonly DbfValue[];
}

/** Format-neutral table shape. */
export interface GenericTable {
  columns: readonly GenericColumn[];
  /** One per returned row; length equals every column's values.length. */
  deleted: readonly boolean[];
  declaredRowCount: number | null;
  computedRowCount: number | null;
  /** False when the format has no deletion flag concept. */
  hasDeletionConcept: boolean;
}
