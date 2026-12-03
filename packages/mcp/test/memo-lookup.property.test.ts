import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { findMemoSidecar } from '../src/memo-lookup.js';

// Feature: mcp, Property 4: Memo resolution follows the documented matching rule
// Scope: findMemoSidecar (the search half). The explicit `memoPath` half of
// Property 4 belongs to handleExhume (task 10) and is not exercised here.

const DIR = '/data/client';

const arbStem = fc.stringMatching(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,8}$/);

/** Applies an arbitrary per-character case pattern to `text`. */
const arbCased = (text: string): fc.Arbitrary<string> =>
  fc
    .array(fc.boolean(), { minLength: text.length, maxLength: text.length })
    .map((flags) =>
      [...text].map((ch, i) => (flags[i] === true ? ch.toUpperCase() : ch.toLowerCase())).join(''),
    );

const arbMatchingName = (stem: string): fc.Arbitrary<string> =>
  fc.constantFrom('.dbt', '.fpt').chain((ext) => arbCased(stem + ext));

const arbDistractor = (stem: string): fc.Arbitrary<string> =>
  fc.oneof(
    fc.constantFrom(
      stem + '.dbf',
      stem + '.cdx',
      stem + '.dbt.bak',
      stem + 'x.dbt',
      'x' + stem + '.fpt',
      stem,
    ),
    arbStem.map((other) => other + '.dbt'),
    arbStem.map((other) => other + '.fpt'),
  );

const isMatch = (name: string, stem: string): boolean => {
  const lower = name.toLowerCase();
  return lower === stem.toLowerCase() + '.dbt' || lower === stem.toLowerCase() + '.fpt';
};

const arbScenario = arbStem.chain((stem) =>
  fc
    .record({
      stem: fc.constant(stem),
      dbfExt: fc.constantFrom('.dbf', '.DBF', '.Dbf'),
      matches: fc.array(arbMatchingName(stem), { maxLength: 4 }),
      distractors: fc.array(arbDistractor(stem), { maxLength: 5 }),
    })
    .chain((s) =>
      fc
        .shuffledSubarray([...s.matches, ...s.distractors], {
          minLength: s.matches.length + s.distractors.length,
        })
        .map((names) => ({ ...s, names: [...new Set(names)] })),
    ),
);

describe('Property 4: memo resolution follows the documented matching rule', () => {
  it('resolves to null, the single match, or the lexicographically first match with a warning', async () => {
    await fc.assert(
      fc.asyncProperty(arbScenario, async ({ stem, dbfExt, names }) => {
        const expected = names.filter((n) => isMatch(n, stem)).sort();
        const result = await findMemoSidecar(`${DIR}/${stem}${dbfExt}`, async () => [...names]);

        if (expected.length === 0) {
          expect(result.path).toBeNull();
          expect(result.warnings).toHaveLength(0);
        } else {
          expect(result.path).toBe(`${DIR}/${expected[0]}`);
          if (expected.length === 1) {
            expect(result.warnings).toHaveLength(0);
          } else {
            expect(result.warnings).toHaveLength(1);
            for (const name of expected) {
              expect(result.warnings[0]).toContain(name);
            }
          }
        }
      }),
      { numRuns: 200 },
    );
  });

  it('returns a null path with a warning when the directory cannot be listed', async () => {
    await fc.assert(
      fc.asyncProperty(arbStem, async (stem) => {
        const result = await findMemoSidecar(`${DIR}/${stem}.dbf`, async () => {
          throw new Error('EACCES');
        });
        expect(result.path).toBeNull();
        expect(result.warnings).toHaveLength(1);
        expect(result.warnings[0]).not.toContain('EACCES');
      }),
      { numRuns: 100 },
    );
  });

  it('prefers the uppercase name when both case variants exist (code-unit order)', async () => {
    const result = await findMemoSidecar(`${DIR}/ledger.dbf`, async () => [
      'ledger.fpt',
      'LEDGER.DBT',
    ]);
    expect(result.path).toBe(`${DIR}/LEDGER.DBT`);
    expect(result.warnings).toHaveLength(1);
  });
});
