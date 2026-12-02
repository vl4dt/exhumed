import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { decodeDatetime } from '../../../src/dbf/fields/datetime.js';
import { ascii, codesOf, le32, place } from './helpers.js';

function run(bytes: Uint8Array) {
  const p = place(bytes);
  return { d: decodeDatetime(p.field, p.offset, p.src), p };
}
const dt = (day: number, ms: number) => Uint8Array.from([...le32(day), ...le32(ms)]);

describe('datetime decoder', () => {
  it('datetime-day-zero-nonzero-ms', () => {
    const { d, p } = run(dt(0, 1));
    expect(d.kind).toBe('invalid');
    expect(codesOf(d)).toEqual(['DBF_DATETIME_INVALID']);
    if (d.kind === 'invalid') expect(d.diagnostics[0].offset).toBe(p.offset);
  });

  it('datetime-day-zero-ms-zero-is-empty', () => {
    expect(run(dt(0, 0)).d.kind).toBe('empty');
    expect(run(ascii('        ')).d.kind).toBe('empty');
  });

  it('datetime-range-limits', () => {
    expect(run(dt(1721426, 0)).d).toMatchObject({
      kind: 'value',
      value: '0001-01-01T00:00:00.000',
    });
    expect(run(dt(5373484, 86399999)).d).toMatchObject({
      kind: 'value',
      value: '9999-12-31T23:59:59.999',
    });
    expect(run(dt(2440588, 0)).d).toMatchObject({
      kind: 'value',
      value: '1970-01-01T00:00:00.000',
    });
    for (const bytes of [dt(1721425, 0), dt(5373485, 0), dt(2440588, 86400000), dt(2440588, -1)]) {
      expect(codesOf(run(bytes).d)).toEqual(['DBF_DATETIME_INVALID']);
    }
  });

  it('datetime-short-field-is-invalid', () => {
    expect(codesOf(run(Uint8Array.from([1, 2, 3])).d)).toEqual(['DBF_DATETIME_INVALID']);
  });

  it('property: Julian day and milliseconds in range match the Date reference', () => {
    const unixDay = 2440588;
    fc.assert(
      fc.property(
        fc.integer({ min: -719162, max: 2932896 }), // 0001-01-01 .. 9999-12-31 as days since 1970
        fc.integer({ min: 0, max: 86399999 }),
        (days, ms) => {
          const { d } = run(dt(unixDay + days, ms));
          const ref = new Date(days * 86400000 + ms).toISOString().replace('Z', '');
          expect(d.kind === 'value' && d.value).toBe(ref);
        },
      ),
    );
  });

  it('property: arbitrary 8 bytes never throw; invalid carries the code', () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 8, maxLength: 8 }), (bytes) => {
        const { d } = run(bytes);
        if (d.kind === 'invalid') expect(codesOf(d)).toEqual(['DBF_DATETIME_INVALID']);
      }),
    );
  });
});
