import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CODES, isDiagnosticCode } from '../../src/codes.js';
import { parseDbf } from '../../src/dbf-parse.js';
import type { Diagnostic, ParseResult } from '../../src/result.js';
import type { DbfTable } from '../../src/dbf/types.js';
import {
  arbDamagedFile,
  arbHeaderPlusBody,
  arbHostileHeader,
  arbMemoDamage,
  arbRandomBytes,
  sameBytes,
} from '../arbitraries.js';

/**
 * Property 3: Bounds safety.
 * **Validates: Requirements 8.4, 10.13, 10.14, 11.4, 11.8, 11.9**
 *
 * Buffer rule for `Diagnostic.offset`: the buffer named by `CODES[code].buffer` bounds it.
 * `MEMO_CODEPAGE_UNMAPPABLE_BYTE` offsets refer to the memo; `DBF_CODEPAGE_UNMAPPABLE_BYTE`
 * offsets refer to the dbf. When no memo is supplied, the memo length is 0.
 */

function checkDiagnostic(d: Diagnostic, dbfLength: number, memoLength: number): void {
  expect(isDiagnosticCode(d.code)).toBe(true);
  expect(typeof d.message).toBe('string');
  expect(typeof d.expected).toBe('string');
  expect(typeof d.found).toBe('string');
  expect(Number.isInteger(d.offset)).toBe(true);
  const bound =
    isDiagnosticCode(d.code) && CODES[d.code].buffer === 'memo' ? memoLength : dbfLength;
  expect(d.offset).toBeGreaterThanOrEqual(0);
  expect(d.offset).toBeLessThanOrEqual(bound);
}

function checkTable(table: DbfTable, dbfLength: number): void {
  const { computed } = table.header;
  expect(Array.isArray(table.columns)).toBe(true);
  expect(Array.isArray(table.rows)).toBe(true);
  expect(table.rows.length).toBe(computed.recordCount);
  expect(computed.recordLength).toBeGreaterThanOrEqual(1);
  expect(table.rows.length).toBeLessThanOrEqual(Math.floor(dbfLength / computed.recordLength));
  for (const row of table.rows) {
    expect(typeof row.deleted).toBe('boolean');
    expect(row.values.length).toBe(table.columns.length);
  }
}

function checkResult(
  result: ParseResult<DbfTable>,
  dbf: Uint8Array,
  memo: Uint8Array | undefined,
): void {
  const memoLength = memo === undefined ? 0 : memo.length;
  expect(typeof result.ok).toBe('boolean');
  expect(Array.isArray(result.warnings)).toBe(true);
  for (const w of result.warnings) {
    checkDiagnostic(w, dbf.length, memoLength);
    expect(w.code).not.toBe('DBF_INTERNAL_ERROR');
  }
  if (result.ok) {
    checkTable(result.value, dbf.length);
  } else {
    checkDiagnostic(result.error, dbf.length, memoLength);
    expect(result.error.code).not.toBe('DBF_INTERNAL_ERROR');
    expect(CODES[result.error.code as keyof typeof CODES].severity).toBe('error');
  }
}

/** Parses, checks the result, and checks that the inputs were not modified. */
function parseChecked(dbf: Uint8Array, memo?: Uint8Array): ParseResult<DbfTable> {
  const dbfCopy = dbf.slice();
  const memoCopy = memo?.slice();
  const result = parseDbf(dbf, memo);
  expect(sameBytes(dbf, dbfCopy)).toBe(true);
  if (memo !== undefined && memoCopy !== undefined) expect(sameBytes(memo, memoCopy)).toBe(true);
  checkResult(result, dbf, memo);
  return result;
}

describe('P3 bounds safety', () => {
  it('arbitrary bytes', () => {
    fc.assert(
      fc.property(arbRandomBytes, (bytes) => {
        parseChecked(bytes);
      }),
    );
  });

  it('arbitrary bytes with an arbitrary memo sidecar', () => {
    fc.assert(
      fc.property(arbRandomBytes, arbRandomBytes, (bytes, memo) => {
        parseChecked(bytes, memo);
      }),
    );
  });

  it('valid header plus random body, with and without a random memo', () => {
    fc.assert(
      fc.property(
        arbHeaderPlusBody,
        fc.option(arbRandomBytes, { nil: undefined }),
        (bytes, memo) => {
          parseChecked(bytes, memo);
        },
      ),
    );
  });

  it('hostile header fields (count 0xFFFFFFFF, lengths 0 or 65535, descriptor length)', () => {
    fc.assert(
      fc.property(
        arbHostileHeader,
        fc.option(arbRandomBytes, { nil: undefined }),
        (hostile, memo) => {
          const result = parseChecked(hostile.bytes, memo);
          if (result.ok) {
            expect(result.value.header.declared.recordCount).toBe(hostile.recordCount);
            expect(result.value.header.declared.headerLength).toBe(hostile.headerLength);
            expect(result.value.header.declared.recordLength).toBe(hostile.recordLength);
          }
        },
      ),
    );
  });

  it('declared record count 0xFFFFFFFF returns', () => {
    fc.assert(
      fc.property(
        arbHostileHeader.filter((h) => h.recordCount === 0xffffffff),
        (hostile) => {
          const result = parseChecked(hostile.bytes);
          if (result.ok) {
            expect(result.value.header.declared.recordCount).toBe(0xffffffff);
            expect(result.value.rows.length).toBeLessThanOrEqual(hostile.bytes.length);
          }
        },
      ),
    );
  });

  it('damaged valid files, with their damaged memo', () => {
    fc.assert(
      fc.property(arbDamagedFile, (file) => {
        parseChecked(file.dbf, file.memo);
      }),
    );
  });

  it('damaged memo sidecars', () => {
    fc.assert(
      fc.property(arbMemoDamage, (file) => {
        parseChecked(file.dbf, file.memo);
      }),
    );
  });

  it('damaged dbf against an unrelated memo buffer', () => {
    fc.assert(
      fc.property(arbDamagedFile, arbRandomBytes, (file, memo) => {
        parseChecked(file.dbf, memo);
      }),
    );
  });
});

it('bounds checker rejects an out-of-range offset (self-check)', () => {
  const bad: Diagnostic = {
    code: 'MEMO_FILE_UNUSED',
    message: 'm',
    offset: 5,
    expected: 'e',
    found: 'f',
  };
  expect(() => checkDiagnostic(bad, 100, 4)).toThrow();
  expect(() => checkDiagnostic({ ...bad, code: 'DBF_NO_FIELDS' }, 100, 4)).not.toThrow();
});
