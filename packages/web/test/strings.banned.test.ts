import { BANNED_TERMS } from '@exhumed/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ALL_ENTRIES, ALL_PLAIN_STRINGS, ALL_TEMPLATES } from '../src/strings.js';

// Validates: Requirements 13.2, 13.3
const RUNS = 100;

/**
 * Words from product.md (Tone) and the web-app design, beyond core's BANNED_TERMS.
 * Matched case-insensitively on word boundaries, so a longer unrelated word is not hit.
 * Legitimate uses to know about: "grave" in "grave accent" (also in BANNED_TERMS, which core
 * matches as a substring, so it is refused here too; the web copy has no accent text), "crypt"
 * in "encrypted" (not a hit: boundary match) and "tomb" in "tombstone" (not a hit).
 */
const THEME_WORDS: readonly string[] = [
  'haunted',
  'grave',
  'tomb',
  'crypt',
  'necromancy',
  'spooky',
  'resurrect',
  'rise from the grave',
  'magic',
  'seamless',
];

const WORD_CHAR = String.raw`\p{L}\p{N}_`;
function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
const THEME_PATTERNS: readonly RegExp[] = THEME_WORDS.map(
  (word) =>
    new RegExp(
      `(?<![${WORD_CHAR}])${escapeRegExp(word).replace(/ /g, '\\s+')}(?![${WORD_CHAR}])`,
      'iu',
    ),
);
const EMOJI = /\p{Extended_Pictographic}/u;
const LINE_BREAK = /[\r\n\u2028\u2029]/;

/** Returns every rule the text breaks, empty when clean. */
function violations(text: string): string[] {
  const found: string[] = [];
  const lower = text.toLowerCase();
  for (const term of BANNED_TERMS) {
    if (lower.includes(term.toLowerCase())) found.push(`banned term: ${term}`);
  }
  THEME_WORDS.forEach((word, i) => {
    if (THEME_PATTERNS[i]?.test(text) === true) found.push(`theme word: ${word}`);
  });
  if (text.includes('!')) found.push('exclamation mark');
  if (EMOJI.test(text)) found.push('emoji');
  if (text.trim() === '') found.push('empty');
  if (LINE_BREAK.test(text)) found.push('line break');
  return found;
}

// Name characters cannot spell a banned word: no ASCII letters, no '!', no pictographs, no breaks.
const NAME_CHARS: readonly string[] = [
  ...'0123456789',
  ...'._- ()',
  ...'éüñøßçåÆ',
  ...'日本語名簿',
  ...'ЖдщЯ',
  ...'αβΩ',
  ...'العربية',
  '\u0301',
  '𝒜',
];
const nameArb: fc.Arbitrary<string> = fc
  .array(fc.constantFrom(...NAME_CHARS), { minLength: 1, maxLength: 24 })
  .map((chars) => chars.join(''));
const extensionArb: fc.Arbitrary<string> = nameArb.map((n) => `.${n.trim() === '' ? '0' : n}`);

const sizeArb: fc.Arbitrary<number> = fc.oneof(
  fc.constantFrom(0, 1, 2, 1023, 1024, 1025, 33_554_432, 536_870_912, 2 ** 40),
  fc.integer({ min: 0, max: 2 ** 40 }),
);
const countArb: fc.Arbitrary<number> = fc.oneof(
  fc.constantFrom(0, 1, 2, 999, 1000, 65_535, 2 ** 40),
  fc.integer({ min: 0, max: 2 ** 40 }),
);
const formatArb = fc.constantFrom('DBF', 'ACCESS');
const verdictArb = fc.constantFrom('RECOVERED', 'RECOVERED_WITH_WARNINGS', 'UNREADABLE');
const zipReasonArb = fc.constantFrom(
  'TOO_MANY_ENTRIES',
  'INVALID_SIZE',
  'UNSAFE_NAME',
  'DUPLICATE_NAME',
  'ENTRY_TOO_LARGE',
  'ARCHIVE_TOO_LARGE',
);

interface ArgSpec {
  /** Fixed, representative argument lists. */
  readonly samples: readonly (readonly unknown[])[];
  /** Generated argument lists of the same parameter types. */
  readonly arb: fc.Arbitrary<readonly unknown[]>;
}

