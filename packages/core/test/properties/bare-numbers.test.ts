import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseDbf } from '../../src/dbf-parse.js';
import type { Diagnostic } from '../../src/index.js';
import { makeSource } from '../../src/bytes/source.js';
import { sliceBytes } from '../../src/bytes/read.js';
import {
  arbDamagedFile,
  arbHeaderPlusBody,
  arbHostileHeader,
  arbMemoDamage,
  arbRandomBytes,
} from '../arbitraries.js';

// A count appended with a unit ("32 bytes", "1 byte") is the old format. R2.1 and R6.4 specify
// bare decimal numbers. Fixed text such as "32-byte field descriptor" is not a count.
const UNIT_SUFFIX = /\d+ bytes?\b/;

function unitSuffixed(diags: Diagnostic[]): Diagnostic[] {
  return diags.filter((d) => UNIT_SUFFIX.test(d.expected) || UNIT_SUFFIX.test(d.found));
}

function allDiagnostics(result: ReturnType<typeof parseDbf>): Diagnostic[] {
  return result.ok ? result.warnings : [result.error, ...result.warnings];
}

describe('expected and found carry bare decimal counts (R2.1, R6.4)', () => {
  it('a short header reports expected 32 and found the input length', () => {
    for (const n of [0, 1, 2, 31]) {
      const r = parseDbf(new Uint8Array(n));
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.error.expected).toBe('32');
        expect(r.error.found).toBe(String(n));
      }
    }
  });

  it('a failed bounds-checked read reports bare numbers', () => {
    const d = sliceBytes(makeSource(new Uint8Array(5)), 2, 10, 'DBF_HEADER_TRUNCATED');
    expect(d.ok).toBe(false);
    if (!d.ok) {
      expect(d.diagnostic.expected).toBe('10');
      expect(d.diagnostic.found).toBe('3');
    }
  });

  it('no diagnostic from arbitrary, header-plus-body, hostile, or damaged input uses a unit suffix', () => {
    fc.assert(
      fc.property(arbRandomBytes, (bytes) => {
        expect(unitSuffixed(allDiagnostics(parseDbf(bytes)))).toEqual([]);
      }),
    );
    fc.assert(
      fc.property(arbHeaderPlusBody, (bytes) => {
        expect(unitSuffixed(allDiagnostics(parseDbf(bytes)))).toEqual([]);
      }),
    );
    fc.assert(
      fc.property(arbHostileHeader, (h) => {
        expect(unitSuffixed(allDiagnostics(parseDbf(h.bytes)))).toEqual([]);
      }),
    );
    fc.assert(
      fc.property(arbDamagedFile, (f) => {
        expect(unitSuffixed(allDiagnostics(parseDbf(f.dbf, f.memo)))).toEqual([]);
      }),
    );
    fc.assert(
      fc.property(arbMemoDamage, (f) => {
        expect(unitSuffixed(allDiagnostics(parseDbf(f.dbf, f.memo)))).toEqual([]);
      }),
    );
  });
});
