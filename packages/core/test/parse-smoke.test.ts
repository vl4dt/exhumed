import { describe, expect, it } from 'vitest';
import { parseDbf } from '../src/dbf-parse.js';

// Hand-assembled dBASE III table. Every structural byte is written out; only the padded ASCII
// field text goes through `ascii`. No test writer is involved.

function ascii(text: string): number[] {
  return Array.from(text, (ch) => ch.charCodeAt(0));
}

function descriptor(name: string, type: string, length: number, decimals: number): number[] {
  const out = new Array<number>(32).fill(0);
  ascii(name).forEach((b, i) => {
    out[i] = b;
  });
  out[11] = type.charCodeAt(0);
  out[16] = length;
  out[17] = decimals;
  return out;
}

// Fields: NAME C(10), AMOUNT N(8,2), BORN D(8), PAID L(1). Record length 1 + 27 = 28.
// Header length 32 + 4 * 32 + 1 = 161.
const header = [
  0x03, // dBASE III, no memo
  0x7e,
  0x0a,
  0x0f, // last update 2026-10-15 (year since 1900 = 126)
  0x03,
  0x00,
  0x00,
  0x00, // record count 3
  0xa1,
  0x00, // header length 161
  0x1c,
  0x00, // record length 28
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0, // bytes 12-28 reserved
  0x01, // byte 29: language driver, CP437
  0x00,
  0x00, // bytes 30-31 reserved
];

const bytes = new Uint8Array([
  ...header,
  ...descriptor('NAME', 'C', 10, 0),
  ...descriptor('AMOUNT', 'N', 8, 2),
  ...descriptor('BORN', 'D', 8, 0),
  ...descriptor('PAID', 'L', 1, 0),
  0x0d,
  // record 1: active
  0x20,
  ...ascii('Alice     '),
  ...ascii('   12.50'),
  ...ascii('19800229'),
  ...ascii('T'),
  // record 2: deleted, blank number and date, unknown logical
  0x2a,
  ...ascii('Bob       '),
  ...ascii('        '),
  ...ascii('        '),
  ...ascii('?'),
  // record 3: active, zero is not blank, negative number
  0x20,
  ...ascii('Cy        '),
  ...ascii('   -0.75'),
  ...ascii('20260101'),
  ...ascii('F'),
  0x1a,
]);

describe('parse-smoke: three-row dBASE III table from literal bytes', () => {
  it('yields the expected columns, rows and header, with no warnings', () => {
    const result = parseDbf(bytes);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.warnings).toEqual([]);

    const t = result.value;
    expect(t.version).toEqual({ byte: 0x03, family: 'DBASE_III' });
    expect(t.header.declared).toEqual({ recordCount: 3, headerLength: 161, recordLength: 28 });
    expect(t.header.computed).toEqual({ recordCount: 3, headerLength: 161, recordLength: 28 });
    expect(t.header.languageDriver).toBe(0x01);
    expect(t.header.codepage).toBe('CP437');

    expect(t.columns).toEqual([
      {
        index: 0,
        name: 'NAME',
        sourceType: 'C',
        type: 'string',
        length: 10,
        decimals: 0,
        nullable: false,
      },
      {
        index: 1,
        name: 'AMOUNT',
        sourceType: 'N',
        type: 'number',
        length: 8,
        decimals: 2,
        nullable: false,
      },
      {
        index: 2,
        name: 'BORN',
        sourceType: 'D',
        type: 'date',
        length: 8,
        decimals: 0,
        nullable: false,
      },
      {
        index: 3,
        name: 'PAID',
        sourceType: 'L',
        type: 'boolean',
        length: 1,
        decimals: 0,
        nullable: false,
      },
    ]);

    expect(t.rows).toEqual([
      { deleted: false, values: ['Alice', 12.5, '1980-02-29', true] },
      { deleted: true, values: ['Bob', null, null, null] },
      { deleted: false, values: ['Cy', -0.75, '2026-01-01', false] },
    ]);
  });
});
