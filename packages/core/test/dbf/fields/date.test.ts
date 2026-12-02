import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { decodeDate } from '../../../src/dbf/fields/date.js';
import { ascii, codesOf, place } from './helpers.js';

function run(text: string | Uint8Array) {
  const p = place(typeof text === 'string' ? ascii(text) : text);
  return { d: decodeDate(p.field, p.offset, p.src), p };
}

describe('date decoder', () => {
  it('date-00000101', () => {
    // Year 0000 does not exist in the supported range 0001-9999.
    const { d, p } = run('00000101');
    expect(d.kind).toBe('invalid');
    expect(codesOf(d)).toEqual(['DBF_DATE_INVALID']);
    if (d.kind === 'invalid') expect(d.diagnostics[0].offset).toBe(p.offset);
  });

  it('date-spaces-and-zeros-mixed', () => {
    for (const text of ['    0000', '0000    ', '0000 000', '0000\u0000000']) {
      const { d } = run(text);
      expect(d.kind).toBe('invalid');
      expect(codesOf(d)).toEqual(['DBF_DATE_INVALID']);
    }
  });

  it('date-uniform-padding-is-empty', () => {
    expect(run('        ').d.kind).toBe('empty');
    expect(run(new Uint8Array(8)).d.kind).toBe('empty');
    expect(run('00000000').d.kind).toBe('empty');
  });

  it('date-invalid-calendar-values', () => {
    for (const text of [
      '20230229',
      '20231301',
      '20230001',
      '20230100',
      '19000229',
      '2023041A',
      '202304',
    ]) {
      expect(codesOf(run(text).d)).toEqual(['DBF_DATE_INVALID']);
    }
  });

  it('date-leap-days', () => {
    const ok = (t: string) => {
      const { d } = run(t);
      return d.kind === 'value' ? d.value : d.kind;
    };
    expect(ok('20000229')).toBe('2000-02-29');
    expect(ok('20240229')).toBe('2024-02-29');
    expect(ok('00010101')).toBe('0001-01-01');
    expect(ok('99991231')).toBe('9999-12-31');
  });

  it('property: valid calendar dates format as YYYY-MM-DD', () => {
    fc.assert(
      fc.property(
        fc.date({
          min: new Date('0100-01-01T00:00:00Z'),
          max: new Date('9999-12-31T00:00:00Z'),
          noInvalidDate: true,
        }),
        (dt) => {
          const iso = dt.toISOString().slice(0, 10);
          const { d } = run(iso.replace(/-/g, ''));
          expect(d.kind).toBe('value');
          if (d.kind === 'value') expect(d.value).toBe(iso);
        },
      ),
    );
  });

  it('property: arbitrary bytes never throw; non-value results are empty or carry DBF_DATE_INVALID', () => {
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 12 }), (bytes) => {
        const { d } = run(bytes);
        if (d.kind === 'invalid') expect(codesOf(d)).toEqual(['DBF_DATE_INVALID']);
      }),
    );
  });
});
