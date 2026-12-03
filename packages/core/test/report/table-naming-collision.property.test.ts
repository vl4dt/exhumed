// access-surfaces task 2.2: collision-freedom and manifest round-trip of slugifyTableNames.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { slugifyTableNames } from '../../src/report/table-naming.js';

const RESERVED = [
  'CON',
  'PRN',
  'AUX',
  'NUL',
  ...Array.from({ length: 9 }, (_, i) => `COM${i + 1}`),
  ...Array.from({ length: 9 }, (_, i) => `LPT${i + 1}`),
];

const caseVariant = (s: string, upper: boolean): string =>
  upper ? s.toUpperCase() : s.toLowerCase();

// Names that look identical but differ in Unicode normalization form.
const normalizationPair = fc
  .constantFrom('Café', 'Résumé', 'Zoë', 'Å_Table', 'Ñandú', 'Straße', 'ÀÉÎ', '표')
  .map((s): [string, string] => [s.normalize('NFC'), s.normalize('NFD')]);

const reservedName = fc
  .tuple(fc.constantFrom(...RESERVED), fc.boolean(), fc.constantFrom('', '.', ' ', '.txt', ':'))
  .map(([n, upper, tail]) => caseVariant(n, upper) + tail);

const anyName = fc.oneof(
  fc.string({ maxLength: 20 }),
  fc.string({ unit: 'grapheme', maxLength: 12 }),
  fc.constantFrom('', 'Table1', 'table1', 'TABLE1', 'a b', 'a-b', 'a?b', 'a/b', 'a_b'),
  reservedName,
  fc.string({ minLength: 101, maxLength: 140 }),
);

// Mixed lists, including duplicates, sanitizer collisions, case-only differences,
// reserved device names, and NFC/NFD pairs.
const nameList = fc
  .tuple(
    fc.array(anyName, { maxLength: 12 }),
    fc.array(normalizationPair, { maxLength: 3 }),
    fc.array(fc.string({ minLength: 1, maxLength: 6 }), { maxLength: 3 }),
  )
  .chain(([base, pairs, dupSeeds]) => {
    const dups = dupSeeds.flatMap((s) => [s, s, s.toUpperCase(), `${s}?`, `${s}*`]);
    return fc.shuffledSubarray([...base, ...pairs.flat(), ...dups], {
      minLength: 0,
      maxLength: base.length + pairs.length * 2 + dups.length,
    });
  });

// Feature: access-surfaces, Property 7: Table-name slugs are collision-free and the manifest round-trips
describe('slugifyTableNames: collision-freedom and manifest round-trip', () => {
  it('assigns pairwise distinct slugs', () => {
    fc.assert(
      fc.property(nameList, (names) => {
        const slugs = slugifyTableNames(names).map((e) => e.slug);
        expect(new Set(slugs).size).toBe(slugs.length);
      }),
      { numRuns: 200 },
    );
  });

  it('assigns slugs distinct under case-insensitive comparison', () => {
    fc.assert(
      fc.property(nameList, (names) => {
        const folded = slugifyTableNames(names).map((e) => e.slug.toLowerCase());
        expect(new Set(folded).size).toBe(folded.length);
      }),
      { numRuns: 200 },
    );
  });

  it('keeps case-insensitive distinctness for case-only variants of one name', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 12 }), (s) => {
        const names = [s, s.toUpperCase(), s.toLowerCase(), s];
        const folded = slugifyTableNames(names).map((e) => e.slug.toLowerCase());
        expect(new Set(folded).size).toBe(names.length);
      }),
      { numRuns: 200 },
    );
  });

  it('keeps NFC and NFD forms of the same visible name distinct, case-insensitively', () => {
    fc.assert(
      fc.property(normalizationPair, fc.array(anyName, { maxLength: 6 }), ([nfc, nfd], rest) => {
        const names = [nfc, nfd, ...rest];
        const folded = slugifyTableNames(names).map((e) => e.slug.toLowerCase());
        expect(new Set(folded).size).toBe(names.length);
      }),
      { numRuns: 200 },
    );
  });

  it('keeps reserved device names distinct from each other and from their suffixed forms', () => {
    fc.assert(
      fc.property(fc.array(reservedName, { minLength: 1, maxLength: 10 }), (names) => {
        const withSuffixed = [...names, ...names.map((n) => `${n}_T`)];
        const folded = slugifyTableNames(withSuffixed).map((e) => e.slug.toLowerCase());
        expect(new Set(folded).size).toBe(withSuffixed.length);
      }),
      { numRuns: 200 },
    );
  });

  it('never emits a Windows reserved device name as a slug', () => {
    fc.assert(
      fc.property(nameList, (names) => {
        for (const e of slugifyTableNames(names)) {
          expect(RESERVED).not.toContain(e.slug.toUpperCase());
        }
      }),
      { numRuns: 200 },
    );
  });

  it('round-trips: looking up any slug yields exactly the entry that produced it', () => {
    fc.assert(
      fc.property(nameList, (names) => {
        const entries = slugifyTableNames(names);
        for (const e of entries) {
          const hits = entries.filter((x) => x.slug === e.slug);
          expect(hits).toHaveLength(1);
          expect(hits[0]).toEqual(e);
          expect(e.name).toBe(names[e.index]);
        }
      }),
      { numRuns: 200 },
    );
  });

  it('does not mutate the input list', () => {
    fc.assert(
      fc.property(nameList, (names) => {
        const copy = [...names];
        slugifyTableNames(names);
        expect(names).toEqual(copy);
      }),
      { numRuns: 100 },
    );
  });
});
