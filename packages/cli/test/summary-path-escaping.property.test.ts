import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { formatAccessSummaryLine, formatSummaryLine } from '../src/messages.js';
import type { RunOutcome } from '../src/outcome.js';

// Properties 1 to 3 of the cli-fixes spec: path formatting in both summary lines.
// The inverse parsers for the DBF line and the Access line live in this file.
//
// The outcome phrase comes from the existing OUTCOME_PHRASES map. That map is not exported, so
// it is read through formatSummaryLine, which renders `<phrase>. Files written: none.` for an
// empty list. No phrase text is copied into this file.

const NUM_RUNS = 200;
const ACCESS_CAP = 10;

const arbOutcome = fc.constantFrom<RunOutcome>(
  'RECOVERED_CLEAN',
  'RECOVERED_WITH_WARNINGS',
  'UNREADABLE',
  'USAGE_ERROR',
);

function phraseFor(outcome: RunOutcome): string {
  const suffix = '. Files written: none.';
  const line = formatSummaryLine(outcome, []);
  expect(line.endsWith(suffix)).toBe(true);
  return line.slice(0, line.length - suffix.length);
}

// ---------------------------------------------------------------------------------------------
// Generators

/** Fragments that stress the path formatter. Composed with fc.array so shrinking works. */
const hostileFragment: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom(
    '\n',
    '\r',
    '\r\n',
    '\t',
    '\u0000',
    '\u001f',
    '\u007f',
    '\u0085',
    '\u009f',
    '\uD800', // lone high surrogate
    '\uDC00', // lone low surrogate
    '\uD83D', // high surrogate that may land before a low one
    '\uDE00',
    '\uD83D\uDE00', // valid pair
    ',',
    ', ',
    ',, ',
    ' ',
    '"',
    '""',
    '\\',
    '\\\\',
    '\\u{0A}', // literal text that looks like an escape
    '\\u{D800}',
    '/',
    'é',
    '日本',
    '\u2028',
  ),
  fc.string({ unit: 'binary', maxLength: 4 }),
  fc.string({ unit: 'grapheme', maxLength: 4 }),
);

const arbHostilePath: fc.Arbitrary<string> = fc
  .array(hostileFragment, { maxLength: 8 })
  .map((parts) => parts.join(''));

/** Pieces that never make a path non-ordinary on their own. */
const ordinaryFragment: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom(
    '/',
    '\\',
    'C:\\out\\',
    ',',
    ' ',
    '"',
    '.csv',
    'é',
    '日本',
    '\uD83D\uDE00',
    '\u00a0',
    '\u2028',
  ),
  fc.stringMatching(/^[A-Za-z0-9_.-]{1,6}$/),
);

function isOrdinary(path: string): boolean {
  if (path === '' || path.startsWith('"') || path.includes(', ')) return false;
  return !hasForbidden(path);
}

/** True for a control character (U+0000..U+001F, U+007F..U+009F) or an unpaired surrogate. */
function hasForbidden(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c <= 0x1f || (c >= 0x7f && c <= 0x9f)) return true;
    if (c >= 0xd800 && c <= 0xdbff) {
      const next = i + 1 < text.length ? text.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        i++;
        continue;
      }
      return true;
    }
    if (c >= 0xdc00 && c <= 0xdfff) return true;
  }
  return false;
}

const arbOrdinaryPath: fc.Arbitrary<string> = fc
  .array(ordinaryFragment, { minLength: 1, maxLength: 6 })
  .map((parts) => parts.join(''))
  .filter(isOrdinary);

const arbDbfHostilePaths = fc.array(arbHostilePath, { minLength: 1, maxLength: 8 });
const arbAccessHostilePaths = fc.array(arbHostilePath, { minLength: 1, maxLength: 25 });
const arbTableCount = fc.integer({ min: 0, max: 1000 });

// ---------------------------------------------------------------------------------------------
// Inverse parsers (test only)

/** Decodes the body of a Quoted_Token. Returns undefined when the body is malformed. */
function decodeBody(body: string): string | undefined {
  let out = '';
  let i = 0;
  while (i < body.length) {
    const ch = body.charAt(i);
    if (ch !== '\\') {
      out += ch;
      i++;
      continue;
    }
    const next = body.charAt(i + 1);
    if (next === '\\') {
      out += '\\';
      i += 2;
      continue;
    }
    if (body.startsWith('u{', i + 1)) {
      const close = body.indexOf('}', i + 3);
      if (close < 0) return undefined;
      const hex = body.slice(i + 3, close);
      if (!/^(?:[0-9A-F]{2}|[0-9A-F]{4})$/u.test(hex)) return undefined;
      out += String.fromCharCode(parseInt(hex, 16));
      i = close + 1;
      continue;
    }
    return undefined;
  }
  return out;
}

/**
 * Splits a path list into paths. A token that starts with `"` ends at the first `"` that is not
 * followed by another `"` and must be followed by `, ` or the end. Any other token ends at the
 * next `, `. Returns undefined when the text does not follow the rule.
 */
