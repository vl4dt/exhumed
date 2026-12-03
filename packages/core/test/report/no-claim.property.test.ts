import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { CODES } from '../../src/codes.js';
import { parseDbf } from '../../src/dbf-parse.js';
import type { DbfTable } from '../../src/dbf/types.js';
import { buildReport } from '../../src/report/build.js';
import { BANNED_TERMS, STATEMENT } from '../../src/report/statement.js';
import type { Report, ReportInput } from '../../src/report/types.js';
import type { Diagnostic, ParseResult } from '../../src/result.js';
import {
  arbDamagedFile,
  arbHeaderPlusBody,
  arbHostileHeader,
  arbRandomBytes,
  arbValidFile,
} from '../arbitraries.js';
import {
  arbHostileText,
  arbInconsistentParseResult,
  arbSafeAlphabetString,
} from './arbitraries.js';

// Validates: Requirements 9.12, 12.1, 12.4, 12.5

const RUNS = { numRuns: 100 };

interface Case {
  result: ParseResult<DbfTable>;
  input: ReportInput;
}

function parsed(dbf: Uint8Array, memo?: Uint8Array): Case {
  const input: ReportInput = { dbfByteLength: dbf.length };
  if (memo !== undefined) input.memoByteLength = memo.length;
  return { result: parseDbf(dbf, memo), input };
}

/**
 * Diagnostics whose code is registered or drawn from the safe alphabet. A code is copied from the
 * file into check details, so it must not defeat the scan by coincidence. Free text fields mix in
 * hostile strings, since they are excluded from the scan.
 */
const arbSafeDiagnostic: fc.Arbitrary<Diagnostic> = fc.record({
  code: fc.oneof(fc.constantFrom(...Object.keys(CODES)), arbSafeAlphabetString),
  message: fc.oneof(arbSafeAlphabetString, arbHostileText),
  offset: fc.oneof(
    fc.integer({ min: 0, max: 4096 }),
    fc.constantFrom(-1, 1.5, Infinity, NaN, 0xffffffff),
  ),
  expected: fc.oneof(arbSafeAlphabetString, arbHostileText),
  found: fc.oneof(arbSafeAlphabetString, arbHostileText),
});

const arbLengths: fc.Arbitrary<ReportInput> = fc
  .record({
    dbfByteLength: fc.integer({ min: 0, max: 4096 }),
    memoByteLength: fc.option(fc.integer({ min: 0, max: 4096 }), { nil: undefined }),
  })
  .map(({ dbfByteLength, memoByteLength }): ReportInput => {
    const input: ReportInput = { dbfByteLength };
    if (memoByteLength !== undefined) input.memoByteLength = memoByteLength;
    return input;
  });

const arbUnreadable: fc.Arbitrary<Case> = fc
  .record({
    error: arbSafeDiagnostic,
    warnings: fc.array(arbSafeDiagnostic, { maxLength: 6 }),
    input: arbLengths,
  })
  .map(({ error, warnings, input }): Case => ({ result: { ok: false, error, warnings }, input }));

const arbInconsistent: fc.Arbitrary<Case> = fc
  .record({ result: arbInconsistentParseResult, input: arbLengths })
  .map(({ result, input }): Case => {
    if (!result.ok) return { result, input };
    // The generator's unregistered codes may be hostile text. Replace them with safe ones.
    const warnings = result.warnings.map((w) => ({
      ...w,
      code: Object.prototype.hasOwnProperty.call(CODES, w.code) ? w.code : 'DBF_NOT_A_CODE',
    }));
    return { result: { ...result, warnings }, input };
  });

const arbCase: fc.Arbitrary<Case> = fc.oneof(
  arbValidFile.map((f) => parsed(f.dbf, f.memo)),
  arbDamagedFile.map((f) => parsed(f.dbf, f.memo)),
  arbRandomBytes.map((b) => parsed(b)),
  arbHeaderPlusBody.map((b) => parsed(b)),
  arbHostileHeader.map((h) => parsed(h.bytes)),
  arbUnreadable,
  arbInconsistent,
);

