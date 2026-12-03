import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { slugifyTableNames } from '../../src/report/table-naming.js';

// Validates: Requirements 3.2, 3.3, 3.4
//
// Property 6 only: shape, order, and bounds. Collision-freedom (Property 7) and determinism
// (Property 8) are covered by sibling files.

const RUNS = { numRuns: 200 };

const SAFE_SLUG = /^[A-Za-z0-9_-]+$/;

// ---- Generators ------------------------------------------------------------------------------

const RESERVED = ['CON', 'PRN', 'AUX', 'NUL', 'COM1', 'COM9', 'LPT1', 'LPT9'] as const;

const arbCase = (s: string): fc.Arbitrary<string> =>
  fc
    .array(fc.boolean(), { minLength: s.length, maxLength: s.length })
    .map((flags) => s.replace(/./g, (c, i: number) => (flags[i] === true ? c.toLowerCase() : c)));

/** Reserved device names in any case, optionally with one or more extensions. */
const arbReservedName: fc.Arbitrary<string> = fc
  .constantFrom(...RESERVED)
  .chain((r) => arbCase(r))
  .chain((r) =>
    fc
      .array(fc.constantFrom('.txt', '.tar.gz', '.', ' ', '.DBF'), { maxLength: 2 })
      .map((exts) => r + exts.join('')),
  );

const SPECIALS: readonly string[] = [
  '',
  ' ',
  '   ',
  '...',
  '\u0130', // U+0130 LATIN CAPITAL LETTER I WITH DOT ABOVE
  '\u0130stanbul',
  'i\u0307',
  '\u{1F4A9}',
  '\u{1F600}\u{1F600}',
  '\u{10000}',
  '\ud800', // lone high surrogate
  '\udc00', // lone low surrogate
  '\u0000',
  '\u001f\u007f',
  'caf\u00e9',
  'Caf\u0065\u0301',
  '\u5ba2\u6236',
  'a b',
  'a.b',
  'a/b',
  'a\\b',
  'a:b',
  'a?b*c',
  'Table 1',
  'Table#1',
  'Orders (2019)',
  '..',
  '-',
  '_',
];

const arbPunctuated: fc.Arbitrary<string> = fc
  .array(fc.constantFrom(...' !"#$%&\'()*+,./:;<=>?@[\\]^`{|}~\t\r\n-_'.split('')), {
    maxLength: 20,
  })
  .map((chars) => chars.join(''));

/** Names above 128 characters, with a shared prefix so truncation can produce equal stems. */
const arbLongName: fc.Arbitrary<string> = fc
  .tuple(
    fc.constantFrom('x', 'A', '_', '-', ' ', '\u00e9', '\u{1F600}'),
    fc.integer({ min: 100, max: 400 }),
    fc.string({ maxLength: 5 }),
  )
  .map(([unit, count, tail]) => unit.repeat(count) + tail);

const arbName: fc.Arbitrary<string> = fc.oneof(
  { weight: 3, arbitrary: fc.string({ unit: 'binary', maxLength: 40 }) },
  { weight: 3, arbitrary: fc.string({ unit: 'grapheme', maxLength: 30 }) },
  { weight: 2, arbitrary: fc.string({ unit: 'grapheme-ascii', maxLength: 30 }) },
  { weight: 2, arbitrary: fc.constantFrom(...SPECIALS) },
  { weight: 2, arbitrary: arbPunctuated },
  { weight: 3, arbitrary: arbReservedName },
  { weight: 1, arbitrary: arbLongName },
);

/** Names whose sanitized forms coincide: same base with different replaced characters. */
const arbCollidingGroup: fc.Arbitrary<string[]> = fc
  .tuple(
    fc.stringMatching(/^[A-Za-z0-9]{1,8}$/),
    fc.array(fc.constantFrom(' ', '.', '/', '\u00e9', '\u{1F600}', '\u0130', ':'), {
      minLength: 2,
      maxLength: 5,
    }),
  )
  .map(([base, seps]) => seps.map((sep) => `${base}${sep}`));

const arbNameList: fc.Arbitrary<string[]> = fc.oneof(
  { weight: 4, arbitrary: fc.array(arbName, { maxLength: 15 }) },
  {
    weight: 2,
    arbitrary: fc.array(
      fc.constantFrom('', 'CON', 'con.txt', 'Nul', 'a b', 'a.b', 'a_b', '\u0130'),
      {
        maxLength: 15,
      },
    ),
  },
  {
    weight: 2,
    arbitrary: fc.array(arbCollidingGroup, { maxLength: 3 }).map((groups) => groups.flat()),
  },
  { weight: 1, arbitrary: fc.array(arbLongName, { maxLength: 5 }) },
);

// ---- Property 6 ------------------------------------------------------------------------------

describe('slugifyTableNames shape and ordering', () => {
  // Feature: access-surfaces, Property 6: Table-name slugs preserve order, use safe characters, and are bounded
  it('returns one entry per name, in order, with safe slugs of 1 to 128 characters', () => {
    fc.assert(
      fc.property(arbNameList, (names) => {
        const input = [...names];
        const out = slugifyTableNames(names);

        expect(names).toEqual(input); // input not mutated
        expect(out).toHaveLength(names.length);
        out.forEach((entry, i) => {
          expect(entry.index).toBe(i);
          expect(entry.name).toBe(names[i]);
          expect(entry.slug.length).toBeGreaterThanOrEqual(1);
          expect(entry.slug.length).toBeLessThanOrEqual(128);
          expect(SAFE_SLUG.test(entry.slug)).toBe(true);
        });
      }),
      RUNS,
    );
  });

  // Feature: access-surfaces, Property 6: Table-name slugs preserve order, use safe characters, and are bounded
  it('keeps slugs safe and bounded when every name is over 128 characters', () => {
    fc.assert(
      fc.property(fc.array(arbLongName, { minLength: 1, maxLength: 20 }), (names) => {
        const out = slugifyTableNames(names);
        expect(out).toHaveLength(names.length);
        for (const entry of out) {
          expect(entry.slug.length).toBeGreaterThanOrEqual(1);
          expect(entry.slug.length).toBeLessThanOrEqual(128);
          expect(SAFE_SLUG.test(entry.slug)).toBe(true);
        }
      }),
      RUNS,
    );
  });

  it('returns an empty list for an empty input list', () => {
    expect(slugifyTableNames([])).toEqual([]);
  });
});
