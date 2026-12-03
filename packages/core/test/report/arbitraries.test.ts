import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  arbGenericColumn,
  arbGenericTable,
  arbGenericValue,
  arbHostileDiagnostic,
  arbHostileText,
  arbInconsistentParseResult,
  arbSafeAlphabetString,
  containsBannedTerm,
} from './arbitraries.js';

describe('report arbitraries yield values', () => {
  const arbitraries: Record<string, fc.Arbitrary<unknown>> = {
    arbGenericValue: arbGenericValue(),
    arbGenericColumn: arbGenericColumn(),
    arbGenericTable: arbGenericTable(),
    arbHostileDiagnostic,
    arbSafeAlphabetString,
    arbHostileText,
    arbInconsistentParseResult,
  };

  for (const [name, arb] of Object.entries(arbitraries)) {
    it(`${name} produces samples`, () => {
      expect(fc.sample(arb, 25)).toHaveLength(25);
    });
  }

  it('arbGenericTable aligns values, deleted flags and columns', () => {
    fc.assert(
      fc.property(arbGenericTable(), (table) => {
        for (const column of table.columns) {
          expect(column.values.length).toBe(table.deleted.length);
        }
        if (!table.hasDeletionConcept) expect(table.deleted.every((d) => !d)).toBe(true);
      }),
      { numRuns: 100 },
    );
  });

  it('arbSafeAlphabetString has no exclamation mark, banned term or non-printable character', () => {
    fc.assert(
      fc.property(arbSafeAlphabetString, (s) => {
        expect(s.includes('!')).toBe(false);
        expect(containsBannedTerm(s)).toBe(false);
        expect(/^[\x20-\x7e]*$/.test(s)).toBe(true);
      }),
      { numRuns: 100 },
    );
  });

  it('arbHostileText reaches controls, lone surrogates and U+FFFD', () => {
    const samples = fc.sample(arbHostileText, 500).join('');
    expect(/[\x00-\x1f]/.test(samples)).toBe(true);
    expect(/[\x80-\x9f]/.test(samples)).toBe(true);
    expect(/[\ud800-\udbff](?![\udc00-\udfff])/.test(samples)).toBe(true);
    expect(samples.includes('\ufffd')).toBe(true);
  });

  it('arbInconsistentParseResult always has a header count or row width that disagrees', () => {
    fc.assert(
      fc.property(arbInconsistentParseResult, (result) => {
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const { header, columns, rows } = result.value;
        const countsDisagree =
          header.declared.recordCount !== rows.length ||
          header.computed.recordCount !== rows.length;
        const widthDisagrees = rows.some((r) => r.values.length !== columns.length);
        expect(countsDisagree || widthDisagrees).toBe(true);
      }),
      { numRuns: 100 },
    );
  });
});
