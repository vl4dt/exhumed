// Feature: eof-marker-and-offset-wording, Property 1: A removed marker is reported at its offset.
//
// A valid file written with its EOF marker and at least one column is parsed whole and with its
// last byte (the 0x1A) removed. The whole file raises no DBF_EOF_MARKER_MISSING. The cut file
// raises exactly one, at offset length - 1, with non-empty `expected` and `found`, and returns
// the same rows. Codes are compared as plain strings so this file typechecks before the code is
// registered in codes.ts.

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseDbf } from '../../src/dbf-parse.js';
import type { Diagnostic } from '../../src/result.js';
import { arbValidFileWith } from '../arbitraries.js';

const MISSING_MARKER: string = 'DBF_EOF_MARKER_MISSING';

function missingMarker(warnings: readonly Diagnostic[]): Diagnostic[] {
  return warnings.filter((w) => (w.code as string) === MISSING_MARKER);
}

describe('Property 1: a removed marker is reported at its offset', () => {
  it('reports a file whose trailing 0x1A was cut off, and only that file', () => {
    fc.assert(
      fc.property(
        arbValidFileWith({ eofMarker: true }).filter((f) => f.spec.columns.length > 0),
        (file) => {
          expect(file.dbf[file.dbf.length - 1]).toBe(0x1a);
          const before = file.dbf.slice();

          const full = parseDbf(file.dbf, file.memo);
          expect(full.ok).toBe(true);
          expect(missingMarker(full.warnings)).toEqual([]);

          const cut = parseDbf(file.dbf.slice(0, -1), file.memo);
          expect(cut.ok).toBe(true);
          const found = missingMarker(cut.warnings);
          expect(found).toHaveLength(1);
          expect(found[0]?.offset).toBe(file.dbf.length - 1);
          expect(found[0]?.expected.length).toBeGreaterThan(0);
          expect(found[0]?.found.length).toBeGreaterThan(0);
          if (full.ok && cut.ok) expect(cut.value.rows).toEqual(full.value.rows);

          // The input is not mutated.
          expect(file.dbf).toEqual(before);
        },
      ),
      { numRuns: 200 },
    );
  });
});
