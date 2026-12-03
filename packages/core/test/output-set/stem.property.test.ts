import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { outputStem } from '../../src/output-set.js';

/**
 * Reference model of the CLI rule: `basename(name)` with its final
 * `extname` removed, as node:path.posix computes them. Restated here because
 * core tests may not import node:*. Equivalence with node:path is checked
 * separately, outside core.
 */
function referenceBasename(name: string): string {
  let end = name.length;
  while (end > 0 && name[end - 1] === '/') end -= 1;
  const trimmed = name.slice(0, end);
  return trimmed.slice(trimmed.lastIndexOf('/') + 1);
}

function referenceExtname(base: string): string {
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || base === '..') return '';
  return base.slice(dot);
}

function referenceStem(name: string): string {
  const base = referenceBasename(name);
  return base.slice(0, base.length - referenceExtname(base).length);
}

const nameChar = fc.constantFrom(
  'a',
  'B',
  '0',
  '_',
  '-',
  ' ',
  '.',
  '.',
  '.',
  '/',
  '\\',
  'é',
  'ß',
  '日',
  '\u{1F4C1}',
);

const nameArbitrary: fc.Arbitrary<string> = fc.oneof(
  fc.array(nameChar, { maxLength: 24 }).map((chars) => chars.join('')),
  fc.string({ maxLength: 24 }),
  fc.string({ unit: 'binary', maxLength: 24 }),
  fc
    .tuple(fc.string({ maxLength: 8 }), fc.array(fc.string({ maxLength: 6 }), { maxLength: 4 }))
    .map(([head, parts]) => [head, ...parts].join('.')),
  fc.string({ maxLength: 8 }).map((s) => `.${s}`),
  fc.string({ maxLength: 8 }).map((s) => s.replaceAll('.', '_')),
);

describe('outputStem', () => {
  // Feature: web-app, Property 1: Stem derivation matches the CLI's rule
  // Validates: Requirements 5.2, 6.2
  it('equals basename with its final extname removed', () => {
    fc.assert(
      fc.property(nameArbitrary, (name) => {
        expect(outputStem(name)).toBe(referenceStem(name));
      }),
      { numRuns: 500 },
    );
  });

  it('removes only the final extension from a name built as stem plus extension', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 12 }).filter((s) => !/[./\\]/.test(s)),
        fc.string({ minLength: 1, maxLength: 5 }).filter((s) => !/[./\\]/.test(s)),
        (stem, ext) => {
          expect(outputStem(`${stem}.${ext}`)).toBe(stem);
          expect(outputStem(stem)).toBe(stem);
        },
      ),
      { numRuns: 200 },
    );
  });

  // Known edge cases, each stated against the node:path result for the same input.
  it.each([
    ['', ''],
    ['.dbf', '.dbf'],
    ['a.', 'a'],
    ['a..b', 'a.'],
    ['a.b.c', 'a.b'],
    ['..', '..'],
    ['...', '..'],
    ['..a', '.'],
    ['a', 'a'],
    ['CLIENTS.DBF', 'CLIENTS'],
    ['dir/a.dbf', 'a'],
    ['dir/a.dbf/', 'a'],
    ['dir/', 'dir'],
    ['/', ''],
    ['dir.d/a', 'a'],
    ['dir\\a.dbf', 'dir\\a'],
    ['é.日', 'é'],
    ['日本語.dbf', '日本語'],
    ['\u{1F4C1}.fpt', '\u{1F4C1}'],
  ])('edge case %j gives %j', (name, expected) => {
    expect(outputStem(name)).toBe(expected);
    expect(referenceStem(name)).toBe(expected);
  });
});
