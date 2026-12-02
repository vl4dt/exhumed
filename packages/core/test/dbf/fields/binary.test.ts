import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { decodeCurrency, decodeDouble, decodeInteger } from '../../../src/dbf/fields/binary.js';
import { codesOf, le32, le64, place } from './helpers.js';

function currency(bytes: number[]) {
  const p = place(Uint8Array.from(bytes));
  return decodeCurrency(p.field, p.offset, p.src);
}

describe('binary decoders', () => {
  it('currency-int64-extremes', () => {
    const max = currency(le64(9223372036854775807n));
    const min = currency(le64(-9223372036854775808n));
    expect(max.kind === 'value' && max.value).toBe('922337203685477.5807');
    expect(min.kind === 'value' && min.value).toBe('-922337203685477.5808');
    expect(currency(le64(-1n))).toMatchObject({ kind: 'value', value: '-0.0001' });
    expect(currency(le64(10000n))).toMatchObject({ kind: 'value', value: '1.0000' });
  });

  it('currency-all-zero-bytes-is-zero', () => {
    expect(currency([0, 0, 0, 0, 0, 0, 0, 0])).toMatchObject({ kind: 'value', value: '0.0000' });
  });

  it('integer-all-zero-bytes-is-zero-and-extremes', () => {
    const run = (b: number[]) => {
      const p = place(Uint8Array.from(b));
      return decodeInteger(p.field, p.offset, p.src);
    };
    expect(run([0, 0, 0, 0])).toMatchObject({ kind: 'value', value: 0 });
    expect(run(le32(-2147483648))).toMatchObject({ kind: 'value', value: -2147483648 });
    expect(run(le32(2147483647))).toMatchObject({ kind: 'value', value: 2147483647 });
  });

  it('double-nonfinite', () => {
    const enc = (v: number) => {
      const b = new Uint8Array(8);
      new DataView(b.buffer).setFloat64(0, v, true);
      return b;
    };
    for (const v of [Number.NaN, Infinity, -Infinity]) {
      const p = place(enc(v));
      const d = decodeDouble(p.field, p.offset, p.src);
      expect(codesOf(d)).toEqual(['DBF_DOUBLE_NONFINITE']);
    }
    const z = place(new Uint8Array(8));
    expect(decodeDouble(z.field, z.offset, z.src)).toMatchObject({ kind: 'value', value: 0 });
  });

  it('double-negative-zero-sign-bit-only-is-zero', () => {
    // 00 00 00 00 00 00 00 80 is float64 -0. O and VFP B normalize it to +0, as N/F do (R4.7).
    const p = place(Uint8Array.from([0, 0, 0, 0, 0, 0, 0, 0x80]));
    const d = decodeDouble(p.field, p.offset, p.src);
    expect(d.kind).toBe('value');
    expect(d.kind === 'value' && Object.is(d.value, 0)).toBe(true);
    expect(codesOf(d)).toEqual([]);
  });

  it('binary-short-field-is-invalid', () => {
    const p = place(Uint8Array.from([1, 2, 3]));
    expect(codesOf(decodeInteger(p.field, p.offset, p.src))).toEqual(['DBF_FIELD_LENGTH_INVALID']);
    expect(codesOf(decodeDouble(p.field, p.offset, p.src))).toEqual(['DBF_FIELD_LENGTH_INVALID']);
    expect(codesOf(decodeCurrency(p.field, p.offset, p.src))).toEqual(['DBF_FIELD_LENGTH_INVALID']);
  });

  it('property: currency round-trips any int64 through exact decimal text', () => {
    fc.assert(
      fc.property(fc.bigInt({ min: -9223372036854775808n, max: 9223372036854775807n }), (n) => {
        const d = currency(le64(n));
        expect(d.kind).toBe('value');
        if (d.kind === 'value') {
          const [whole = '', frac = ''] = d.value.replace('-', '').split('.');
          expect(frac).toHaveLength(4);
          const back = BigInt(whole) * 10000n + BigInt(frac);
          expect(d.value.startsWith('-') ? -back : back).toBe(n);
        }
      }),
    );
  });

  it('property: integer round-trips any int32', () => {
    fc.assert(
      fc.property(fc.integer({ min: -2147483648, max: 2147483647 }), (n) => {
        const p = place(Uint8Array.from(le32(n)));
        const d = decodeInteger(p.field, p.offset, p.src);
        expect(d.kind === 'value' && d.value).toBe(n);
      }),
    );
  });
});
