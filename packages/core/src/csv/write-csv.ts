import type { DbfValue } from '../dbf/types.js';
import { encodeRawToken } from './raw-token.js';

/** The part of a DBF or Access table the CSV writer reads. */
export interface CsvTable {
  columns: ReadonlyArray<{ name: string }>;
  rows: ReadonlyArray<{ deleted: boolean; values: readonly DbfValue[] }>;
}

/**
 * CSV field quoting per RFC 4180.
 *
 * A string containing a comma, double quote, CR, or LF is wrapped in double quotes with every
 * internal double quote doubled. Any other string is written unchanged. The empty string is
 * returned unchanged here; `tableToCsv` writes it as `""` to distinguish it from null.
 */
export function quoteCsvField(text: string): string {
  if (!/[,"\r\n]/.test(text)) return text;
  return `"${text.replace(/"/g, '""')}"`;
}

/** Prefix of the raw-bytes token; see `encodeRawToken`. */
const RAW_PREFIX = '=RAW:';

/**
 * Quotes a text value (string cell or column name). Text starting with `=RAW:` is always
 * quoted, so an unquoted `=RAW:` cell is a bytes token and a quoted one is text.
 */
function quoteTextField(text: string): string {
  if (text.startsWith(RAW_PREFIX)) return `"${text.replace(/"/g, '""')}"`;
  return quoteCsvField(text);
}

function encodeCell(value: DbfValue): string {
  if (value === null) return '';
  if (value instanceof Uint8Array) return encodeRawToken(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return Object.is(value, -0) ? '0' : String(value);
  return value === '' ? '""' : quoteTextField(value);
}

/**
 * Serializes a table as RFC 4180 CSV: fields joined with `,`, every row (including the last)
 * terminated by `\r\n`. The first column is `_deleted` (`1` or `0`). Column names in the header
 * row are quoted by the same rule as string values, including the `=RAW:` rule.
 */
export function tableToCsv(table: CsvTable): string {
  const lines: string[] = [];
  lines.push(['_deleted', ...table.columns.map((c) => quoteTextField(c.name))].join(','));
  for (const row of table.rows) {
    lines.push([row.deleted ? '1' : '0', ...row.values.map(encodeCell)].join(','));
  }
  return lines.map((line) => `${line}\r\n`).join('');
}
