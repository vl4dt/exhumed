/**
 * Test-only RFC 4180 reader and `=RAW:` token decoder. Never shipped.
 *
 * Records end at CRLF; a final record without a terminator is accepted. A quoted field may
 * contain commas, CR, LF, and doubled quotes. Each cell keeps whether it was quoted, because
 * an empty unquoted field (null) and a quoted empty field ("") differ, and a quoted `=RAW:`
 * string differs from an unquoted `=RAW:` bytes token.
 */
export interface CsvCell {
  readonly text: string;
  readonly quoted: boolean;
}

export function parseCsvCells(input: string): CsvCell[][] {
  const records: CsvCell[][] = [];
  let record: CsvCell[] = [];
  let field = '';
  let quoted = false;
  let inQuotes = false;
  let pending = false; // the current record has any content or separator

  const endField = (): void => {
    record.push({ text: field, quoted });
    field = '';
    quoted = false;
  };

  for (let i = 0; i < input.length; i++) {
    const ch = input.charAt(i);
    if (inQuotes) {
      if (ch === '"') {
        if (input.charAt(i + 1) === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"' && field === '' && !quoted) {
      inQuotes = true;
      quoted = true;
      pending = true;
    } else if (ch === ',') {
      endField();
      pending = true;
    } else if (ch === '\r' && input.charAt(i + 1) === '\n') {
      endField();
      records.push(record);
      record = [];
      pending = false;
      i++;
    } else {
      field += ch;
      pending = true;
    }
  }
  if (pending || inQuotes) {
    endField();
    records.push(record);
  }
  return records;
}

const RAW_PREFIX = '=RAW:';
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** Decodes `=RAW:` + unpadded base64url. Returns null when the prefix or body is invalid. */
export function decodeRawToken(token: string): Uint8Array | null {
  if (!token.startsWith(RAW_PREFIX)) return null;
  const body = token.slice(RAW_PREFIX.length);
  if (body.length % 4 === 1) return null;
  const values: number[] = [];
  for (const ch of body) {
    const v = ALPHABET.indexOf(ch);
    if (v < 0) return null;
    values.push(v);
  }
  const out: number[] = [];
  for (let i = 0; i < values.length; i += 4) {
    const n =
      ((values[i] ?? 0) << 18) |
      ((values[i + 1] ?? 0) << 12) |
      ((values[i + 2] ?? 0) << 6) |
      (values[i + 3] ?? 0);
    const count = Math.min(4, values.length - i) - 1;
    for (let k = 0; k < count; k++) out.push((n >> (16 - 8 * k)) & 255);
  }
  return Uint8Array.from(out);
}
