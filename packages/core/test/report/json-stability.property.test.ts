import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import type { DbfTable } from '../../src/dbf/types.js';
import { parseDbf } from '../../src/dbf-parse.js';
import { buildReport } from '../../src/report/build.js';
import { STATEMENT } from '../../src/report/statement.js';
import type { Report, ReportInput } from '../../src/report/types.js';
import type { ParseResult } from '../../src/result.js';
import { arbDamagedFile, arbRandomBytes, arbValidFile } from '../arbitraries.js';
import { arbHostileDiagnostic, arbInconsistentParseResult } from './arbitraries.js';

// Validates: Requirements 2.1, 2.2, 2.3, 2.7

const RUNS = { numRuns: 100 };

interface Case {
  result: ParseResult<DbfTable>;
  input: ReportInput;
}

function inputOf(dbf: Uint8Array, memo: Uint8Array | undefined): ReportInput {
  return memo === undefined
    ? { dbfByteLength: dbf.length }
    : { dbfByteLength: dbf.length, memoByteLength: memo.length };
}

const arbParsed = (dbf: Uint8Array, memo: Uint8Array | undefined): Case => ({
  result: parseDbf(dbf, memo),
  input: inputOf(dbf, memo),
});

const arbFromValid: fc.Arbitrary<Case> = arbValidFile.map((f) => arbParsed(f.dbf, f.memo));
const arbFromDamaged: fc.Arbitrary<Case> = arbDamagedFile.map((f) => arbParsed(f.dbf, f.memo));
const arbFromRandom: fc.Arbitrary<Case> = arbRandomBytes.map((b) => arbParsed(b, undefined));

const arbFromInconsistent: fc.Arbitrary<Case> = fc
  .tuple(arbInconsistentParseResult, fc.nat(10000))
  .map(([result, length]) => ({ result, input: { dbfByteLength: length } }));

const arbUnreadable: fc.Arbitrary<Case> = fc
  .tuple(
    arbHostileDiagnostic,
    fc.array(arbHostileDiagnostic, { maxLength: 4 }),
    fc.nat(10000),
    fc.option(fc.nat(10000), { nil: undefined }),
  )
  .map(([error, warnings, length, memoLength]): Case => {
    const result: ParseResult<DbfTable> = { ok: false, error, warnings };
    return {
      result,
      input:
        memoLength === undefined
          ? { dbfByteLength: length }
          : { dbfByteLength: length, memoByteLength: memoLength },
    };
  });

const arbCase: fc.Arbitrary<Case> = fc.oneof(
  arbFromValid,
  arbFromDamaged,
  arbFromRandom,
  arbFromInconsistent,
  arbUnreadable,
);

/** Returns a description of the first leaf that is not JSON-representable, or null. */
function findBadLeaf(value: unknown, path: string): string | null {
  if (value === null) return null;
  switch (typeof value) {
    case 'string':
    case 'boolean':
      return null;
    case 'number':
      return Number.isFinite(value) ? null : `${path}: non-finite number ${String(value)}`;
    case 'object': {
      if (Array.isArray(value)) {
        for (let i = 0; i < value.length; i++) {
          const bad = findBadLeaf(value[i], `${path}[${i}]`);
          if (bad !== null) return bad;
        }
        return null;
      }
      if (Object.getPrototypeOf(value) !== Object.prototype) {
        return `${path}: not a plain object`;
      }
      for (const [key, child] of Object.entries(value)) {
        const bad = findBadLeaf(child, `${path}.${key}`);
        if (bad !== null) return bad;
      }
      return null;
    }
    default:
      return `${path}: forbidden type ${typeof value}`;
  }
}

/** Records the key sequence of every object, keyed by its path with array indices removed. */
function collectShapes(value: unknown, path: string, shapes: Map<string, string[]>): void {
  if (Array.isArray(value)) {
    for (const item of value) collectShapes(item, `${path}[]`, shapes);
    return;
  }
  if (value !== null && typeof value === 'object') {
    shapes.set(path, Object.keys(value));
    for (const [key, child] of Object.entries(value))
      collectShapes(child, `${path}.${key}`, shapes);
  }
}

const TOP_LEVEL_ORDER = [
  'schemaVersion',
  'statement',
  'outcome',
  'source',
  'rows',
  'columns',
  'lossyColumnCount',
  'checks',
  'diagnosticSummary',
  'diagnostics',
  'summary',
];

describe('buildReport JSON stability', () => {
  // Feature: verification-report, Property 3: JSON stability
  it('survives a JSON round trip and holds only JSON-representable values', () => {
    fc.assert(
      fc.property(arbCase, ({ result, input }) => {
        const report: Report = buildReport(result, input);
        expect(report.schemaVersion).toBe(1);
        expect(report.statement).toBe(STATEMENT);
        expect(findBadLeaf(report, 'report')).toBeNull();
        expect(JSON.parse(JSON.stringify(report))).toStrictEqual(report);
      }),
      RUNS,
    );
  });

  // Feature: verification-report, Property 3: JSON stability
  it('emits keys in one fixed order for every report', () => {
    const shapes = new Map<string, string[]>();
    fc.assert(
      fc.property(arbCase, ({ result, input }) => {
        const report = buildReport(result, input);
        expect(Object.keys(report)).toEqual(TOP_LEVEL_ORDER);
        const own = new Map<string, string[]>();
        collectShapes(report, 'report', own);
        for (const [path, keys] of own) {
          const seen = shapes.get(path);
          if (seen === undefined) shapes.set(path, keys);
          else expect({ path, keys }).toEqual({ path, keys: seen });
        }
      }),
      RUNS,
    );
  });

  // Feature: verification-report, Property 3: JSON stability
  it('keeps the JSON text identical when the same input is built twice', () => {
    fc.assert(
      fc.property(arbCase, ({ result, input }) => {
        expect(JSON.stringify(buildReport(result, input))).toBe(
          JSON.stringify(buildReport(result, input)),
        );
      }),
      RUNS,
    );
  });

  // Feature: verification-report, Property 3: JSON stability
  it('stays JSON-stable for unreadable results with hostile diagnostics', () => {
    fc.assert(
      fc.property(arbUnreadable, ({ result, input }) => {
        const report = buildReport(result, input);
        expect(findBadLeaf(report, 'report')).toBeNull();
        expect(JSON.parse(JSON.stringify(report))).toStrictEqual(report);
      }),
      RUNS,
    );
  });
});
