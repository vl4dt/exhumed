import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { slugifyTableNames } from '../../src/report/table-naming.js';

// Feature: access-surfaces, Property 8: Table-name slugging is deterministic
// **Validates: Requirements 3.6**
const RUNS = { numRuns: 200 };

// Includes characters whose case mapping or collation differs by locale (Turkish dotted and
// dotless i, German sharp s), plus empty, control, emoji, long, and duplicate names.
const LOCALE_SENSITIVE = ['İ', 'ı', 'ß', 'I', 'i', 'ǅ', 'Σ', 'ς'];

const arbName: fc.Arbitrary<string> = fc.oneof(
  fc.string({ maxLength: 40 }),
  fc.string({ unit: 'binary', maxLength: 40 }),
  fc.constantFrom('', 'CON', 'con', 'NUL', 'COM1', 'lpt9', 'table', ...LOCALE_SENSITIVE),
  fc
    .array(fc.constantFrom(...LOCALE_SENSITIVE, 'a', 'A', '_'), { maxLength: 8 })
    .map((p) => p.join('')),
  fc.string({ minLength: 129, maxLength: 200 }),
);

const arbNames: fc.Arbitrary<string[]> = fc.array(arbName, { maxLength: 20 }).chain((base) =>
  // Re-add some existing names so duplicates are common.
  base.length === 0
    ? fc.constant(base)
    : fc.array(fc.constantFrom(...base), { maxLength: 6 }).map((dups) => [...base, ...dups]),
);

describe('slugifyTableNames determinism', () => {
  it('returns deeply equal output for the same input called twice', () => {
    fc.assert(
      fc.property(arbNames, (names) => {
        expect(slugifyTableNames(names)).toEqual(slugifyTableNames(names));
      }),
      RUNS,
    );
  });

  it('returns deeply equal output for an equal but distinct input array', () => {
    fc.assert(
      fc.property(arbNames, (names) => {
        const copy = [...names];
        expect(slugifyTableNames(copy)).toEqual(slugifyTableNames(names));
      }),
      RUNS,
    );
  });

  it('does not depend on host locale: slugs for locale-sensitive names are fixed ASCII', () => {
    fc.assert(
      fc.property(arbNames, (names) => {
        const first = slugifyTableNames(names);
        const second = slugifyTableNames(names);
        expect(second).toEqual(first);
        for (const entry of first) {
          expect(entry.slug).toMatch(/^[A-Za-z0-9_-]+$/);
        }
      }),
      RUNS,
    );
    // Each non-ASCII character is replaced by '_'; no case or collation mapping applies.
    for (const ch of ['İ', 'ı', 'ß', 'ǅ', 'Σ', 'ς']) {
      expect(slugifyTableNames([ch]).map((e) => e.slug)).toEqual(['_']);
    }
  });

  it('does not mutate the input array or its elements', () => {
    fc.assert(
      fc.property(arbNames, (names) => {
        const snapshot = [...names];
        const frozen = Object.freeze([...names]);
        slugifyTableNames(names);
        slugifyTableNames(frozen);
        expect(names).toEqual(snapshot);
        expect(names).toHaveLength(snapshot.length);
      }),
      RUNS,
    );
  });
});
