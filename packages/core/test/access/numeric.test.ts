import { describe, expect, it } from 'vitest';
import {
  decodeByte,
  decodeDouble,
  decodeFloat,
  decodeInt,
  decodeLongInt,
  decodeMoney,
  decodeNumeric,
  numericDecoderFor,
} from '../../src/access/columns/numeric.js';
import { pageAt } from '../../src/access/page.js';
import type { ColumnDecodeInput } from '../../src/access/rows.js';
import { makeSource } from '../../src/bytes/source.js';

// Unit tests for the numeric column decoders (R7, R12.1, R12.2, R12.3). The inputs are built by
// hand: a two-page file whose second page is 2048 bytes, so page-local and file offsets differ.

const PAGE_SIZE = 2048;
const PAGE_NUMBER = 1;
/** Where the column's data starts inside the page, so a start of 0 cannot hide an offset bug. */
const DATA_START = 10;

/**
 * Builds a decode input whose column data is `data`, placed at DATA_START in page 1.
 * `declaredLength` overrides the length of the range handed to the decoder.
 */
function inputFor(data: readonly number[], declaredLength?: number): ColumnDecodeInput {
  const file = new Uint8Array(PAGE_SIZE * 2);
  file.set(data, PAGE_SIZE * PAGE_NUMBER + DATA_START);
  const src = makeSource(file);
  const page = pageAt(src, PAGE_SIZE, PAGE_NUMBER);
  if (page === null) {
    return expect.fail('the test page must exist');
  }
  const end = DATA_START + (declaredLength ?? data.length);
  return {
    src,
    page,
    header: { engine: 'JET4', pageSize: PAGE_SIZE },
    row: { start: 0, end: page.bytes.length },
    data: { start: DATA_START, end },
    inRow: true,
    maskBit: true,
  };
}

/** The same page with no data range, as decodeRow passes for BOOL. */
function inputWithoutData(): ColumnDecodeInput {
  return { ...inputFor([]), data: null };
}

/** Little-endian bytes of `value` in `width` bytes. */
function le(value: bigint, width: number): number[] {
  const out: number[] = [];
  let v = BigInt.asUintN(width * 8, value);
  for (let i = 0; i < width; i++) {
    out.push(Number(v & 0xffn));
    v >>= 8n;
  }
  return out;
}

/** Stored NUMERIC: sign byte, then four little-endian u32 groups, most significant first. */
function numericBytes(magnitude: bigint, negative: boolean): number[] {
  const out = [negative ? 0x80 : 0x00];
  for (let g = 3; g >= 0; g--) {
    out.push(...le((magnitude >> BigInt(g * 32)) & 0xffffffffn, 4));
  }
  return out;
}

/** The 16 magnitude bytes of `numericBytes`, upper-case hex, as the diagnostic reports them. */
function magnitudeHex(bytes: readonly number[]): string {
  return bytes
    .slice(1)
    .map((b) => (b < 16 ? '0' : '') + b.toString(16).toUpperCase())
    .join('');
}

const NUMERIC_CODE = 'MDB_NUMERIC_INVALID';
const BOUNDS_CODE = 'MDB_ROW_BOUNDS_INVALID';

function codes(result: { diagnostics: { code: string }[] }): string[] {
  return result.diagnostics.map((d) => d.code as string);
}

