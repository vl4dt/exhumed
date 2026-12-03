import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { matchMemoCandidates } from '../src/locate.js';

const arbNameChar = fc.constantFrom(
  ...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-.'.split(''),
);
const arbStem = fc.array(arbNameChar, { minLength: 1, maxLength: 8 }).map((c) => c.join(''));

/** Randomly upper- or lower-cases each character of `s`. */
const arbRecase = (s: string): fc.Arbitrary<string> =>
  fc.array(fc.boolean(), { minLength: s.length, maxLength: s.length }).map((flags) =>
    s
      .split('')
      .map((ch, i) => (flags[i] ? ch.toUpperCase() : ch.toLowerCase()))
      .join(''),
  );

/** A name that matches `{stem}.dbt` or `{stem}.fpt` in some casing. */
const arbMatching = (stem: string): fc.Arbitrary<string> =>
  fc.constantFrom('.dbt', '.fpt').chain((ext) => arbRecase(stem + ext));

/** Names that must not match: wrong extension, extra suffix, different or extended stem. */
const arbNonMatching = (stem: string): fc.Arbitrary<string> =>
  fc.oneof(
    fc.constantFrom('.dbf', '.cdx', '.dbt.bak', '.fpt.old', '.txt', '').map((e) => stem + e),
    fc.constantFrom('x', '_1', '.', '-').map((s) => stem + s + '.dbt'),
    fc.constantFrom('x', '1', '-').map((p) => p + stem + '.fpt'),
    arbStem.map((s) => s + '.dbt').filter((n) => n.toLowerCase() !== (stem + '.dbt').toLowerCase()),
  );

interface Scenario {
  stem: string;
  matching: string[];
  others: string[];
  entries: string[];
}

const isMatch = (stem: string, name: string): boolean => {
  const n = name.toLowerCase();
  return n === stem.toLowerCase() + '.dbt' || n === stem.toLowerCase() + '.fpt';
};

const arbScenario: fc.Arbitrary<Scenario> = arbStem.chain((stem) =>
  fc
    .tuple(
      fc.uniqueArray(arbMatching(stem), { maxLength: 4 }),
      fc.uniqueArray(arbNonMatching(stem), { maxLength: 5 }),
    )
    .chain(([matching, others0]) => {
      const others = others0.filter((n) => !isMatch(stem, n) && !matching.includes(n));
      return fc
        .shuffledSubarray([...matching, ...others], {
          minLength: matching.length + others.length,
          maxLength: matching.length + others.length,
        })
        .map((entries) => ({ stem, matching, others, entries }));
    }),
);

const sortedUnits = (names: readonly string[]): string[] =>
  [...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

describe('matchMemoCandidates', () => {
  // Feature: cli, Property 2: Memo matching picks the right candidate, or none, by a fixed rule
  // **Validates: Requirements 1.4, 1.5, 1.6**
  it('returns null, the single match, or the lexicographically first match with ambiguity', () => {
    fc.assert(
      fc.property(arbScenario, ({ stem, matching, entries }) => {
        const snapshot = [...entries];
        const result = matchMemoCandidates(stem, entries);

        expect(entries).toEqual(snapshot); // input not mutated
        expect([...result.allMatches].sort()).toEqual([...matching].sort());

        if (matching.length === 0) {
          expect(result.matched).toBeNull();
          expect(result.ambiguous).toBe(false);
        } else if (matching.length === 1) {
          expect(result.matched).toBe(matching[0]);
          expect(result.ambiguous).toBe(false);
        } else {
          expect(result.matched).toBe(sortedUnits(matching)[0]);
          expect(result.ambiguous).toBe(true);
        }
      }),
      { numRuns: 200 },
    );
  });

  // Feature: cli, Property 2: Memo matching picks the right candidate, or none, by a fixed rule
  // **Validates: Requirements 1.4, 1.5, 1.6**
  it('is unaffected by stem casing, entry order, and non-matching entries', () => {
    fc.assert(
      fc.property(
        arbScenario.chain((s) =>
          fc.tuple(
            fc.constant(s),
            arbRecase(s.stem),
            fc.shuffledSubarray(s.matching, {
              minLength: s.matching.length,
              maxLength: s.matching.length,
            }),
          ),
        ),
        ([scenario, recasedStem, reorderedMatching]) => {
          const full = matchMemoCandidates(scenario.stem, scenario.entries);
          const recased = matchMemoCandidates(recasedStem, scenario.entries);
          const onlyMatching = matchMemoCandidates(scenario.stem, reorderedMatching);

          expect(recased.matched).toBe(full.matched);
          expect(recased.ambiguous).toBe(full.ambiguous);
          expect(onlyMatching.matched).toBe(full.matched);
          expect(onlyMatching.ambiguous).toBe(full.ambiguous);
        },
      ),
      { numRuns: 200 },
    );
  });
});