function parsePathList(list: string): string[] | undefined {
  const paths: string[] = [];
  let pos = 0;
  if (list === '') return paths;
  for (;;) {
    if (list.charAt(pos) === '"') {
      let i = pos + 1;
      let body = '';
      let closed = false;
      while (i < list.length) {
        const ch = list.charAt(i);
        if (ch === '"') {
          if (list.charAt(i + 1) === '"') {
            body += '""';
            i += 2;
            continue;
          }
          closed = true;
          i++;
          break;
        }
        body += ch;
        i++;
      }
      if (!closed) return undefined;
      const decoded = decodeBody(body.replace(/""/gu, '"'));
      if (decoded === undefined) return undefined;
      paths.push(decoded);
      pos = i;
    } else {
      const idx = list.indexOf(', ', pos);
      const end = idx < 0 ? list.length : idx;
      paths.push(list.slice(pos, end));
      pos = end;
    }
    if (pos === list.length) return paths;
    if (!list.startsWith(', ', pos)) return undefined;
    pos += 2;
  }
}

/** Inverse of formatSummaryLine for a non-empty list of written paths. */
function parseDbfLine(line: string, phrase: string): string[] | undefined {
  const head = `${phrase}. Files written: `;
  if (!line.startsWith(head)) return undefined;
  return parsePathList(line.slice(head.length));
}

interface AccessParsed {
  readonly tables: number;
  readonly filesWritten: number;
  readonly paths: string[];
  readonly omitted: number;
}

/** Inverse of formatAccessSummaryLine for a non-empty list of written paths. */
function parseAccessLine(line: string, phrase: string): AccessParsed | undefined {
  const headMatch = /^\. Tables recovered: (\d+)\. Files written: (\d+)\. /u.exec(
    line.slice(phrase.length),
  );
  if (!line.startsWith(phrase) || headMatch === null) return undefined;
  const tables = Number(headMatch[1]);
  const filesWritten = Number(headMatch[2]);
  let rest = line.slice(phrase.length + headMatch[0].length);
  let omitted = 0;
  if (filesWritten > ACCESS_CAP) {
    const tail = /\. (\d+) further paths? omitted\.$/u.exec(rest);
    if (tail === null) return undefined;
    omitted = Number(tail[1]);
    rest = rest.slice(0, rest.length - tail[0].length);
  }
  const paths = parsePathList(rest);
  if (paths === undefined) return undefined;
  return { tables, filesWritten, paths, omitted };
}

// ---------------------------------------------------------------------------------------------
// Properties

describe('summary-line path escaping', () => {
  // Feature: cli-fixes, Property 1: Summary line is one printable line
  // **Validates: Requirements 1.1, 1.2**
  it('Property 1: the DBF and Access summary lines are one printable line', () => {
    fc.assert(
      fc.property(arbOutcome, arbAccessHostilePaths, arbTableCount, (outcome, paths, tables) => {
        const dbf = formatSummaryLine(outcome, paths);
        const access = formatAccessSummaryLine(outcome, tables, paths);
        expect(hasForbidden(dbf)).toBe(false);
        expect(hasForbidden(access)).toBe(false);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: cli-fixes, Property 2: Path round trip
  // **Validates: Requirements 1.4, 1.5, 1.6, 1.7, 1.8, 1.11**
  it('Property 2: the DBF line returns the input list through the inverse parser', () => {
    fc.assert(
      fc.property(arbOutcome, arbDbfHostilePaths, (outcome, paths) => {
        const line = formatSummaryLine(outcome, paths);
        expect(parseDbfLine(line, phraseFor(outcome))).toEqual(paths);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: cli-fixes, Property 2: Path round trip
  // **Validates: Requirements 1.4, 1.5, 1.6, 1.7, 1.8, 1.11**
  it('Property 2: the Access line returns the first 10 paths and the omitted count', () => {
    fc.assert(
      fc.property(arbOutcome, arbAccessHostilePaths, arbTableCount, (outcome, paths, tables) => {
        const line = formatAccessSummaryLine(outcome, tables, paths);
        const parsed = parseAccessLine(line, phraseFor(outcome));
        expect(parsed).toBeDefined();
        expect(parsed?.tables).toBe(tables);
        expect(parsed?.filesWritten).toBe(paths.length);
        expect(parsed?.paths).toEqual(paths.slice(0, ACCESS_CAP));
        expect(parsed?.omitted).toBe(Math.max(0, paths.length - ACCESS_CAP));
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: cli-fixes, Property 3: Ordinary paths are unchanged
  // **Validates: Requirements 1.3, 1.9, 1.10**
  it('Property 3: ordinary paths keep the previous DBF and Access formats', () => {
    fc.assert(
      fc.property(
        arbOutcome,
        fc.array(arbOrdinaryPath, { minLength: 1, maxLength: 25 }),
        arbTableCount,
        (outcome, paths, tables) => {
          const phrase = phraseFor(outcome);
          const dbfPaths = paths.slice(0, 8);
          expect(formatSummaryLine(outcome, dbfPaths)).toBe(
            `${phrase}. Files written: ${dbfPaths.join(', ')}`,
          );

          const head = `${phrase}. Tables recovered: ${tables}. Files written: ${paths.length}.`;
          const shown = paths.slice(0, ACCESS_CAP).join(', ');
          const omitted = paths.length - ACCESS_CAP;
          const expected =
            omitted <= 0
              ? `${head} ${shown}`
              : `${head} ${shown}. ${omitted} further ${omitted === 1 ? 'path' : 'paths'} omitted.`;
          expect(formatAccessSummaryLine(outcome, tables, paths)).toBe(expected);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});