describe('decodeNumeric', () => {
  it('reads the four groups most significant first, each little-endian (Jackcess readNumericValue)', () => {
    // Hand-checked against Jackcess ColumnImpl.readNumericValue / fixNumericByteOrder.
    // Stored bytes: 00 | 00000000 00000000 01000000 05000000.
    // Jackcess reads the sign byte (0 = not negated), takes the 16 bytes, and swaps the bytes
    // inside every 4-byte segment: 00000000 00000000 00000001 00000005. BigInteger reads that as
    // big-endian: 1 * 2^32 + 5 = 4294967301. With scale 2, BigDecimal(4294967301, 2) prints
    // 42949673.01. Reading the groups by hand: group 2 = 0x00000001 = 1 (weight 2^32) and
    // group 3 = 0x00000005 = 5 (weight 1), so the result is the same.
    const stored = [
      0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x05, 0x00,
      0x00, 0x00,
    ];
    const r = decodeNumeric(inputFor(stored), 2);
    expect(r.value).toBe('42949673.01');
    expect(r.diagnostics).toEqual([]);
  });

  it('reads a positive value', () => {
    const r = decodeNumeric(inputFor(numericBytes(12345n, false)), 2);
    expect(r.value).toBe('123.45');
    expect(r.diagnostics).toEqual([]);
  });

  it('negates when the sign byte is non-zero', () => {
    const r = decodeNumeric(inputFor(numericBytes(12345n, true)), 2);
    expect(r.value).toBe('-123.45');
    expect(r.diagnostics).toEqual([]);
  });

  it('treats any non-zero sign byte, not only 0x80, as negative', () => {
    const bytes = numericBytes(7n, false);
    bytes[0] = 0x01;
    expect(decodeNumeric(inputFor(bytes), 0).value).toBe('-7');
  });

  it('joins a value that spans the lower groups (carries across a 32-bit group)', () => {
    const r = decodeNumeric(inputFor(numericBytes(4294967296n, true)), 0);
    expect(r.value).toBe('-4294967296');
  });

  it('prints negative zero without a minus sign', () => {
    const r = decodeNumeric(inputFor(numericBytes(0n, true)), 2);
    expect(r.value).toBe('0.00');
    expect(r.diagnostics).toEqual([]);
  });

  it('prints a value smaller than one with a leading zero', () => {
    expect(decodeNumeric(inputFor(numericBytes(5n, false)), 3).value).toBe('0.005');
    expect(decodeNumeric(inputFor(numericBytes(5n, true)), 3).value).toBe('-0.005');
  });

  it('accepts scale 0 and prints no fraction digits', () => {
    const r = decodeNumeric(inputFor(numericBytes(123n, false)), 0);
    expect(r.value).toBe('123');
    expect(r.diagnostics).toEqual([]);
  });

  it('accepts scale 28 and prints 28 fraction digits', () => {
    const one = decodeNumeric(inputFor(numericBytes(1n, false)), 28);
    expect(one.value).toBe('0.0000000000000000000000000001');
    const widest = decodeNumeric(inputFor(numericBytes(10n ** 28n - 1n, true)), 28);
    expect(widest.value).toBe('-0.9999999999999999999999999999');
    expect(widest.diagnostics).toEqual([]);
  });

  it('accepts a 28-digit magnitude at scale 0', () => {
    const r = decodeNumeric(inputFor(numericBytes(10n ** 28n - 1n, false)), 0);
    expect(r.value).toBe('9999999999999999999999999999');
    expect(r.diagnostics).toEqual([]);
  });

  it('rejects a 29-digit magnitude with the magnitude bytes and their offset', () => {
    const stored = numericBytes(10n ** 28n, false);
    const r = decodeNumeric(inputFor(stored), 0);
    expect(r.value).toBeNull();
    expect(codes(r)).toEqual([NUMERIC_CODE]);
    const [d] = r.diagnostics;
    expect(d?.found).toBe(magnitudeHex(stored));
    // File offset: page 1 starts at 2048, the data at 10, the magnitude one byte after the sign.
    expect(d?.offset).toBe(PAGE_SIZE + DATA_START + 1);
  });

  it('rejects a magnitude with the top bit set in the first group (Jackcess adds a zero byte)', () => {
    // Jackcess prepends a zero byte so BigInteger reads the 16 bytes as unsigned. The value is
    // 2^127, which has 39 digits and is over the 28-digit bound.
    const stored = numericBytes(2n ** 127n, false);
    const r = decodeNumeric(inputFor(stored), 0);
    expect(r.value).toBeNull();
    expect(codes(r)).toEqual([NUMERIC_CODE]);
    expect(r.diagnostics[0]?.found).toBe(magnitudeHex(stored));
  });

  it('rejects a scale of 29', () => {
    const stored = numericBytes(1n, false);
    const r = decodeNumeric(inputFor(stored), 29);
    expect(r.value).toBeNull();
    expect(codes(r)).toEqual([NUMERIC_CODE]);
    expect(r.diagnostics[0]?.found).toBe(magnitudeHex(stored));
    expect(r.diagnostics[0]?.offset).toBe(PAGE_SIZE + DATA_START + 1);
  });

  it.each([-1, 1.5, Number.NaN, Infinity])('rejects the scale %s', (scale) => {
    const r = decodeNumeric(inputFor(numericBytes(1n, false)), scale);
    expect(r.value).toBeNull();
    expect(codes(r)).toEqual([NUMERIC_CODE]);
  });

  it('reads from the start of the column data, not the start of the page', () => {
    const r = decodeNumeric(inputFor(numericBytes(99n, false)), 1);
    expect(r.value).toBe('9.9');
  });

  it('ignores bytes after the 17 stored bytes', () => {
    const r = decodeNumeric(inputFor([...numericBytes(99n, false), 0xff, 0xff]), 0);
    expect(r.value).toBe('99');
    expect(r.diagnostics).toEqual([]);
  });

  it('reports 16 bytes in the column as a bounds error, not a numeric error', () => {
    const r = decodeNumeric(inputFor(numericBytes(1n, false).slice(0, 16)), 0);
    expect(r.value).toBeNull();
    expect(codes(r)).toEqual([BOUNDS_CODE]);
  });

  it('reports absent column data as a bounds error', () => {
    const r = decodeNumeric(inputWithoutData(), 0);
    expect(r.value).toBeNull();
    expect(codes(r)).toEqual([BOUNDS_CODE]);
  });

  it('reports a range that reaches past the page bytes as a bounds error', () => {
    const r = decodeNumeric(inputFor(numericBytes(1n, false), PAGE_SIZE), 0);
    expect(r.value).toBeNull();
    expect(codes(r)).toEqual([BOUNDS_CODE]);
  });
});

