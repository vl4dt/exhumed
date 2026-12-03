// Property 2 of eof-marker-and-offset-wording: remainder classification is exclusive
// (formerly P9; R6.8, R7.1, R7.2, and eof-marker-and-offset-wording R1.2, R1.6, R1.7, R3.3).
//
// A valid file is written without an EOF marker, so its length is exactly p = header length +
// rows * record length. A tail is then appended and the diagnostics are checked:
//   - no tail: exactly one DBF_EOF_MARKER_MISSING at p, and no other remainder diagnostic;
//   - a lone 0x1A: no remainder diagnostic;
//   - 0x1A followed by 1-3 junk bytes: only DBF_TRAILING_BYTES at p + 1, found = junk count;
//   - 1 to recordLength - 1 bytes not starting with 0x1A: only DBF_RECORD_TRUNCATED at p,
//     expected recordLength, found = tail length, and the partial record is not in `rows`.
// In every case the rows equal the rows of the file without the tail.

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseDbf } from '../../src/dbf-parse.js';
import type { DbfTable } from '../../src/dbf/types.js';
import type { Diagnostic } from '../../src/result.js';
import { arbValidFileWith, type ValidFile } from '../arbitraries.js';

const EOF = 0x1a;

const REMAINDER_CODES: readonly string[] = [
  'DBF_EOF_MARKER_MISSING',
  'DBF_TRAILING_BYTES',
  'DBF_RECORD_TRUNCATED',
];

/** A valid file with at least one column and no EOF marker, so its length is `p`. */
const arbBase: fc.Arbitrary<ValidFile> = arbValidFileWith({ eofMarker: false }).filter(
  (f) => f.spec.columns.length > 0,
);

const arbByte = fc.integer({ min: 0, max: 255 });

type Tail =
  { kind: 'none' } | { kind: 'marker'; junk: number[] } | { kind: 'partial'; bytes: number[] };

/** A tail for a file with the given record length. */
function arbTail(recordLength: number): fc.Arbitrary<Tail> {
  return fc.oneof(
    fc.constant<Tail>({ kind: 'none' }),
    // The marker plus junk must be shorter than a record. At recordLength bytes or more the tail
    // is a whole record by R6.3, so there is no remainder to check.
    fc
      .array(arbByte, { maxLength: Math.min(3, recordLength - 2) })
      .map((junk): Tail => ({ kind: 'marker', junk })),
    fc
      .tuple(
        // The first byte must not be 0x1A, or the tail would be read as an EOF marker.
        arbByte.filter((b) => b !== EOF),
        fc.array(arbByte, { maxLength: Math.max(0, recordLength - 2) }),
      )
      .map(([first, rest]): Tail => ({ kind: 'partial', bytes: [first, ...rest] })),
  );
}

function tailBytes(tail: Tail): number[] {
  switch (tail.kind) {
    case 'none':
      return [];
    case 'marker':
      return [EOF, ...tail.junk];
    case 'partial':
      return tail.bytes;
  }
}

function concat(a: Uint8Array, extra: readonly number[]): Uint8Array {
  const out = new Uint8Array(a.length + extra.length);
  out.set(a, 0);
  out.set(extra, a.length);
  return out;
}

function remainderDiagnostics(warnings: readonly Diagnostic[]): Diagnostic[] {
  return warnings.filter((w) => REMAINDER_CODES.includes(w.code));
}

function expectOk(result: ReturnType<typeof parseDbf>): DbfTable | undefined {
  expect(result.ok).toBe(true);
  return result.ok ? result.value : undefined;
}

describe('P9 remainder handling', () => {
  it('reports the bytes after the last whole record as R6.8 requires', () => {
    // Guard against the generator never producing every tail kind.
    const kinds = new Set<string>();
    fc.assert(
      fc.property(
        arbBase.chain((file) => {
          const recordLength = file.expected.table.header.computed.recordLength;
          return arbTail(recordLength).map((tail) => ({ file, tail, recordLength }));
        }),
        ({ file, tail, recordLength }) => {
          kinds.add(tail.kind);
          const { headerLength } = file.expected.table.header.computed;
          const rowCount = file.expected.table.rows.length;
          const p = headerLength + rowCount * recordLength;
          // The writer emitted no marker, so the file ends at p.
          expect(file.dbf.length).toBe(p);

          const extra = tailBytes(tail);
          const input = concat(file.dbf, extra);
          const baseline = expectOk(parseDbf(file.dbf, file.memo));
          const table = expectOk(parseDbf(input, file.memo));

          // The remainder never changes the rows (R6.8, R7.1).
          expect(table?.rows).toEqual(baseline?.rows);
          expect(table?.rows.length).toBe(rowCount);
          expect(table?.header.computed.recordCount).toBe(rowCount);

          const result = parseDbf(input, file.memo);
          const found = remainderDiagnostics(result.warnings);
          // The baseline (no tail) ends at p, so it carries exactly one missing-marker warning.
          const baselineFound = remainderDiagnostics(parseDbf(file.dbf, file.memo).warnings);
          expect(baselineFound).toHaveLength(1);
          expect(baselineFound[0]?.code).toBe('DBF_EOF_MARKER_MISSING');
          expect(baselineFound[0]?.offset).toBe(p);
          expect(baselineFound[0]?.expected).not.toBe('');
          expect(baselineFound[0]?.found).not.toBe('');

          switch (tail.kind) {
            case 'none':
              // r = 0: the input ends at Record_End, so the marker is missing.
              expect(found).toEqual(baselineFound);
              expect(found).toHaveLength(1);
              expect(found[0]?.code).toBe('DBF_EOF_MARKER_MISSING');
              expect(found[0]?.offset).toBe(p);
              expect(found[0]?.expected).not.toBe('');
              expect(found[0]?.found).not.toBe('');
              break;
            case 'marker':
              expect(found.some((d) => d.code === 'DBF_EOF_MARKER_MISSING')).toBe(false);
              if (tail.junk.length === 0) {
                // R7.1: the marker alone raises nothing.
                expect(found).toEqual([]);
              } else {
                expect(found).toHaveLength(1);
                expect(found[0]?.code).toBe('DBF_TRAILING_BYTES');
                expect(found[0]?.offset).toBe(p + 1);
                expect(found[0]?.found).toBe(String(tail.junk.length));
              }
              break;
            case 'partial':
              expect(found.some((d) => d.code === 'DBF_EOF_MARKER_MISSING')).toBe(false);
              expect(found).toHaveLength(1);
              expect(found[0]?.code).toBe('DBF_RECORD_TRUNCATED');
              expect(found[0]?.offset).toBe(p);
              expect(found[0]?.expected).toBe(String(recordLength));
              expect(found[0]?.found).toBe(String(tail.bytes.length));
              break;
          }
        },
      ),
      { numRuns: 300 },
    );
    expect([...kinds].sort()).toEqual(['marker', 'none', 'partial']);
  });

  it('treats a generated EOF marker as no remainder (R7.1)', () => {
    fc.assert(
      fc.property(
        arbValidFileWith({ eofMarker: true }).filter((f) => f.spec.columns.length > 0),
        (file) => {
          expect(file.dbf[file.dbf.length - 1]).toBe(EOF);
          const result = parseDbf(file.dbf, file.memo);
          expect(result.ok).toBe(true);
          expect(remainderDiagnostics(result.warnings)).toEqual([]);
          if (result.ok) expect(result.value.rows.length).toBe(file.expected.table.rows.length);
        },
      ),
      { numRuns: 100 },
    );
  });
});
