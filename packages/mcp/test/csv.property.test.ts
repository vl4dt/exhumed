import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import type { DbfColumn, DbfTable, DbfValue } from '@exhumed/core';
import { tableToCsv } from '../src/csv.js';
import { decodeRawToken, parseCsvCells } from './csv-reader.js';
import type { CsvCell } from './csv-reader.js';

const arbHostileChar = fc.constantFrom(
  ',',
  '"',
  '\r',
  '\n',
  'a',
  'Z',
  '0',
  ' ',
  '-',
  '=',
  'é',
  '€',
);
const arbHostileString = fc.array(arbHostileChar, { maxLength: 12 }).map((chars) => chars.join(''));
const arbRawLike = fc.string({ maxLength: 12 }).map((tail) => `=RAW:${tail}`);

const arbByteArray: fc.Arbitrary<Uint8Array> = fc.oneof(
  fc.constant(new Uint8Array(0)),
  fc.uint8Array({ maxLength: 32 }),
  fc.constant(Uint8Array.from({ length: 256 }, (_, i) => i)),
);

const arbDbfValue: fc.Arbitrary<DbfValue> = fc.oneof(
  fc.constant(null),
  fc.constantFrom(0, -0, 1, -1),
  fc.integer(),
  fc.double({ noNaN: true, noDefaultInfinity: true }),
  fc.boolean(),
  arbHostileString,
  fc.string({ maxLength: 16 }),
  { weight: 2, arbitrary: arbRawLike },
  arbByteArray,
);

const arbColumnName = fc.oneof(
  fc.stringMatching(/^[A-Z_][A-Z0-9_]{0,9}$/),
  arbHostileString,
  arbRawLike,
);

function makeColumn(index: number, name: string): DbfColumn {
  return {
    index,
    name,
    sourceType: 'C',
    type: 'string',
    length: 10,
    decimals: 0,
    nullable: true,
  };
}

const arbTable: fc.Arbitrary<DbfTable> = fc.array(arbColumnName, { maxLength: 6 }).chain((names) =>
  fc
    .array(
      fc.record({
        deleted: fc.boolean(),
        values: fc.array(arbDbfValue, { minLength: names.length, maxLength: names.length }),
      }),
      { maxLength: 8 },
    )
    .map((rows): DbfTable => ({
      version: { byte: 0x03, family: 'DBASE_III' },
      header: {
        declared: { recordCount: rows.length, headerLength: 32, recordLength: 1 },
        computed: { recordCount: rows.length, headerLength: 32, recordLength: 1 },
        languageDriver: 0,
        codepage: 'CP437',
      },
      columns: names.map((name, i) => makeColumn(i, name)),
      rows,
    })),
);

/** The parsed cell must be equivalent to the original, keeping null, 0, and "" distinct. */
function cellMatches(original: DbfValue, cell: CsvCell): boolean {
  if (original === null) return cell.text === '' && !cell.quoted;
  if (typeof original === 'string') {
    if (original === '') return cell.text === '' && cell.quoted;
    // Strings starting with =RAW: must be quoted so they cannot be read as bytes tokens.
    if (original.startsWith('=RAW:') && !cell.quoted) return false;
    return cell.text === original;
  }
  if (typeof original === 'boolean') return !cell.quoted && cell.text === String(original);
  if (typeof original === 'number') {
    if (cell.quoted || cell.text === '') return false;
    // -0 is written as '0' by design; every other number must come back identical.
    return Object.is(Number(cell.text), original === 0 ? 0 : original);
  }
  const decoded = cell.quoted ? null : decodeRawToken(cell.text);
  return (
    decoded !== null &&
    decoded.length === original.length &&
    decoded.every((b, i) => b === original[i])
  );
}

describe('tableToCsv', () => {
  // Feature: mcp, Property 9: CSV export round-trips table values
  // **Validates: Requirements 4.1**
  it('round-trips every table through the test-only reader', () => {
    fc.assert(
      fc.property(arbTable, (table) => {
        const records = parseCsvCells(tableToCsv(table));
        expect(records.length).toBe(table.rows.length + 1);

        const header = records[0] ?? [];
        expect(header.map((c) => c.text)).toEqual([
          '_deleted',
          ...table.columns.map((c) => c.name),
        ]);
        table.columns.forEach((col, c) => {
          if (col.name.startsWith('=RAW:')) expect(header[c + 1]?.quoted).toBe(true);
        });

        table.rows.forEach((row, r) => {
          const cells = records[r + 1] ?? [];
          expect(cells.length).toBe(table.columns.length + 1);
          expect(cells[0]?.text).toBe(row.deleted ? '1' : '0');
          expect(cells[0]?.quoted).toBe(false);
          row.values.forEach((value, c) => {
            const cell = cells[c + 1];
            expect(cell !== undefined && cellMatches(value, cell)).toBe(true);
          });
        });
      }),
      { numRuns: 200 },
    );
  });

  // Feature: mcp, Property 9 (token rule): quoted =RAW: text is never read as bytes
  // **Validates: Requirements 4.1**
  it('distinguishes quoted =RAW: strings from unquoted bytes tokens', () => {
    const arbCell = fc.oneof(
      arbRawLike.map((s) => ({ value: s as DbfValue, isBytes: false })),
      arbByteArray.map((b) => ({ value: b as DbfValue, isBytes: true })),
    );
    fc.assert(
      fc.property(fc.array(arbCell, { minLength: 1, maxLength: 8 }), (cells) => {
        const table: DbfTable = {
          version: { byte: 0x03, family: 'DBASE_III' },
          header: {
            declared: { recordCount: 1, headerLength: 32, recordLength: 1 },
            computed: { recordCount: 1, headerLength: 32, recordLength: 1 },
            languageDriver: 0,
            codepage: 'CP437',
          },
          columns: cells.map((_, i) => makeColumn(i, `C${i}`)),
          rows: [{ deleted: false, values: cells.map((c) => c.value) }],
        };
        const row = parseCsvCells(tableToCsv(table))[1] ?? [];
        cells.forEach((c, i) => {
          const cell = row[i + 1];
          expect(cell?.quoted).toBe(!c.isBytes);
          if (c.isBytes) expect(decodeRawToken(cell?.text ?? '')).toEqual(c.value);
          else expect(cell?.text).toBe(c.value);
        });
      }),
      { numRuns: 200 },
    );
  });

  it('writes the documented layout with CRLF terminators', () => {
    const table: DbfTable = {
      version: { byte: 0x03, family: 'DBASE_III' },
      header: {
        declared: { recordCount: 2, headerLength: 32, recordLength: 1 },
        computed: { recordCount: 2, headerLength: 32, recordLength: 1 },
        languageDriver: 0,
        codepage: 'CP437',
      },
      columns: [makeColumn(0, 'A'), makeColumn(1, 'B')],
      rows: [
        { deleted: false, values: ['x', 1] },
        { deleted: true, values: [null, true] },
      ],
    };
    expect(tableToCsv(table)).toBe('_deleted,A,B\r\n0,x,1\r\n1,,true\r\n');
  });
});
