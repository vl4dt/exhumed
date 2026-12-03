// Property 2: round-trip fidelity (design.md 9.3, testing.md invariant 2).
//
// Bytes come from the test writer, never from `src/`. The expected table travels with each
// generated spec (`ValidFile.expected`), so the comparison does not depend on the parser.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseDbf } from '../../src/dbf-parse.js';
import { arbValidFile, arbValidFileWith, type ValidFile } from '../arbitraries.js';

const MISMATCH_CODES = [
  'DBF_RECORD_COUNT_MISMATCH',
  'DBF_HEADER_LENGTH_MISMATCH',
  'DBF_RECORD_LENGTH_MISMATCH',
  'DBF_RECORD_TRUNCATED',
  'DBF_TRAILING_BYTES',
];

function parseFile(file: ValidFile) {
  return file.memo === undefined ? parseDbf(file.dbf) : parseDbf(file.dbf, file.memo);
}

/** Memo column indexes whose expected value is a string in some row. */
function hasMemoText(file: ValidFile): boolean {
  const cols = file.expected.table.columns;
  return file.expected.table.rows.some((row) =>
    row.values.some((v, i) => cols[i]?.sourceType === 'M' && typeof v === 'string'),
  );
}

describe('P2 round-trip fidelity', () => {
  /** **Validates: Requirements 4.1, 4.3, 4.5, 5.1, 5.2, 5.3, 5.6, 5.7, 5.9, 8.1, 8.2, 8.4, 10.4, 10.6, 10.7, 10.8, 10.9, 10.11, 10.12, 12.1 */
  it('parse(write(table)) returns the same columns, rows, and deleted flags', () => {
    fc.assert(
      fc.property(arbValidFile, (file) => {
        expect(file.problems).toEqual([]);
        const result = parseFile(file);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.value.columns).toEqual(file.expected.table.columns);
        expect(result.value.rows).toEqual(file.expected.table.rows);
        expect(result.value.version).toEqual(file.expected.table.version);
        expect(result.value.header).toEqual(file.expected.table.header);
      }),
      { numRuns: 500 },
    );
  });

  it('a clean write produces only the expected warning codes and no layout mismatch', () => {
    fc.assert(
      fc.property(arbValidFile, (file) => {
        const result = parseFile(file);
        const codes = result.warnings.map((w) => w.code);
        expect(codes).toEqual(file.expected.warningCodes);
        for (const code of MISMATCH_CODES) expect(codes).not.toContain(code);
      }),
      { numRuns: 500 },
    );
  });

  it('keeps null, 0, false, and "" distinct by type and value', () => {
    fc.assert(
      fc.property(arbValidFile, (file) => {
        const result = parseFile(file);
        if (!result.ok) return;
        file.expected.table.rows.forEach((row, r) => {
          row.values.forEach((expected, c) => {
            const actual = result.value.rows[r]?.values[c];
            if (typeof expected === 'number') expect(Object.is(actual, expected)).toBe(true);
            if (expected === null) expect(actual).toBeNull();
            // `Object.is`, not `===`: `-0` must never be returned. N/F (R5.3) and O/B (R4.7)
            // all normalize it to `0`, and generated values are never `-0`.
            if (Object.is(expected, 0)) expect(Object.is(actual, 0)).toBe(true);
            if (expected === '') expect(actual).toBe('');
            if (expected === false) expect(actual).toBe(false);
          });
        });
      }),
      { numRuns: 300 },
    );
  });

  it('keeps deleted rows in place with their values', () => {
    fc.assert(
      fc.property(arbValidFile, (file) => {
        const result = parseFile(file);
        if (!result.ok) return;
        expect(result.value.rows.map((r) => r.deleted)).toEqual(
          file.expected.table.rows.map((r) => r.deleted),
        );
      }),
      { numRuns: 300 },
    );
  });

  it('returns memo text from .dbt and .fpt sidecars, including zero-length blocks', () => {
    const memoFiles = arbValidFileWith({ maxColumns: 8 }).filter(
      (f) => f.memo !== undefined && f.spec.columns.some((c) => c.type === 'M'),
    );
    let sawText = false;
    fc.assert(
      fc.property(memoFiles, (file) => {
        const result = parseFile(file);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        file.expected.table.rows.forEach((row, r) => {
          row.values.forEach((expected, c) => {
            if (file.expected.table.columns[c]?.sourceType !== 'M') return;
            expect(result.value.rows[r]?.values[c]).toEqual(expected);
          });
        });
        if (hasMemoText(file)) sawText = true;
      }),
      { numRuns: 300 },
    );
    expect(sawText).toBe(true);
  });

  it('round-trips a table with no columns and reports DBF_NO_FIELDS', () => {
    fc.assert(
      fc.property(arbValidFileWith({ maxColumns: 0 }), (file) => {
        const result = parseFile(file);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.value.rows).toEqual(file.expected.table.rows);
        // A zero-column file cannot carry a marker, so it also ends at Record_End.
        expect(result.warnings.map((w) => w.code)).toEqual([
          'DBF_NO_FIELDS',
          'DBF_EOF_MARKER_MISSING',
        ]);
      }),
      { numRuns: 50 },
    );
  });
});
