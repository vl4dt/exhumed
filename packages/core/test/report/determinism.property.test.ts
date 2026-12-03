import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { parseDbf } from '../../src/dbf-parse.js';
import type { DbfTable } from '../../src/dbf/types.js';
import { buildReport } from '../../src/report/build.js';
import type { ReportInput } from '../../src/report/build.js';
import type { ParseResult } from '../../src/result.js';
import { arbDamagedFile, arbHeaderPlusBody, arbRandomBytes, arbValidFile } from '../arbitraries.js';
import { arbInconsistentParseResult } from './arbitraries.js';

// Validates: Requirements 1.4, 1.7, 2.5, 8.6, 14.11, 16.4
//
// Only the build side is covered here. `renderReportText` and `exhumeDbf` are not part of this
// file because they do not exist yet; their halves of Property 2 belong with those tasks.

const RUNS = { numRuns: 100 };

// ---- Generators ------------------------------------------------------------------------------

const arbSha: fc.Arbitrary<string> = fc
  .array(fc.constantFrom(...'0123456789abcdef'.split('')), { minLength: 64, maxLength: 64 })
  .map((chars) => chars.join(''));

const arbReportInput: fc.Arbitrary<ReportInput> = fc
  .record(
    {
      dbfByteLength: fc.integer({ min: 0, max: 100_000 }),
      memoByteLength: fc.integer({ min: 0, max: 100_000 }),
      dbfSha256: arbSha,
      memoSha256: arbSha,
    },
    { requiredKeys: ['dbfByteLength'] },
  )
  .map((input): ReportInput => input);

/** Parse results of several kinds: valid, damaged, unreadable, and internally inconsistent. */
const arbParseResult: fc.Arbitrary<ParseResult<DbfTable>> = fc.oneof(
  arbValidFile.map((f) => parseDbf(f.dbf, f.memo)),
  arbDamagedFile.map((f) => parseDbf(f.dbf, f.memo)),
  arbRandomBytes.map((bytes) => parseDbf(bytes)),
  arbHeaderPlusBody.map((bytes) => parseDbf(bytes)),
  arbInconsistentParseResult,
);

const arbCase = fc.record({ result: arbParseResult, input: arbReportInput });

// ---- Helpers ---------------------------------------------------------------------------------

/** Deep copy that keeps `Uint8Array` values (and their bytes), -0, NaN and lone surrogates. */
function deepCopy<T>(value: T): T {
  return copyValue(value) as T;
}

function copyValue(value: unknown): unknown {
  if (value instanceof Uint8Array) return value.slice();
  if (Array.isArray(value)) return value.map(copyValue);
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(value)) out[key] = copyValue(child);
    return out;
  }
  return value;
}

/** Every non-primitive reachable from `root`, by identity. */
function collectObjects(root: unknown, into: Set<object> = new Set()): Set<object> {
  if (typeof root !== 'object' || root === null || into.has(root)) return into;
  into.add(root);
  if (root instanceof Uint8Array) return into;
  for (const child of Object.values(root)) collectObjects(child, into);
  return into;
}

const stringify = (report: unknown): string => JSON.stringify(report);

// Feature: verification-report, Property 2: Determinism, purity, and non-mutation
describe('buildReport determinism, purity, and non-mutation', () => {
  it('returns identical JSON for deep-equal but distinct arguments', () => {
    fc.assert(
      fc.property(arbCase, ({ result, input }) => {
        const resultCopy = deepCopy(result);
        const inputCopy = deepCopy(input);
        const first = stringify(buildReport(result, input));
        const second = stringify(buildReport(resultCopy, inputCopy));
        expect(second).toBe(first);
        // The same arguments, called again, also agree.
        expect(stringify(buildReport(result, input))).toBe(first);
      }),
      RUNS,
    );
  });

  it('gives each result the same report regardless of call order or interleaving', () => {
    fc.assert(
      fc.property(arbCase, arbCase, (a, b) => {
        const aFirst = stringify(buildReport(a.result, a.input));
        const bSecond = stringify(buildReport(b.result, b.input));
        // Reverse order, with the first case built again afterward.
        const bFirst = stringify(buildReport(b.result, b.input));
        const aSecond = stringify(buildReport(a.result, a.input));
        expect(bFirst).toBe(bSecond);
        expect(aSecond).toBe(aFirst);
      }),
      RUNS,
    );
  });

  it('does not mutate the parse result or the input, including Uint8Array values', () => {
    fc.assert(
      fc.property(arbCase, ({ result, input }) => {
        const resultBefore = deepCopy(result);
        const inputBefore = deepCopy(input);
        buildReport(result, input);
        expect(result).toEqual(resultBefore);
        expect(input).toEqual(inputBefore);
        // Key order and key presence are unchanged as well.
        expect(JSON.stringify(Object.keys(input))).toBe(JSON.stringify(Object.keys(inputBefore)));
      }),
      RUNS,
    );
  });

  it('does not mutate the returned report when it is built from a frozen-equal copy', () => {
    fc.assert(
      fc.property(arbCase, ({ result, input }) => {
        const report = buildReport(result, input);
        const snapshot = deepCopy(report);
        // Building again must not alter a report already handed out.
        buildReport(result, input);
        expect(report).toEqual(snapshot);
      }),
      RUNS,
    );
  });

  it('returns no array or object shared with the arguments', () => {
    fc.assert(
      fc.property(arbCase, ({ result, input }) => {
        const report = buildReport(result, input);
        const inputObjects = collectObjects([result, input]);
        const shared = [...collectObjects(report)].filter((o) => inputObjects.has(o));
        expect(shared).toEqual([]);
      }),
      RUNS,
    );
  });

  it('leaves the arguments intact when the returned report is changed afterward', () => {
    fc.assert(
      fc.property(arbCase, ({ result, input }) => {
        const resultBefore = deepCopy(result);
        const report = buildReport(result, input);
        // Clear every array in the report. If any were the input's own, the input would change.
        for (const obj of collectObjects(report)) {
          if (Array.isArray(obj)) obj.length = 0;
        }
        expect(result).toEqual(resultBefore);
      }),
      RUNS,
    );
  });
});
