// Property 7: subarray-padding equivalence (design.md P7, requirements 11.5).
//
// **Property 7: Subarray-padding equivalence**
// **Validates: Requirements 11.5**
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseDbf } from '../../src/dbf-parse.js';
import {
  arbDamagedFile,
  arbMemoDamage,
  arbPadding,
  arbValidFile,
  sameBytes,
} from '../arbitraries.js';

type Pad = { before: Uint8Array; after: Uint8Array };

/** Returns a view of `x` inside a larger buffer padded with `before` and `after`. */
function padded(x: Uint8Array, pad: Pad): Uint8Array {
  const whole = new Uint8Array(pad.before.length + x.length + pad.after.length);
  whole.set(pad.before, 0);
  whole.set(x, pad.before.length);
  whole.set(pad.after, pad.before.length + x.length);
  return whole.subarray(pad.before.length, pad.before.length + x.length);
}

/** Parses `dbf` and `memo` directly and as padded subarrays; the results must be deeply equal. */
function expectEquivalent(
  dbf: Uint8Array,
  memo: Uint8Array | undefined,
  dbfPad: Pad,
  memoPad: Pad,
): void {
  const direct = parseDbf(dbf, memo);
  const dbfView = padded(dbf, dbfPad);
  const memoView = memo === undefined ? undefined : padded(memo, memoPad);
  expect(sameBytes(dbfView, dbf)).toBe(true);
  expect(parseDbf(dbfView, memo)).toStrictEqual(direct);
  expect(parseDbf(dbf, memoView)).toStrictEqual(direct);
  expect(parseDbf(dbfView, memoView)).toStrictEqual(direct);
}

describe('Property 7: subarray-padding equivalence', () => {
  it('valid files, with and without a memo sidecar', () => {
    fc.assert(
      fc.property(arbValidFile, arbPadding, arbPadding, (file, dbfPad, memoPad) => {
        expectEquivalent(file.dbf, file.memo, dbfPad, memoPad);
      }),
    );
  });

  it('damaged .dbf files', () => {
    fc.assert(
      fc.property(arbDamagedFile, arbPadding, arbPadding, (file, dbfPad, memoPad) => {
        expectEquivalent(file.dbf, file.memo, dbfPad, memoPad);
      }),
    );
  });

  it('damaged memo sidecars', () => {
    fc.assert(
      fc.property(arbMemoDamage, arbPadding, arbPadding, (file, dbfPad, memoPad) => {
        expectEquivalent(file.dbf, file.memo, dbfPad, memoPad);
      }),
    );
  });
});
