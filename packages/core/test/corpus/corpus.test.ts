// Corpus runner (task 17.3).
//
// Every corpus entry goes through the P3 bounds assertions and the P1 cut sweep. Entries are
// hex JSON modules, see README.md in this directory for the format and for why they are not
// `.bin` files. Add an entry by creating `<name>.hex.json` and listing it in `entries` below.
import { describe, expect, it } from 'vitest';
import { CODES, isDiagnosticCode } from '../../src/codes.js';
import type { DbfTable } from '../../src/dbf/types.js';
import { parseDbf } from '../../src/dbf-parse.js';
import type { Diagnostic, ParseResult } from '../../src/result.js';
import count from './count-0xffffffff.hex.json';
import descriptorLength from './descriptor-length-65535.hex.json';
import headerLength0 from './header-length-0.hex.json';
import headerLength65535 from './header-length-65535.hex.json';
import memoBlockSize0 from './memo-block-size-0.hex.json';
import missingTerminator from './missing-terminator.hex.json';
import recordLength0 from './record-length-0.hex.json';

interface CorpusEntry {
  note: string;
  dbf: string;
  memo?: string;
}

const entries: ReadonlyArray<readonly [string, CorpusEntry]> = [
  ['count-0xffffffff', count],
  ['descriptor-length-65535', descriptorLength],
  ['header-length-0', headerLength0],
  ['header-length-65535', headerLength65535],
  ['memo-block-size-0', memoBlockSize0],
  ['missing-terminator', missingTerminator],
  ['record-length-0', recordLength0],
];

function fromHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function checkDiagnostic(d: Diagnostic, dbfLength: number, memoLength: number): void {
  expect(isDiagnosticCode(d.code)).toBe(true);
  expect(d.code).not.toBe('DBF_INTERNAL_ERROR');
  expect(typeof d.message).toBe('string');
  expect(typeof d.expected).toBe('string');
  expect(typeof d.found).toBe('string');
  expect(Number.isInteger(d.offset)).toBe(true);
  const bound =
    isDiagnosticCode(d.code) && CODES[d.code].buffer === 'memo' ? memoLength : dbfLength;
  expect(d.offset).toBeGreaterThanOrEqual(0);
  expect(d.offset).toBeLessThanOrEqual(bound);
}

/** Parses without throwing, checks well-formedness, diagnostic offsets, and input immutability. */
function parseChecked(dbf: Uint8Array, memo: Uint8Array | undefined): ParseResult<DbfTable> {
  const dbfCopy = dbf.slice();
  const memoCopy = memo?.slice();
  const result = parseDbf(dbf, memo);
  expect(sameBytes(dbf, dbfCopy)).toBe(true);
  if (memo !== undefined && memoCopy !== undefined) expect(sameBytes(memo, memoCopy)).toBe(true);
  const memoLength = memo === undefined ? 0 : memo.length;
  expect(Array.isArray(result.warnings)).toBe(true);
  for (const w of result.warnings) checkDiagnostic(w, dbf.length, memoLength);
  if (result.ok) {
    const { computed } = result.value.header;
    expect(result.value.rows.length).toBe(computed.recordCount);
    expect(computed.recordLength).toBeGreaterThanOrEqual(1);
    expect(result.value.rows.length).toBeLessThanOrEqual(
      Math.floor(dbf.length / computed.recordLength),
    );
    for (const row of result.value.rows) {
      expect(row.values.length).toBe(result.value.columns.length);
    }
  } else {
    checkDiagnostic(result.error, dbf.length, memoLength);
    expect(CODES[result.error.code as keyof typeof CODES].severity).toBe('error');
  }
  return result;
}

describe('corpus', () => {
  it('lists every hostile-field category from the task', () => {
    expect(entries.map(([name]) => name)).toEqual([
      'count-0xffffffff',
      'descriptor-length-65535',
      'header-length-0',
      'header-length-65535',
      'memo-block-size-0',
      'missing-terminator',
      'record-length-0',
    ]);
  });

  describe.each(entries)('%s', (_name, entry) => {
    const dbf = fromHex(entry.dbf);
    const memo = entry.memo === undefined ? undefined : fromHex(entry.memo);

    it('has a one-line note and small synthetic bytes', () => {
      expect(entry.note.length).toBeGreaterThan(0);
      expect(entry.note).not.toContain('\n');
      expect(dbf.length).toBeLessThan(256);
    });

    it('P3: bounds safety and idempotence', () => {
      const first = parseChecked(dbf, memo);
      const second = parseChecked(dbf, memo);
      expect(second).toEqual(first);
    });

    it('P1: every cut point is safe and agrees with the full parse', () => {
      const full = parseChecked(dbf, memo);
      for (let n = 0; n <= dbf.length; n++) {
        const result = parseChecked(dbf.slice(0, n), memo);
        if (full.ok && result.ok) {
          const fullRows = full.value.rows;
          expect(result.value.rows.length).toBeLessThanOrEqual(fullRows.length);
          result.value.rows.forEach((row, i) => {
            expect(row).toEqual(fullRows[i]);
          });
        }
      }
    });
  });
});
