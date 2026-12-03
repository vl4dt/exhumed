/**
 * Test-only RFC 4180 reader. Records end at CRLF; a final record without a terminator is
 * accepted. A quoted field may contain commas, CR, LF, and doubled quotes. Fields are returned
 * as strings: an empty unquoted field and a quoted empty field both read as ''. Tests that must
 * tell them apart use `parseCsvCells`.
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
  let pending = false; // true once the current record has any content or separator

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

export function parseCsv(input: string): string[][] {
  return parseCsvCells(input).map((row) => row.map((cell) => cell.text));
}