function spec(
  samples: readonly (readonly unknown[])[],
  arb: fc.Arbitrary<readonly unknown[]>,
): ArgSpec {
  return { samples, arb };
}

/** Argument map keyed by template path. A template path missing here fails the coverage test. */
const ARGS: Readonly<Record<string, ArgSpec>> = {
  'intake.memoDiscarded': spec([['clients.dbt'], ['日本語.fpt']], fc.tuple(nameArb)),
  'intake.selectedFile': spec(
    [
      ['clients.dbf', 1_234_567, 'DBF'],
      ['ledger.accdb', 0, 'ACCESS'],
    ],
    fc.tuple(nameArb, sizeArb, formatArb),
  ),
  'intake.selectedMemo': spec([['clients.dbt', 512]], fc.tuple(nameArb, sizeArb)),
  'intake.unknownFormat': spec([['notes.txt']], fc.tuple(nameArb)),
  'intake.safeStemNote': spec([['a/b:c.dbf', 'a_b_c']], fc.tuple(nameArb, nameArb)),
  'format.mismatch': spec(
    [
      ['.mdb', 'DBF'],
      ['.dbf', 'ACCESS'],
    ],
    fc.tuple(extensionArb, formatArb),
  ),
  'format.accessMemoIgnored': spec([['clients.dbt']], fc.tuple(nameArb)),
  'size.advisory': spec([['big.dbf', 40_000_000]], fc.tuple(nameArb, sizeArb)),
  'size.refusal': spec([['huge.mdb', 600_000_000]], fc.tuple(nameArb, sizeArb)),
  'run.running': spec([['clients.dbf', 2048]], fc.tuple(nameArb, sizeArb)),
  'run.started': spec([['clients.dbf']], fc.tuple(nameArb)),
  'run.completed': spec([['clients.dbf']], fc.tuple(nameArb)),
  'run.failed': spec([['clients.dbf']], fc.tuple(nameArb)),
  'run.cancelled': spec([['clients.dbf']], fc.tuple(nameArb)),
  'verdict.explanation': spec(
    [
      ['RECOVERED', 0, 0],
      ['RECOVERED_WITH_WARNINGS', 3, 0],
      ['UNREADABLE', 0, 1],
    ],
    fc.tuple(verdictArb, countArb, countArb),
  ),
  'report.pageStatus': spec([[1, 3, 250]], fc.tuple(countArb, countArb, countArb)),
  'preview.caption': spec([[100, 12_345]], fc.tuple(countArb, countArb)),
  'preview.truncatedCell': spec([[4096]], fc.tuple(countArb)),
  'tableList.csvFileName': spec(
    [
      ['clients', 'orders'],
      ['ledger', 'a_b_2'],
    ],
    fc.tuple(nameArb, nameArb),
  ),
  'download.group': spec([['clients.dbf'], ['ledger.accdb']], fc.tuple(nameArb)),
  'download.fileLabel': spec([['clients.csv', 7_000]], fc.tuple(nameArb, sizeArb)),
  'download.zipLabel': spec(
    [
      ['clients.zip', 1],
      ['clients.zip', 3],
    ],
    fc.tuple(nameArb, countArb),
  ),
  'download.tableGroupLabel': spec([[0], [12]], fc.tuple(countArb)),
  'download.csvWithheld': spec([['clients.csv'], ['ledger.orders.csv']], fc.tuple(nameArb)),
  'errors.downloadFailed': spec([['clients.csv']], fc.tuple(nameArb)),
  'errors.readFailedWithReason': spec(
    [
      ['clients.dbf', 'The browser reported a security restriction on the file.'],
      ['日本語.dbf', 'x'],
    ],
    fc.tuple(nameArb, nameArb),
  ),
  'errors.readReason': spec(
    [['NotReadableError'], ['NotFoundError'], ['SecurityError'], ['AbortError'], ['Other']],
    fc.tuple(fc.oneof(fc.constantFrom('NotReadableError', 'NotFoundError', 'AbortError'), nameArb)),
  ),
  'errors.workerFailedFor': spec([['clients.dbf', 2048]], fc.tuple(nameArb, sizeArb)),
  'errors.downloadReason': spec([['Failed to execute createObjectURL']], fc.tuple(nameArb)),
  'errors.outputSetFailed': spec([[2, 1]], fc.tuple(countArb, countArb)),
  'errors.zipFailed': spec([['TOO_MANY_ENTRIES'], ['DUPLICATE_NAME']], fc.tuple(zipReasonArb)),
  'errors.zipReason': spec([['UNSAFE_NAME'], ['ARCHIVE_TOO_LARGE']], fc.tuple(zipReasonArb)),
  'a11y.stamp': spec([['RECOVERED'], ['UNREADABLE']], fc.tuple(verdictArb)),
  'a11y.tableCaption': spec([['Customers']], fc.tuple(nameArb)),
};