describe('decodeByte, decodeInt and decodeLongInt', () => {
  it('reads BYTE as unsigned', () => {
    expect(decodeByte(inputFor([0xff])).value).toBe(255);
    expect(decodeByte(inputFor([0x00])).value).toBe(0);
  });

  it('reads INT as signed little-endian, with the low byte first', () => {
    expect(decodeInt(inputFor([0x01, 0x02])).value).toBe(0x0201);
    expect(decodeInt(inputFor([0xfe, 0xff])).value).toBe(-2);
    expect(decodeInt(inputFor([0x00, 0x80])).value).toBe(-32768);
  });

  it('reads LONGINT as signed little-endian at the int32 extremes', () => {
    expect(decodeLongInt(inputFor([0x78, 0x56, 0x34, 0x12])).value).toBe(0x12345678);
    expect(decodeLongInt(inputFor([0xff, 0xff, 0xff, 0x7f])).value).toBe(2147483647);
    expect(decodeLongInt(inputFor([0x00, 0x00, 0x00, 0x80])).value).toBe(-2147483648);
  });
});

describe('decodeFloat and decodeDouble', () => {
  it('reads FLOAT little-endian', () => {
    expect(decodeFloat(inputFor([0x00, 0x00, 0xc0, 0x3f])).value).toBe(1.5);
  });

  it('reads DOUBLE little-endian', () => {
    expect(decodeDouble(inputFor([0, 0, 0, 0, 0, 0, 0x02, 0xc0])).value).toBe(-2.25);
  });

  it('returns NaN as read without a diagnostic', () => {
    const r = decodeDouble(inputFor([0, 0, 0, 0, 0, 0, 0xf8, 0x7f]));
    expect(Number.isNaN(r.value)).toBe(true);
    expect(r.diagnostics).toEqual([]);
  });

  it('returns infinity as read without a diagnostic', () => {
    const r = decodeFloat(inputFor([0x00, 0x00, 0x80, 0xff]));
    expect(r.value).toBe(-Infinity);
    expect(r.diagnostics).toEqual([]);
  });
});

