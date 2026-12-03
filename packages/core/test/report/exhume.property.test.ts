import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { parseDbf } from '../../src/dbf-parse.js';
import { exhumeDbf } from '../../src/exhume.js';
import { sha256Hex } from '../../src/hash/sha256.js';
import { buildReport } from '../../src/report/build.js';
import type { ReportInput } from '../../src/report/build.js';
import {
  arbDamagedFile,
  arbHeaderPlusBody,
  arbHostileHeader,
  arbRandomBytes,
  arbValidFile,
} from '../arbitraries.js';

// Validates: Requirements 13.3, 13.4, 13.10, 13.11

const RUNS = { numRuns: 100 };

interface Case {
  bytes: Uint8Array;
  memo: Uint8Array | undefined;
}

const arbOptionalMemo: fc.Arbitrary<Uint8Array | undefined> = fc.option(
  fc.uint8Array({ maxLength: 2048 }),
  { nil: undefined },
);

/** Inputs of every kind. Valid and damaged files keep their own memo when they have one. */
const arbCase: fc.Arbitrary<Case> = fc.oneof(
  arbValidFile.map((f): Case => ({ bytes: f.dbf, memo: f.memo })),
  arbDamagedFile.map((f): Case => ({ bytes: f.dbf, memo: f.memo })),
  fc.record({ bytes: arbRandomBytes, memo: arbOptionalMemo }),
  fc.record({ bytes: arbHeaderPlusBody, memo: arbOptionalMemo }),
  arbHostileHeader
    .map((h) => h.bytes)
    .chain((bytes) => arbOptionalMemo.map((memo) => ({ bytes, memo }))),
  fc.record({ bytes: fc.constant(new Uint8Array(0)), memo: arbOptionalMemo }),
);

/** The test's own construction of the report input, independent of `exhume.ts`. */
function inputOf(bytes: Uint8Array, memo: Uint8Array | undefined): ReportInput {
  const input: ReportInput = { dbfByteLength: bytes.length, dbfSha256: sha256Hex(bytes) };
  if (memo !== undefined) {
    input.memoByteLength = memo.length;
    input.memoSha256 = sha256Hex(memo);
  }
  return input;
}

// Feature: verification-report, Property 5: Entry-point coupling
describe('exhumeDbf entry-point coupling', () => {
  it('returns the report buildReport gives for the same parse and input', () => {
    fc.assert(
      fc.property(arbCase, ({ bytes, memo }) => {
        const out = exhumeDbf(bytes, memo);
        const expected = buildReport(parseDbf(bytes, memo), inputOf(bytes, memo));
        expect(out.report).toEqual(expected);
        expect(JSON.stringify(out.report)).toBe(JSON.stringify(expected));
      }),
      RUNS,
    );
  });

  it('carries the table of a successful parse and null for a failed one', () => {
    fc.assert(
      fc.property(arbCase, ({ bytes, memo }) => {
        const parsed = parseDbf(bytes, memo);
        const out = exhumeDbf(bytes, memo);
        expect(out.ok).toBe(parsed.ok);
        if (parsed.ok) {
          expect(out.table).toEqual(parsed.value);
          expect(out.report.outcome).toBe('RECOVERED');
        } else {
          expect(out.table).toBeNull();
          expect(out.report.outcome).toBe('UNREADABLE');
        }
      }),
      RUNS,
    );
  });

  it('records the length and SHA-256 of each input in report.source.inputs', () => {
    fc.assert(
      fc.property(arbCase, ({ bytes, memo }) => {
        const { inputs } = exhumeDbf(bytes, memo).report.source;
        expect(inputs.dbf).toEqual({ byteLength: bytes.length, sha256: sha256Hex(bytes) });
        if (memo === undefined) {
          expect(inputs.memo).toBeNull();
        } else {
          expect(inputs.memo).toEqual({ byteLength: memo.length, sha256: sha256Hex(memo) });
        }
      }),
      RUNS,
    );
  });

  it('does not mutate its inputs', () => {
    fc.assert(
      fc.property(arbCase, ({ bytes, memo }) => {
        const bytesBefore = bytes.slice();
        const memoBefore = memo?.slice();
        exhumeDbf(bytes, memo);
        expect(bytes).toEqual(bytesBefore);
        if (memo !== undefined && memoBefore !== undefined) expect(memo).toEqual(memoBefore);
      }),
      RUNS,
    );
  });

  it('handles a zero-length table file, with and without a zero-length memo', () => {
    for (const memo of [undefined, new Uint8Array(0)]) {
      const bytes = new Uint8Array(0);
      const out = exhumeDbf(bytes, memo);
      expect(out.ok).toBe(false);
      expect(out.table).toBeNull();
      expect(out.report.outcome).toBe('UNREADABLE');
      expect(out.report).toEqual(buildReport(parseDbf(bytes, memo), inputOf(bytes, memo)));
      expect(out.report.source.inputs.dbf.byteLength).toBe(0);
      expect(out.report.source.inputs.memo === null).toBe(memo === undefined);
    }
  });
});
