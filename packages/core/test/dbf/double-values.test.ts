import { describe, expect, it } from 'vitest';
import { single } from '../codes/covers.js';
import { parseOk } from '../quirks/helpers.js';

// O and VFP B through parseDbf: non-finite values (R4.6) and negative zero (R4.7).
const VFP = { version: 0x30, backlink: new Array<number>(263).fill(0) };
const FIELD_OFFSET = 32 + 32 + 1 + 263 + 1;

const PATTERNS: ReadonlyArray<[string, number[]]> = [
  ['NaN', [0, 0, 0, 0, 0, 0, 0xf8, 0x7f]],
  ['+Infinity', [0, 0, 0, 0, 0, 0, 0xf0, 0x7f]],
  ['-Infinity', [0, 0, 0, 0, 0, 0, 0xf0, 0xff]],
];

describe('float64 fields through parseDbf', () => {
  for (const type of ['O', 'B']) {
    for (const [label, bytes] of PATTERNS) {
      it(`${type} holding ${label} is null with DBF_DOUBLE_NONFINITE at the field (R4.6)`, () => {
        const { table, warnings } = parseOk(single(type, bytes, VFP));
        expect(table.columns[0]?.type).toBe('double');
        expect(table.rows[0]?.values[0]).toBeNull();
        expect(warnings.map((w) => [w.code, w.offset])).toEqual([
          ['DBF_DOUBLE_NONFINITE', FIELD_OFFSET],
        ]);
      });
    }

    it(`${type} holding -0 (00 .. 00 80) is +0 with no diagnostic (R4.7)`, () => {
      const { table, warnings } = parseOk(single(type, [0, 0, 0, 0, 0, 0, 0, 0x80], VFP));
      expect(Object.is(table.rows[0]?.values[0], 0)).toBe(true);
      expect(warnings).toEqual([]);
    });
  }
});
