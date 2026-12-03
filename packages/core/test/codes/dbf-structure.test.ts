import { describe, expect, it } from 'vitest';
import { ascii, descriptor, table } from '../quirks/helpers.js';
import { covers, parse, single } from './covers.js';

// One triggering test per registered code. Header, descriptor, layout and codepage codes.
describe('triggers: header and descriptors', () => {
  it('DBF_VERSION_UNKNOWN: version byte 0x99', () => {
    covers('DBF_VERSION_UNKNOWN', parse(single('C', ascii('a'), { version: 0x99 })));
  });
  it('DBF_HEADER_TRUNCATED: ten bytes of input', () => {
    covers('DBF_HEADER_TRUNCATED', parse(new Uint8Array(10)));
  });
  it('DBF_FIELD_DESCRIPTORS_UNTERMINATED: descriptor block ends before 0x0D', () => {
    const bytes = single('C', ascii('a')).subarray(0, 32 + 10);
    covers('DBF_FIELD_DESCRIPTORS_UNTERMINATED', parse(bytes));
  });
  it('DBF_FIELD_LENGTH_EXTENDED: Clipper C field of 300 bytes', () => {
    const bytes = table({
      version: 0x03,
      count: 0,
      recordLength: 301,
      descriptors: [descriptor('NOTE', 'C', 44, 1)],
      body: [0x1a],
    });
    covers('DBF_FIELD_LENGTH_EXTENDED', parse(bytes));
  });
  it('DBF_FIELD_NAME_DUPLICATE: names differing only in ASCII case', () => {
    const bytes = table({
      version: 0x03,
      count: 0,
      recordLength: 3,
      descriptors: [descriptor('AB', 'C', 1, 0), descriptor('ab', 'C', 1, 0)],
      body: [0x1a],
    });
    covers('DBF_FIELD_NAME_DUPLICATE', parse(bytes));
  });
  it('DBF_FIELD_NAME_EMPTY: descriptor with an empty name', () => {
    covers('DBF_FIELD_NAME_EMPTY', parse(single('C', ascii('a'), { name: '' })));
  });
  it('DBF_FIELD_LENGTH_INVALID: D field of 3 bytes', () => {
    covers('DBF_FIELD_LENGTH_INVALID', parse(single('D', ascii('abc'))));
  });
  it('DBF_FIELD_TYPE_UNKNOWN: type character Z', () => {
    covers('DBF_FIELD_TYPE_UNKNOWN', parse(single('Z', ascii('a'))));
  });
  it('DBF_NULLFLAGS_UNRELIABLE: _NullFlags next to a Q column', () => {
    const bytes = table({
      version: 0x30,
      count: 0,
      recordLength: 6,
      descriptors: [descriptor('Q', 'Q', 4, 0, 0x02), descriptor('_NullFlags', '0', 1, 0, 0x05)],
      backlink: new Array<number>(263).fill(0),
      body: [0x1a],
    });
    covers('DBF_NULLFLAGS_UNRELIABLE', parse(bytes));
  });
  it('DBF_NULLFLAGS_BIT_OUT_OF_RANGE: nine nullable columns and a one-byte _NullFlags', () => {
    const nullable = Array.from({ length: 9 }, (_, i) => descriptor(`L${i}`, 'L', 1, 0, 0x02));
    const bytes = table({
      version: 0x30,
      count: 1,
      recordLength: 11,
      descriptors: [...nullable, descriptor('_NullFlags', '0', 1, 0, 0x05)],
      backlink: new Array<number>(263).fill(0),
      body: [0x20, ...ascii('TTTTTTTTT'), 0x00, 0x1a],
    });
    const d = covers('DBF_NULLFLAGS_BIT_OUT_OF_RANGE', parse(bytes));
    expect(d.offset).toBe(32 + 8 * 32);
    expect(d.expected).toBe('8');
    expect(d.found).toBe('8');
  });
  it('DBF_NO_FIELDS: no descriptors', () => {
    const bytes = table({
      version: 0x03,
      count: 0,
      recordLength: 1,
      descriptors: [],
      body: [0x1a],
    });
    covers('DBF_NO_FIELDS', parse(bytes));
  });
});

describe('triggers: layout', () => {
  it('DBF_RECORD_COUNT_MISMATCH: declared 5 records, one present', () => {
    covers('DBF_RECORD_COUNT_MISMATCH', parse(single('C', ascii('a'), { count: 5 })));
  });
  it('DBF_HEADER_LENGTH_MISMATCH: declared header length 99', () => {
    covers('DBF_HEADER_LENGTH_MISMATCH', parse(single('C', ascii('a'), { headerLength: 99 })));
  });
  it('DBF_RECORD_LENGTH_MISMATCH: declared record length 9, computed 2', () => {
    covers('DBF_RECORD_LENGTH_MISMATCH', parse(single('C', ascii('a'), { recordLength: 9 })));
  });
  it('DBF_HEADER_TRUNCATED_BODY: declared VFP header length runs past the input', () => {
    const bytes = table({
      version: 0x30,
      count: 0,
      recordLength: 2,
      headerLength: 32 + 32 + 1 + 263,
      descriptors: [descriptor('A', 'C', 1, 0)],
      body: [],
    });
    covers('DBF_HEADER_TRUNCATED_BODY', parse(bytes));
  });
  it('DBF_TRAILING_BYTES: junk after the 0x1A marker', () => {
    const bytes = single('C', ascii('abc'), {}, 0, [0x20, ...ascii('abc'), 0x1a, 0x58, 0x58]);
    covers('DBF_TRAILING_BYTES', parse(bytes));
  });
  it('DBF_RECORD_TRUNCATED: partial final record', () => {
    const bytes = single('C', ascii('ab'), {}, 0, [0x20, ...ascii('ab'), 0x20, ...ascii('a')]);
    covers('DBF_RECORD_TRUNCATED', parse(bytes));
  });
  it('DBF_EOF_MARKER_MISSING: input ends at the last whole record', () => {
    const bytes = single('C', ascii('abc'), {}, 0, [0x20, ...ascii('abc')]);
    const diag = covers('DBF_EOF_MARKER_MISSING', parse(bytes));
    // Record_End equals the input length: the input stops right after the last record.
    expect(diag.offset).toBe(bytes.length);
    expect(diag.expected).not.toBe('');
    expect(diag.found).not.toBe('');
  });
  it('DBF_DELETION_FLAG_INVALID: flag byte 0x41', () => {
    const bytes = single('C', ascii('a'), {}, 0, [0x41, ...ascii('a'), 0x1a]);
    covers('DBF_DELETION_FLAG_INVALID', parse(bytes));
  });
});

describe('triggers: codepage', () => {
  it('DBF_LANGUAGE_DRIVER_ABSENT: driver byte 0x00', () => {
    covers('DBF_LANGUAGE_DRIVER_ABSENT', parse(single('C', ascii('a'), { driver: 0x00 })));
  });
  it('DBF_LANGUAGE_DRIVER_UNSUPPORTED: driver byte 0x7F', () => {
    covers('DBF_LANGUAGE_DRIVER_UNSUPPORTED', parse(single('C', ascii('a'), { driver: 0x7f })));
  });
  it('DBF_CODEPAGE_UNMAPPABLE_BYTE: byte 0x81 under CP1252', () => {
    covers('DBF_CODEPAGE_UNMAPPABLE_BYTE', parse(single('C', [0x61, 0x81, 0x62])));
  });
});
