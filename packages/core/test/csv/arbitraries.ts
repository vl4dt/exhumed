// Test-only generators for the CSV writer tests. Never shipped.
import * as fc from 'fast-check';
import type { DbfColumn, DbfTable, DbfValue } from '../../src/dbf/types.js';

/** Characters that force RFC 4180 quoting, mixed with ordinary ones. */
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

/** Strings built mostly from CSV-significant characters; includes the empty string. */
export const arbHostileString: fc.Arbitrary<string> = fc
  .array(arbHostileChar, { maxLength: 12 })
  .map((chars) => chars.join(''));

/** Byte arrays: the empty array, arbitrary arrays, and one array covering every byte 0-255. */
export const arbByteArray: fc.Arbitrary<Uint8Array> = fc.oneof(
  fc.constant(new Uint8Array(0)),
  fc.uint8Array({ maxLength: 32 }),
  fc.shuffledSubarray(Array.from({ length: 256 }, (_, i) => i)).map((a) => Uint8Array.from(a)),
  fc.constant(Uint8Array.from({ length: 256 }, (_, i) => i)),
);

/** One generator over the five `DbfValue` variants. */
export const arbDbfValue: fc.Arbitrary<DbfValue> = fc.oneof(
  fc.constant(null),
  fc.oneof(
    fc.constantFrom(0, -0, 1, -1),
    fc.integer(),
    fc.double({ noNaN: true, noDefaultInfinity: true }),
  ),
  fc.boolean(),
  fc.oneof(arbHostileString, fc.string({ maxLength: 16 })),
  arbByteArray,
);

const arbColumnName: fc.Arbitrary<string> = fc.oneof(
  fc.stringMatching(/^[A-Z_][A-Z0-9_]{0,9}$/),
  arbHostileString,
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

/** Arbitrary table: any column count (including zero), any row count, `deleted` flags. */
export const arbDbfTable: fc.Arbitrary<DbfTable> = fc
  .array(arbColumnName, { maxLength: 6 })
  .chain((names) =>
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
