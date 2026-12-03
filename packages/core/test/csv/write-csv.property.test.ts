import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import type { DbfTable, DbfValue } from '../../src/dbf/types.js';
import { tableToCsv } from '../../src/csv/write-csv.js';
import { decodeRawToken } from '../../src/csv/raw-token.js';
import { arbDbfTable, arbDbfValue } from './arbitraries.js';
import { parseCsvCells } from './csv-reader.js';
import type { CsvCell } from './csv-reader.js';

/**
 * The test's own equality check: the parsed cell must be equivalent to the original value,
 * with `null`, `0`, and `""` kept distinct. CSV carries no type tag, so each original type
 * fixes how its cell is read back.
 */
function cellMatches(original: DbfValue, cell: CsvCell): boolean {
  if (original === null) return cell.text === '' && !cell.quoted;
  if (typeof original === 'string') {
    if (original === '') return cell.text === '' && cell.quoted;
    return cell.text === original;
  }
  if (typeof original === 'boolean') return !cell.quoted && cell.text === String(original);
  if (typeof original === 'number') {
    if (cell.quoted || cell.text === '') return false;
    const parsed = Number(cell.text);
    // -0 is written as '0' by design; every other number must come back identical.
    return Object.is(parsed, original === 0 ? 0 : original);
  }
  const decoded = decodeRawToken(cell.text);
  return (
    !cell.quoted &&
    decoded !== null &&
    decoded.length === original.length &&
    decoded.every((b, i) => b === original[i])
  );
}

describe('tableToCsv separators', () => {
  // Requirements 3.9: fields are separated by `,` and records by `\r\n`, with a trailing `\r\n`.
  it('uses exactly "," between fields and CRLF after every record', () => {
    const column = (index: number, name: string): DbfTable['columns'][number] => ({
      index,
      name,
      sourceType: 'C',
      type: 'string',
      length: 10,
      decimals: 0,
      nullable: false,
    });
    const table: DbfTable = {
      version: { byte: 0x03, family: 'DBASE_III' },
      header: {
        declared: { recordCount: 2, headerLength: 32, recordLength: 1 },
        computed: { recordCount: 2, headerLength: 32, recordLength: 1 },
        languageDriver: 0,
        codepage: 'CP437',
      },
      columns: [column(0, 'A'), column(1, 'B')],
      rows: [
        { deleted: false, values: ['x', 1] },
        { deleted: true, values: [null, true] },
      ],
    };
    expect(tableToCsv(table)).toBe('_deleted,A,B\r\n0,x,1\r\n1,,true\r\n');
  });
});

describe('tableToCsv', () => {
  // Feature: cli, Property 6: CSV round-trip distinguishes null, 0, and "", and preserves every value
  // **Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.10**
  it('round-trips every table through the test-only reader', () => {
    fc.assert(
      fc.property(arbDbfTable, (table) => {
        const records = parseCsvCells(tableToCsv(table));

        expect(records.length).toBe(table.rows.length + 1);

        const header = records[0] ?? [];
        expect(header.map((c) => c.text)).toEqual([
          '_deleted',
          ...table.columns.map((c) => c.name),
        ]);

        table.rows.forEach((row, r) => {
          const cells = records[r + 1] ?? [];
          expect(cells.length).toBe(table.columns.length + 1);
          expect(cells[0]?.text).toBe(row.deleted ? '1' : '0');
          row.values.forEach((value, c) => {
            const cell = cells[c + 1];
            expect(cell !== undefined && cellMatches(value, cell)).toBe(true);
          });
        });
      }),
      { numRuns: 200 },
    );
  });

  // Feature: cli, Property 6 (token rule): a string starting with =RAW: never reads back as bytes
  // **Validates: Requirements 3.7, 3.10**
  it('writes text starting with =RAW: quoted, so it never reads back as a bytes token', () => {
    const arbValue = fc.oneof(
      { weight: 3, arbitrary: fc.string({ maxLength: 12 }).map((tail) => `=RAW:${tail}`) },
      { weight: 1, arbitrary: arbDbfValue },
    );
    const arbTable = arbDbfTable.chain((base) =>
      fc
        .array(
          fc.array(arbValue, {
            minLength: base.columns.length,
            maxLength: base.columns.length,
          }),
          { maxLength: 4 },
        )
        .map((rowValues): DbfTable => ({
          ...base,
          columns: base.columns.map((col) =>
            col.index === 0 ? { ...col, name: `=RAW:${col.name}` } : col,
          ),
          rows: rowValues.map((values) => ({ deleted: false, values })),
        })),
    );
    fc.assert(
      fc.property(arbTable, (table) => {
        const records = parseCsvCells(tableToCsv(table));
        const header = records[0] ?? [];
        table.columns.forEach((col, c) => {
          expect(header[c + 1]?.text).toBe(col.name);
          if (col.name.startsWith('=RAW:')) expect(header[c + 1]?.quoted).toBe(true);
        });
        table.rows.forEach((row, r) => {
          const cells = records[r + 1] ?? [];
          row.values.forEach((value, c) => {
            const cell = cells[c + 1];
            expect(cell).toBeDefined();
            if (cell === undefined) return;
            if (typeof value === 'string' && value.startsWith('=RAW:')) {
              expect(cell.quoted).toBe(true);
              expect(cell.text).toBe(value);
            } else if (value instanceof Uint8Array) {
              expect(cell.quoted).toBe(false);
              expect(decodeRawToken(cell.text)).toEqual(value);
            } else if (cell.text.startsWith('=RAW:')) {
              expect(cell.quoted).toBe(true);
            }
          });
        });
      }),
      { numRuns: 200 },
    );
  });
});
