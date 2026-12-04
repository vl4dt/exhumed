import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  ZIP_MAX_BYTES,
  ZIP_MAX_ENTRIES,
  backslashNameArb,
  declaredSizeArb,
  descriptorsOfCount,
  duplicateNameEntriesArb,
  entryCountArb,
  nonAsciiNameArb,
  slashNameArb,
  sumOverLimitDescriptorsArb,
  zipEntriesArb,
} from './zip-arbitraries.js';

describe('zip arbitraries', () => {
  it('produce values of the documented shape', () => {
    fc.assert(
      fc.property(
        zipEntriesArb,
        duplicateNameEntriesArb,
        nonAsciiNameArb,
        slashNameArb,
        backslashNameArb,
        (entries, dups, na, sl, bs) => {
          expect(entries.every((e) => e.bytes instanceof Uint8Array)).toBe(true);
          const names = dups.map((e) => e.name);
          expect(new Set(names).size).toBeLessThan(names.length);
          expect(/[^\x00-\x7f]/.test(na)).toBe(true);
          expect(sl).toContain('/');
          expect(bs).toContain('\\');
        },
      ),
      { numRuns: 100 },
    );
  });

  it('cover sizes and counts beyond the limits without allocating', () => {
    const sizes = fc.sample(declaredSizeArb, 500);
    expect(sizes.some((s) => s > ZIP_MAX_BYTES)).toBe(true);
    expect(sizes.some((s) => s <= ZIP_MAX_BYTES)).toBe(true);
    const counts = fc.sample(entryCountArb, 500);
    expect(counts.some((c) => c > ZIP_MAX_ENTRIES)).toBe(true);
    expect(descriptorsOfCount(ZIP_MAX_ENTRIES + 1)).toHaveLength(ZIP_MAX_ENTRIES + 1);
    const [sum] = fc.sample(sumOverLimitDescriptorsArb, 1);
    expect(sum?.reduce((s, d) => s + d.declaredSize, 0)).toBeGreaterThan(ZIP_MAX_BYTES);
  });
});