describe('decodeMoney', () => {
  const money = (value: bigint) => decodeMoney(inputFor(le(value, 8)));

  it('prints four fraction digits', () => {
    expect(money(12345n).value).toBe('1.2345');
    expect(money(10000n).value).toBe('1.0000');
    expect(money(0n).value).toBe('0.0000');
  });

  it('prints a negative fraction below one with a leading zero and a sign', () => {
    expect(money(-1n).value).toBe('-0.0001');
    expect(money(-5000n).value).toBe('-0.5000');
  });

  it('prints a negative value with a whole part', () => {
    expect(money(-123456n).value).toBe('-12.3456');
  });

  it('prints the int64 maximum', () => {
    expect(money(9223372036854775807n).value).toBe('922337203685477.5807');
  });

  it('prints the int64 minimum', () => {
    expect(money(-9223372036854775808n).value).toBe('-922337203685477.5808');
  });

  it('reads the 8 bytes little-endian', () => {
    const r = decodeMoney(inputFor([0x10, 0x27, 0, 0, 0, 0, 0, 0]));
    expect(r.value).toBe('1.0000');
  });
});

describe('short column data', () => {
  const cases: [string, (i: ColumnDecodeInput) => { value: unknown; diagnostics: unknown[] }][] = [
    ['BYTE', decodeByte],
    ['INT', decodeInt],
    ['LONGINT', decodeLongInt],
    ['FLOAT', decodeFloat],
    ['DOUBLE', decodeDouble],
    ['MONEY', decodeMoney],
  ];

  it.each(cases)('%s with a zero-length range gives null and MDB_ROW_BOUNDS_INVALID', (_n, fn) => {
    const r = fn(inputFor([], 0));
    expect(r.value).toBeNull();
    expect(r.diagnostics.map((d) => (d as { code: string }).code as string)).toEqual([BOUNDS_CODE]);
  });

  it.each(cases)('%s with no data range gives null and MDB_ROW_BOUNDS_INVALID', (_n, fn) => {
    const r = fn(inputWithoutData());
    expect(r.value).toBeNull();
    expect(r.diagnostics.map((d) => (d as { code: string }).code as string)).toEqual([BOUNDS_CODE]);
  });

  it('LONGINT with 3 bytes reports the offset of the column in the file', () => {
    const r = decodeLongInt(inputFor([1, 2, 3]));
    expect(r.value).toBeNull();
    expect(codes(r)).toEqual([BOUNDS_CODE]);
    expect(r.diagnostics[0]?.offset).toBe(PAGE_SIZE + DATA_START);
  });

  it('DOUBLE with 7 bytes gives null', () => {
    const r = decodeDouble(inputFor([0, 0, 0, 0, 0, 0, 0xf0]));
    expect(r.value).toBeNull();
    expect(codes(r)).toEqual([BOUNDS_CODE]);
  });

  it('MONEY with 7 bytes gives null and no value', () => {
    const r = decodeMoney(inputFor([1, 0, 0, 0, 0, 0, 0]));
    expect(r.value).toBeNull();
    expect(codes(r)).toEqual([BOUNDS_CODE]);
  });

  it('INT whose range reaches past the page bytes gives null', () => {
    const r = decodeInt(inputFor([1, 0], PAGE_SIZE));
    expect(r.value).toBeNull();
    expect(codes(r)).toEqual([BOUNDS_CODE]);
  });
});

describe('numericDecoderFor', () => {
  it.each([
    [0x02, decodeByte],
    [0x03, decodeInt],
    [0x04, decodeLongInt],
    [0x05, decodeMoney],
    [0x06, decodeFloat],
    [0x07, decodeDouble],
  ] as const)('maps type byte %i to its decoder', (type, fn) => {
    expect(numericDecoderFor(type, 0)).toBe(fn);
  });

  it.each([0x00, 0x01, 0x08, 0x09, 0x0a, 0x0f, 0x11, 0xff])(
    'returns null for the non-numeric type byte %i',
    (type) => {
      expect(numericDecoderFor(type, 0)).toBeNull();
    },
  );

  it('binds the declared scale for NUMERIC (0x10)', () => {
    const stored = numericBytes(12345n, true);
    expect(numericDecoderFor(0x10, 2)?.(inputFor(stored))?.value).toBe('-123.45');
    expect(numericDecoderFor(0x10, 4)?.(inputFor(stored))?.value).toBe('-1.2345');
  });

  it('reports a bound scale outside 0-28 as MDB_NUMERIC_INVALID', () => {
    const r = numericDecoderFor(0x10, 29)?.(inputFor(numericBytes(1n, false)));
    expect(r?.value).toBeNull();
    expect(r === undefined ? [] : codes(r)).toEqual([NUMERIC_CODE]);
  });
});
