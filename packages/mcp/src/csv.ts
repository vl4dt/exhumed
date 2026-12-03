import type { DbfValue } from '@exhumed/core';

/** The part of a DBF or Access table the CSV writer reads. */
export interface CsvTable {
  columns: ReadonlyArray<{ name: string }>;
  rows: ReadonlyArray<{ deleted: boolean; values: readonly DbfValue[] }>;
}

/*
 * CSV table writer. Mirrors the rules of packages/cli's Table_Writer; this package does not
 * import packages/cli. Keep the two in step with the written specification.
 */

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** Prefix of the raw-bytes token. */
const RAW_PREFIX = '=RAW:';

/** Encodes bytes as `=RAW:` plus unpadded base64url (RFC 4648 section 5). */
function encodeRawToken(bytes: Uint8Array): string {
  let out = RAW_PREFIX;
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = ((bytes[i] ?? 0) << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out +=
      ALPHABET.charAt((n >> 18) & 63) +
      ALPHABET.charAt((n >> 12) & 63) +
      ALPHABET.charAt((n >> 6) & 63) +
      ALPHABET.charAt(n & 63);
  }
  const rest = bytes.length - i;
  if (rest === 1) {
    const n = (bytes[i] ?? 0) << 16;
    out += ALPHABET.charAt((n >> 18) & 63) + ALPHABET.charAt((n >> 12) & 63);
  } else if (rest === 2) {
    const n = ((bytes[i] ?? 0) << 16) | ((bytes[i + 1] ?? 0) << 8);
    out +=
      ALPHABET.charAt((n >> 18) & 63) +
      ALPHABET.charAt((n >> 12) & 63) +
      ALPHABET.charAt((n >> 6) & 63);
  }
  return out;
}

/** RFC 4180 quoting: wrap when the text has a comma, double quote, CR, or LF. */
function quoteCsvField(text: string): string {
  if (!/[,"\r\n]/.test(text)) return text;
  return `"${text.replace(/"/g, '""')}"`;
}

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
 * terminated by `\r\n`. The first column is `_deleted` (`1` or `0`). Null is an empty field,
 * the empty string is `""`, and bytes are an unquoted `=RAW:` token.
 */
export function tableToCsv(table: CsvTable): string {
  const lines: string[] = [];
  lines.push(['_deleted', ...table.columns.map((c) => quoteTextField(c.name))].join(','));
  for (const row of table.rows) {
    lines.push([row.deleted ? '1' : '0', ...row.values.map(encodeCell)].join(','));
  }
  return lines.map((line) => `${line}\r\n`).join('');
}
