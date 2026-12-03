import type { DbfValue } from '@exhumed/core';

/** Tagged, JSON-representable encoding of a DBF cell value (Requirement 3.5). */
export type PreviewValue =
  | { kind: 'null' }
  | { kind: 'string'; value: string }
  | { kind: 'number'; value: number }
  | { kind: 'boolean'; value: boolean }
  | { kind: 'bytes'; hex: string };

/** The part of a table a preview reads. Satisfied by DbfTable and AccessTable. */
export interface PreviewSource {
  readonly columns: readonly {
    readonly index: number;
    readonly name: string;
    readonly type: string;
  }[];
  readonly rows: readonly { readonly values: readonly DbfValue[] }[];
}

export interface PreviewColumn {
  readonly index: number;
  readonly name: string;
  readonly type: string;
}

export interface TablePreview {
  readonly columns: PreviewColumn[];
  readonly rows: PreviewValue[][];
  readonly totalRows: number;
  readonly includedRows: number;
  readonly rowsOmitted: boolean;
}

function toHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += (bytes[i] ?? 0).toString(16).padStart(2, '0');
  }
  return out;
}

/**
 * Encodes one DBF value so that null, 0, "" and raw bytes stay distinct
 * after JSON serialization. Bytes become lowercase hex.
 */
export function encodePreviewValue(value: DbfValue): PreviewValue {
  if (value === null) return { kind: 'null' };
  if (typeof value === 'string') return { kind: 'string', value };
  if (typeof value === 'number') return { kind: 'number', value };
  if (typeof value === 'boolean') return { kind: 'boolean', value };
  return { kind: 'bytes', hex: toHex(value) };
}

/** Shapes the table's columns, in order, into `index`, `name`, `type` records. */
export function shapePreviewColumns(columns: PreviewSource['columns']): PreviewColumn[] {
  return columns.map((c) => ({ index: c.index, name: c.name, type: c.type }));
}

/** Maximum number of rows a preview may include (Requirement 3.2). */
export const MAX_PREVIEW_ROWS = 50;

/** Default serialized-size bound for a preview: 1 MiB (Requirement 3.6). */
export const DEFAULT_PREVIEW_BYTE_LIMIT = 1_048_576;

const utf8 = new TextEncoder();

function serializedBytes(preview: TablePreview): number {
  return utf8.encode(JSON.stringify(preview)).length;
}

function clampMaxRows(requested: number | undefined): number {
  if (requested === undefined || Number.isNaN(requested)) return MAX_PREVIEW_ROWS;
  return Math.min(MAX_PREVIEW_ROWS, Math.max(0, Math.floor(requested)));
}

function assemble(
  columns: PreviewColumn[],
  table: PreviewSource,
  includedRows: number,
): TablePreview {
  const rows: PreviewValue[][] = [];
  for (let i = 0; i < includedRows; i++) {
    const row = table.rows[i];
    if (row === undefined) break;
    rows.push(row.values.map(encodePreviewValue));
  }
  return {
    columns,
    rows,
    totalRows: table.rows.length,
    includedRows: rows.length,
    rowsOmitted: rows.length < table.rows.length,
  };
}

/**
 * Builds a bounded preview of `table`. `requestedMaxRows` is clamped to
 * [0, 50]. If the JSON-serialized preview exceeds `byteLimit` UTF-8 bytes,
 * `includedRows` is halved and the preview rebuilt until it fits or reaches
 * 0. Columns are never dropped, so a preview whose columns alone exceed
 * `byteLimit` is returned with zero rows. `totalRows`, `includedRows` and
 * `rowsOmitted` always state the truth.
 */
export function buildTablePreview(
  table: PreviewSource,
  requestedMaxRows: number | undefined,
  byteLimit: number,
): TablePreview {
  const columns = shapePreviewColumns(table.columns);
  let preview = assemble(columns, table, clampMaxRows(requestedMaxRows));
  while (preview.includedRows > 0 && serializedBytes(preview) > byteLimit) {
    preview = assemble(columns, table, Math.floor(preview.includedRows / 2));
  }
  return preview;
}
