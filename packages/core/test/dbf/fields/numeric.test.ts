import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { decodeNumeric } from '../../../src/dbf/fields/numeric.js';
import { ascii, codesOf, place } from './helpers.js';

function run(text: string | Uint8Array, kind: 'N' | 'F' = 'N') {
  const p = place(typeof text === 'string' ? ascii(text) : text);
  return { d: decodeNumeric(p.field, p.offset, p.src, kind), p };
}

describe('numeric decoder', () => {
  it('numeric-star-overflow', () => {
    for (const kind of ['N', 'F'] as const) {
      const { d, p } = run('********', kind);
      expect(d.kind).toBe('invalid');
      expect(codesOf(d)).toEqual(['DBF_NUMERIC_INVALID']);
      if (d.kind === 'invalid') expect(d.diagnostics[0].offset).toBe(p.offset);
    }
  });

  it('numeric-negative-zero', () => {
    for (const text of ['-0', '  -0.00', '-0.0   ', '-000']) {
      const { d } = run(text);
      expect(d.kind).toBe('value');
      if (d.kind === 'value') {
        expect(Object.is(d.value.number, 0)).toBe(true);
        expect(d.diagnostics).toEqual([]);
      }
    }
  });

  it('numeric-blank-is-empty-not-zero', () => {
    expect(run('        ').d.kind).toBe('empty');
    expect(run(new Uint8Array(8)).d.kind).toBe('empty');
    expect(run('       0').d.kind).toBe('value');
  });

  it('numeric-precision-loss-keeps-value', () => {
    const { d } = run('1234567890123456');
    expect(d.kind).toBe('value');
    expect(codesOf(d)).toEqual(['DBF_NUMERIC_PRECISION_LOSS']);
    expect(codesOf(run('123456789012345').d)).toEqual([]);
  });

  it('numeric-exponent-only-for-f', () => {
    expect(run('1.5e3', 'F').d.kind).toBe('value');
    expect(codesOf(run('1.5e3', 'N').d)).toEqual(['DBF_NUMERIC_INVALID']);
    expect(codesOf(run('1e', 'F').d)).toEqual(['DBF_NUMERIC_INVALID']);
  });

  it('property: grammar-conforming decimals decode to Number(text) with no diagnostic', () => {
    const arbText = fc
      .tuple(
        fc.constantFrom('', '-', '+'),
        fc.integer({ min: 0, max: 999_999_999 }),
        fc.option(fc.integer({ min: 0, max: 999_999 }), { nil: undefined }),
        fc.nat({ max: 4 }),
        fc.nat({ max: 4 }),
      )
      .map(([sign, whole, frac, lp, tp]) => ({
        text: `${sign}${whole}${frac === undefined ? '' : '.' + frac}`,
        padded:
          ' '.repeat(lp) +
          `${sign}${whole}${frac === undefined ? '' : '.' + frac}` +
          ' '.repeat(tp),
      }));
    fc.assert(
      fc.property(arbText, ({ text, padded }) => {
        const { d } = run(padded);
        expect(d.kind).toBe('value');
        if (d.kind === 'value') {
          expect(d.value.number).toBe(Number(text) === 0 ? 0 : Number(text));
          expect(d.value.text).toBe(text);
          expect(d.diagnostics).toEqual([]);
        }
      }),
    );
  });

  it('property: arbitrary bytes never fail and invalid results carry the field offset', () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 40 }), (bytes) => {
        const { d, p } = run(bytes);
        if (d.kind === 'invalid') {
          expect(d.diagnostics.length).toBeGreaterThan(0);
          for (const x of d.diagnostics) {
            expect(x.offset).toBeGreaterThanOrEqual(0);
            expect(x.offset).toBeLessThanOrEqual(p.src.length);
          }
        }
      }),
    );
  });
});
