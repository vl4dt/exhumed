import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { decodeLogical } from '../../../src/dbf/fields/logical.js';
import { codesOf, place } from './helpers.js';

function run(bytes: number[]) {
  const p = place(Uint8Array.from(bytes));
  return { d: decodeLogical(p.field, p.offset, p.src), p };
}

describe('logical decoder', () => {
  it('logical-nul-is-empty', () => {
    const { d } = run([0x00]);
    expect(d.kind).toBe('empty');
    expect(run([0x20]).d.kind).toBe('empty');
    expect(run([0x3f]).d.kind).toBe('empty');
  });

  it('logical-true-and-false-letters', () => {
    for (const c of 'TtYy') {
      const { d } = run([c.charCodeAt(0)]);
      expect(d.kind === 'value' && d.value).toBe(true);
    }
    for (const c of 'FfNn') {
      const { d } = run([c.charCodeAt(0)]);
      expect(d.kind === 'value' && d.value).toBe(false);
    }
  });

  it('logical-other-byte-is-invalid', () => {
    const { d, p } = run([0x58]);
    expect(codesOf(d)).toEqual(['DBF_LOGICAL_INVALID']);
    if (d.kind === 'invalid') expect(d.diagnostics[0].offset).toBe(p.offset);
  });

  it('logical-wrong-width-is-invalid', () => {
    expect(codesOf(run([0x54, 0x54]).d)).toEqual(['DBF_LOGICAL_INVALID']);
    expect(codesOf(run([]).d)).toEqual(['DBF_LOGICAL_INVALID']);
  });

  it('property: every byte is true, false, empty, or invalid with the code', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 255 }), (b) => {
        const { d } = run([b]);
        const known = 'TtYyFfNn? \u0000'.includes(String.fromCharCode(b));
        expect(d.kind === 'invalid').toBe(!known);
        if (d.kind === 'invalid') expect(codesOf(d)).toEqual(['DBF_LOGICAL_INVALID']);
      }),
    );
  });
});