/** A string value found while walking the report, with the key path that led to it. */
interface Found {
  path: string;
  value: string;
}

/** Report fields copied from the input file. They are not authored by the builder. */
const COPIED_PATHS: readonly RegExp[] = [
  /^statement$/,
  /^columns\[\d+\]\.name$/,
  /^columns\[\d+\]\.sourceType$/,
  /^diagnostics\[\d+\]\.(code|message|expected|found)$/,
  /^diagnosticSummary\[\d+\]\.code$/,
];

function walk(value: unknown, path: string, strings: Found[], keys: Found[]): void {
  if (typeof value === 'string') {
    strings.push({ path, value });
  } else if (Array.isArray(value)) {
    value.forEach((item, i) => walk(item, `${path}[${i}]`, strings, keys));
  } else if (value !== null && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      keys.push({ path: path === '' ? key : `${path}.${key}`, value: key });
      walk(child, path === '' ? key : `${path}.${key}`, strings, keys);
    }
  }
}

function inspect(report: Report): { authored: Found[]; keys: Found[] } {
  const strings: Found[] = [];
  const keys: Found[] = [];
  walk(report, '', strings, keys);
  return {
    authored: strings.filter((s) => !COPIED_PATHS.some((p) => p.test(s.path))),
    keys,
  };
}

const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3|\ufe0f/u;
const CLAIM_KEY = /correct|complete|lossless|valid|verified|accurate|perfect/i;

function expectNoClaim(report: Report): void {
  expect(report.statement).toBe(STATEMENT);
  expect(['RECOVERED', 'UNREADABLE']).toContain(report.outcome);

  const { authored, keys } = inspect(report);
  for (const { path, value } of authored) {
    const lower = value.toLowerCase();
    for (const term of BANNED_TERMS) {
      expect(lower.includes(term), `${path} contains "${term}"`).toBe(false);
    }
    expect(value.includes('!'), `${path} contains an exclamation mark`).toBe(false);
    expect(EMOJI.test(value), `${path} contains an emoji`).toBe(false);
  }
  for (const { path, value } of keys) {
    // Keys of a log entry that are copied, such as the diagnostic `registered` flag, are named by
    // what they report, not by a judgment of the data.
    expect(CLAIM_KEY.test(value), `key ${path} asserts correctness`).toBe(false);
  }
}

describe('buildReport carries no claim of correctness', () => {
  // Feature: verification-report, Property 13: Report carries no claim of correctness
  it('keeps builder-authored text free of banned terms, exclamation marks, and emoji', () => {
    fc.assert(
      fc.property(arbCase, ({ result, input }) => {
        expectNoClaim(buildReport(result, input));
      }),
      RUNS,
    );
  });

  // Feature: verification-report, Property 13: Report carries no claim of correctness
  it('still carries the Statement and no correctness flag when the result is ok with no diagnostics', () => {
    const arbCleanOk: fc.Arbitrary<Case> = arbValidFile.chain((f) => {
      const { result, input } = parsed(f.dbf, f.memo);
      return result.ok
        ? fc.constant<Case>({ result: { ok: true, value: result.value, warnings: [] }, input })
        : fc.constant<Case>({ result, input });
    });
    fc.assert(
      fc.property(arbCleanOk, ({ result, input }) => {
        const report = buildReport(result, input);
        expect(report.statement).toBe(STATEMENT);
        if (result.ok) {
          expect(report.outcome).toBe('RECOVERED');
          expect(report.diagnostics).toEqual([]);
          expect(report.diagnosticSummary).toEqual([]);
        }
        expectNoClaim(report);
        // No boolean key states that the whole report or table is correct, complete, or lossless.
        const { keys } = inspect(report);
        expect(keys.filter((k) => CLAIM_KEY.test(k.value))).toEqual([]);
      }),
      RUNS,
    );
  });
});
