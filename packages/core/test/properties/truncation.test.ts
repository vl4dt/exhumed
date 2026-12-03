// Property 1: truncation safety (design.md P1, testing.md invariant 1).
//
// For any valid file and any cut point n in [0, length]: parsing bytes.slice(0, n) does not
// throw, returns a well-formed ParseResult, and every row returned equals the matching row of
// the full parse. Below the header-plus-descriptors length the result is an error with
// DBF_HEADER_TRUNCATED or DBF_FIELD_DESCRIPTORS_UNTERMINATED.

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CODES, isDiagnosticCode } from '../../src/codes.js';
import { parseDbf } from '../../src/dbf-parse.js';
import type { Diagnostic, ParseResult } from '../../src/result.js';
import type { DbfTable } from '../../src/dbf/types.js';
import { arbValidFile, arbValidFileWith, scanDescriptors } from '../arbitraries.js';

function isDiagnostic(d: unknown, dbfLength: number, memoLength: number): string | null {
  if (typeof d !== 'object' || d === null) return 'diagnostic is not an object';
  const x = d as Record<string, unknown>;
  if (typeof x['code'] !== 'string' || !isDiagnosticCode(x['code'])) {
    return `unregistered code ${String(x['code'])}`;
  }
  if (x['code'] === 'DBF_INTERNAL_ERROR') return 'internal error was reported';
  if (typeof x['message'] !== 'string') return 'message is not a string';
  if (typeof x['expected'] !== 'string') return 'expected is not a string';
  if (typeof x['found'] !== 'string') return 'found is not a string';
  const offset = x['offset'];
  if (typeof offset !== 'number' || !Number.isInteger(offset)) return 'offset is not an integer';
  const limit = CODES[x['code']].buffer === 'memo' ? memoLength : dbfLength;
  if (offset < 0 || offset > limit) return `offset ${offset} outside [0, ${limit}]`;
  return null;
}

/** Returns a description of the first well-formedness failure, or null. */
function malformed(
  result: ParseResult<DbfTable>,
  dbfLength: number,
  memoLength: number,
): string | null {
  if (typeof result !== 'object' || result === null) return 'result is not an object';
  if (!Array.isArray(result.warnings)) return 'warnings is not an array';
  for (const w of result.warnings) {
    const problem = isDiagnostic(w, dbfLength, memoLength);
    if (problem !== null) return problem;
  }
  if (result.ok) {
    if (typeof result.value !== 'object' || result.value === null) return 'value missing';
    if (!Array.isArray(result.value.rows)) return 'rows missing';
    if (!Array.isArray(result.value.columns)) return 'columns missing';
    return null;
  }
  return isDiagnostic(result.error, dbfLength, memoLength);
}

/** Collects the first failure for a file and every cut point. Null means the property holds. */
function checkAllCuts(dbf: Uint8Array, memo: Uint8Array | undefined): string | null {
  const memoLength = memo === undefined ? 0 : memo.length;
  const full = parseDbf(dbf, memo);
  const fullProblem = malformed(full, dbf.length, memoLength);
  if (fullProblem !== null) return `full parse: ${fullProblem}`;
  if (!full.ok) return `full parse of a valid file failed with ${full.error.code}`;

  // The terminator offset locates the end of the descriptor block (R3.2).
  const { terminator } = scanDescriptors(dbf);
  if (terminator < 0) return 'generated file has no descriptor terminator';
  const { headerLength, recordLength } = full.value.header.computed;

  for (let n = 0; n <= dbf.length; n++) {
    const cut = dbf.slice(0, n);
    let result: ParseResult<DbfTable>;
    try {
      result = parseDbf(cut, memo);
    } catch (e: unknown) {
      return `cut ${n}: threw ${e instanceof Error ? e.message : String(e)}`;
    }
    const problem = malformed(result, n, memoLength);
    if (problem !== null) return `cut ${n}: ${problem}`;

    if (n < 32) {
      if (result.ok || result.error.code !== 'DBF_HEADER_TRUNCATED') {
        return `cut ${n}: expected DBF_HEADER_TRUNCATED`;
      }
      continue;
    }
    if (n <= terminator) {
      if (result.ok || result.error.code !== 'DBF_FIELD_DESCRIPTORS_UNTERMINATED') {
        return `cut ${n}: expected DBF_FIELD_DESCRIPTORS_UNTERMINATED`;
      }
      continue;
    }
    if (!result.ok) return `cut ${n}: unexpected error ${result.error.code}`;

    const rows = result.value.rows;
    if (rows.length > full.value.rows.length) return `cut ${n}: more rows than the full parse`;
    const supported =
      n < headerLength
        ? 0
        : Math.min(full.value.rows.length, Math.floor((n - headerLength) / recordLength));
    if (rows.length !== supported) {
      return `cut ${n}: ${rows.length} rows, buffer supports ${supported}`;
    }
    for (let i = 0; i < rows.length; i++) {
      if (JSON.stringify(rows[i]) !== JSON.stringify(full.value.rows[i])) {
        return `cut ${n}: row ${i} differs from the full parse`;
      }
    }
    // Columns come from the descriptors, which are complete at this cut.
    if (JSON.stringify(result.value.columns) !== JSON.stringify(full.value.columns)) {
      return `cut ${n}: columns differ from the full parse`;
    }
  }
  return null;
}

describe('P1 truncation safety', () => {
  it('every cut of a valid file is safe and a prefix of the full parse', () => {
    fc.assert(
      fc.property(arbValidFile, (file) => {
        expect(file.problems).toEqual([]);
        expect(checkAllCuts(file.dbf, file.memo)).toBeNull();
      }),
      { numRuns: 200 },
    );
  });

  it('holds for Visual FoxPro files (backlink, null flags, 4-byte memo pointers)', () => {
    fc.assert(
      fc.property(arbValidFileWith({ families: ['VFP'] }), (file) => {
        expect(checkAllCuts(file.dbf, file.memo)).toBeNull();
      }),
      { numRuns: 150 },
    );
  });

  it('holds when the memo sidecar is absent', () => {
    fc.assert(
      fc.property(arbValidFile, (file) => {
        expect(checkAllCuts(file.dbf, undefined)).toBeNull();
      }),
      { numRuns: 100 },
    );
  });

  it('reports the cut-point offsets inside the cut buffer', () => {
    fc.assert(
      fc.property(arbValidFile, fc.nat(), (file, k) => {
        const n = k % (file.dbf.length + 1);
        const result = parseDbf(file.dbf.slice(0, n), file.memo);
        const diagnostics: Diagnostic[] = [
          ...result.warnings,
          ...(result.ok ? [] : [result.error]),
        ];
        for (const d of diagnostics) {
          if (CODES[d.code as keyof typeof CODES]?.buffer === 'dbf') {
            expect(d.offset).toBeLessThanOrEqual(n);
          }
        }
      }),
      { numRuns: 200 },
    );
  });
});