type Template = (...args: unknown[]) => string;
function asTemplate(value: unknown): Template {
  if (typeof value !== 'function') throw new Error('entry is not a template');
  return value as Template;
}

describe('strings.ts tone rules', () => {
  it('has an argument entry for every template path, and no entry for a path that is not a template', () => {
    const templatePaths = ALL_TEMPLATES.map((e) => e.path).sort();
    expect(templatePaths.length).toBeGreaterThan(0);
    expect(Object.keys(ARGS).sort()).toEqual(templatePaths);
  });

  it('classifies every leaf as either a plain string or a template', () => {
    expect(ALL_PLAIN_STRINGS.length + ALL_TEMPLATES.length).toBe(ALL_ENTRIES.length);
  });

  describe('plain strings', () => {
    it.each(ALL_PLAIN_STRINGS.map((e) => [e.path, e.value] as const))(
      '%s passes the tone rules',
      (_path, value) => {
        expect(violations(String(value))).toEqual([]);
      },
    );
  });

  describe('templates with representative arguments', () => {
    it.each(ALL_TEMPLATES.map((e) => e.path))('%s passes the tone rules', (path) => {
      const entry = ALL_TEMPLATES.find((e) => e.path === path);
      const argSpec = ARGS[path];
      expect(entry).toBeDefined();
      expect(argSpec).toBeDefined();
      if (entry === undefined || argSpec === undefined) return;
      expect(argSpec.samples.length).toBeGreaterThan(0);
      const template = asTemplate(entry.value);
      for (const args of argSpec.samples) {
        const out = template(...args);
        expect(typeof out).toBe('string');
        expect(violations(out), `${path}(${JSON.stringify(args)}) -> ${out}`).toEqual([]);
      }
    });
  });

  describe('templates with generated arguments', () => {
    // Feature: web-app, tone rules hold for every template over its parameter types
    it.each(ALL_TEMPLATES.map((e) => e.path))(
      '%s yields a non-empty single-line string free of banned content',
      (path) => {
        const entry = ALL_TEMPLATES.find((e) => e.path === path);
        const argSpec = ARGS[path];
        if (entry === undefined || argSpec === undefined) {
          throw new Error(`no argument entry for ${path}`);
        }
        const template = asTemplate(entry.value);
        fc.assert(
          fc.property(argSpec.arb, (args) => {
            const out = template(...args);
            expect(typeof out).toBe('string');
            expect(violations(out), `${path}(${JSON.stringify(args)}) -> ${out}`).toEqual([]);
          }),
          { numRuns: RUNS },
        );
      },
    );
  });

  describe('checker self-test', () => {
    it.each([
      ['Magic happens', 'theme word: magic'],
      ['It will rise  from the grave', 'theme word: rise from the grave'],
      ['A spooky table', 'banned term: spooky'],
      ['Done!', 'exclamation mark'],
      ['Done \u{1F47B}', 'emoji'],
      ['two\nlines', 'line break'],
      ['', 'empty'],
      ['This is correct', 'banned term: correct'],
    ])('flags %j', (text, expected) => {
      expect(violations(text)).toContain(expected);
    });

    it('does not flag a theme word inside a longer word', () => {
      expect(violations('The encrypted file has a tombstone marker')).toEqual([]);
    });
  });
});
