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
  arbValidFile,
} from '../arbitraries.js';

/**
 * Property 6: Null discipline.
 * **Validates: Requirements 3.9, 5.2, 5.4, 5.6, 5.8, 5.9, 10.1, 10.4, 10.5, 10.13, 12.1, 12.2**
 *
 * For every `null` in `rows[].values`:
 * - Empty-form source (padding-only `N`/`F`, `L` of `?`/space/NUL, blank `D`, empty `T`/`@`,
 *   blank or zero memo pointer, or a set `_NullFlags` bit): no dbf-buffer diagnostic has an
 *   offset inside the field's bytes.
 * - Any other source: a dbf-buffer diagnostic has an offset inside the field's bytes, or the
 *   null is a memo value covered by `MEMO_FILE_MISSING`, a column-level memo header diagnostic,
 *   or a per-value memo diagnostic (memo offsets lie in the memo buffer, so they cannot be
 *   located in the field; they are matched by count).
 *
 * The layout used to locate fields is derived below from the bytes alone, following
 * requirements R1, R3, R6 only. Nothing under `src/` is imported except the entry point, the
 * code registry and public types.
 */

// ---- Independent layout derivation -----------------------------------------------------------

type Kind = 'NUMERIC' | 'LOGICAL' | 'DATE' | 'DATETIME' | 'MEMO' | 'OTHER';

interface DerivedColumn {
  typeChar: string;
  length: number;
  /** Absolute offset of the field in record 0. */
  firstOffset: number;
  recordOffset: number;
  kind: Kind;
  /** Bit index in `_NullFlags`, or null. */
  nullBit: number | null;
}

interface DerivedLayout {
  vfp: boolean;
  headerLength: number;
  recordLength: number;
  recordCount: number;
  columns: DerivedColumn[];
  nullFlags: { recordOffset: number; length: number } | null;
  memoColumns: number;
}

function u16le(b: Uint8Array, at: number): number {
  return (b[at] ?? 0) + 256 * (b[at + 1] ?? 0);
}

function ascii(b: Uint8Array, from: number, to: number): string {
  let s = '';
  for (let i = from; i < to; i++) s += String.fromCharCode(b[i] ?? 0);
  return s;
}

function kindOf(typeChar: string, length: number, vfp: boolean): Kind {
  switch (typeChar) {
    case 'N':
    case 'F':
      return length > 0 ? 'NUMERIC' : 'OTHER';
    case 'L':
      return length === 1 ? 'LOGICAL' : 'OTHER';
    case 'D':
      return length === 8 ? 'DATE' : 'OTHER';
    case 'T':
    case '@':
      return length === 8 ? 'DATETIME' : 'OTHER';
    case 'M':
      return length > 0 ? 'MEMO' : 'OTHER';
    case 'B':
      return !vfp && length > 0 ? 'MEMO' : 'OTHER';
    default:
      return 'OTHER';
  }
}

/** Returns null when the input has no usable header or descriptor block. */
function deriveLayout(bytes: Uint8Array): DerivedLayout | null {
  if (bytes.length < 32) return null;
  const version = bytes[0] ?? 0;
  const vfp = version === 0x30 || version === 0x31 || version === 0x32;
  const declaredHeaderLength = u16le(bytes, 8);
  const declaredRecordLength = u16le(bytes, 10);

  interface Raw {
    typeChar: string;
    name: string;
    b16: number;
    b17: number;
    flags: number;
  }
  const raws: Raw[] = [];
  let p = 32;
  let terminator = -1;
  while (p < bytes.length) {
    if (bytes[p] === 0x0d) {
      terminator = p;
      break;
    }
    if (p + 32 > bytes.length) return null;
    let nameEnd = p;
    while (nameEnd < p + 11 && bytes[nameEnd] !== 0) nameEnd++;
    raws.push({
      typeChar: String.fromCharCode(bytes[p + 11] ?? 0),
      name: ascii(bytes, p, nameEnd),
      b16: bytes[p + 16] ?? 0,
      b17: bytes[p + 17] ?? 0,
      flags: bytes[p + 18] ?? 0,
    });
    p += 32;
  }
  if (terminator < 0) return null;

  // R3.4: plain versus extended widths for C descriptors with a non-zero byte 17.
  const clipper = (r: Raw): boolean => r.typeChar === 'C' && r.b17 !== 0;
  const plain = 1 + raws.reduce((n, r) => n + r.b16, 0);
  const extended = 1 + raws.reduce((n, r) => n + r.b16 + (clipper(r) ? 256 * r.b17 : 0), 0);
  const usePlain = declaredRecordLength === plain && declaredRecordLength !== extended;

  // R6.1: header length. R6.2: record length. R6.3: record count.
  const headerLength =
    vfp && declaredHeaderLength !== terminator + 1 ? terminator + 1 + 263 : terminator + 1;

  let recordOffset = 1;
  const visible: (DerivedColumn & { flags: number })[] = [];
  let nullFlags: DerivedLayout['nullFlags'] = null;
  for (const r of raws) {
    const length = clipper(r) && !usePlain ? r.b16 + 256 * r.b17 : r.b16;
    if (vfp && nullFlags === null && r.name === '_NullFlags') {
      nullFlags = { recordOffset, length };
    } else {
      visible.push({
        typeChar: r.typeChar,
        length,
        recordOffset,
        firstOffset: headerLength + recordOffset,
        kind: kindOf(r.typeChar, length, vfp),
        nullBit: null,
        flags: r.flags,
      });
    }
    recordOffset += length;
  }
  const recordLength = recordOffset;
  const recordCount =
    headerLength > bytes.length ? 0 : Math.floor((bytes.length - headerLength) / recordLength);

  // R3.9, R3.10: bit k belongs to the k-th column with flag 0x02, unless V, Q or W is present.
  const unreliable = visible.some((c) => 'VQW'.includes(c.typeChar));
  if (vfp && nullFlags !== null && !unreliable) {
    let bit = 0;
    for (const c of visible) {
      if ((c.flags & 0x02) === 0) continue;
      if (bit < nullFlags.length * 8) c.nullBit = bit;
      bit++;
    }
  }

  return {
    vfp,
    headerLength,
    recordLength,
    recordCount,
    columns: visible,
    nullFlags,
    memoColumns: visible.filter((c) => c.kind === 'MEMO').length,
  };
}

// ---- Source-form classification --------------------------------------------------------------

function allEqual(b: Uint8Array, value: number): boolean {
  return b.length > 0 && b.every((x) => x === value);
}

function isPad(x: number): boolean {
  return x === 0x20 || x === 0x00;
}

/** Bytes of the pointer with padding removed from both ends. */
function trimmedPointer(field: Uint8Array): Uint8Array {
  let s = 0;
  let e = field.length;
  while (s < e && isPad(field[s] ?? 0)) s++;
  while (e > s && isPad(field[e - 1] ?? 0)) e--;
  return field.subarray(s, e);
}

function binaryPointer(layout: DerivedLayout, col: DerivedColumn): boolean {
  return layout.vfp && col.length === 4;
}

/** True when the field bytes are the empty form of their type (R4.3, R5.2, R5.6, R5.9, R10.4). */
function isEmptyForm(layout: DerivedLayout, col: DerivedColumn, field: Uint8Array): boolean {
  switch (col.kind) {
    case 'NUMERIC':
      return field.every(isPad);
    case 'LOGICAL': {
      const b = field[0];
      return b === 0x3f || b === 0x20 || b === 0x00;
    }
    case 'DATE':
      return allEqual(field, 0x20) || allEqual(field, 0x00) || allEqual(field, 0x30);
    case 'DATETIME':
      return allEqual(field, 0x20) || allEqual(field, 0x00);
    case 'MEMO':
      if (binaryPointer(layout, col)) return allEqual(field, 0x00);
      return trimmedPointer(field).every((x) => x === 0x30);
    case 'OTHER':
      return false;
  }
}

/** True when the pointer is ASCII text containing a non-digit (R10.5). */
function isInvalidPointer(layout: DerivedLayout, col: DerivedColumn, field: Uint8Array): boolean {
  if (col.kind !== 'MEMO' || binaryPointer(layout, col)) return false;
  return trimmedPointer(field).some((x) => x < 0x30 || x > 0x39);
}

// ---- The property ----------------------------------------------------------------------------

const PER_VALUE_MEMO_CODES: ReadonlySet<string> = new Set([
  'MEMO_POINTER_OUT_OF_RANGE',
  'MEMO_BLOCK_TRUNCATED',
  'MEMO_LENGTH_INVALID',
]);
const COLUMN_LEVEL_MEMO_CODES: ReadonlySet<string> = new Set([
  'MEMO_HEADER_TRUNCATED',
  'MEMO_BLOCK_SIZE_INVALID',
]);

function inDbfBuffer(d: Diagnostic): boolean {
  return isDiagnosticCode(d.code) && CODES[d.code].buffer === 'dbf';
}

function countCodes(warnings: readonly Diagnostic[], codes: ReadonlySet<string> | string): number {
  const set = typeof codes === 'string' ? new Set([codes]) : codes;
  return warnings.filter((w) => set.has(w.code)).length;
}

/** Asserts the null-discipline property for one parse. */
function checkNullDiscipline(
  dbf: Uint8Array,
  memo: Uint8Array | undefined,
  result: ParseResult<DbfTable>,
): void {
  const layout = deriveLayout(dbf);
  expect(result.ok).toBe(layout !== null);
  if (!result.ok || layout === null) return;

  const table = result.value;
  expect(table.rows.length).toBe(layout.recordCount);
  expect(table.columns.length).toBe(layout.columns.length);

  const dbfDiagnostics = result.warnings.filter(inDbfBuffer);
  const hasDiagnosticIn = (lo: number, hi: number): boolean =>
    dbfDiagnostics.some((d) => d.offset >= lo && d.offset < hi);

  let memoNullsNeedingMemoDiagnostic = 0;
  let memoNullsNeedingMissingFile = 0;

  table.rows.forEach((row, r) => {
    expect(row.values.length).toBe(layout.columns.length);
    const recordStart = layout.headerLength + r * layout.recordLength;
    layout.columns.forEach((col, c) => {
      const lo = recordStart + col.recordOffset;
      const hi = lo + col.length;
      const field = dbf.subarray(lo, hi);
      const value = row.values[c];

      let flagged = false;
      if (col.nullBit !== null && layout.nullFlags !== null) {
        const flagByte = dbf[recordStart + layout.nullFlags.recordOffset + (col.nullBit >> 3)] ?? 0;
        flagged = (flagByte & (1 << (col.nullBit & 7))) !== 0;
      }
      const empty = flagged || isEmptyForm(layout, col, field);

      if (empty) {
        // R3.9, R5.2, R5.6, R5.9, R10.4: an empty form reads as null.
        expect(value).toBeNull();
      }
      if (value !== null) return;

      if (empty) {
        // R12.2 converse: an empty source raises nothing at its bytes or its pointer.
        expect(hasDiagnosticIn(lo, hi)).toBe(false);
        return;
      }

      // A null from a non-empty source must be explained (R5.4, R5.8, R10.5, R10.13, R12.1).
      if (hasDiagnosticIn(lo, hi)) return;
      if (col.kind === 'MEMO') {
        // R10.1: with no memo file the pointer is never read, and MEMO_FILE_MISSING explains
        // the null. With a memo file, a malformed pointer must be reported at its own bytes
        // (checked above by hasDiagnosticIn); a well-formed one needs a memo diagnostic.
        if (memo === undefined) {
          memoNullsNeedingMissingFile++;
          return;
        }
        if (!isInvalidPointer(layout, col, field)) {
          memoNullsNeedingMemoDiagnostic++;
          return;
        }
      }
      expect.fail(
        `null at row ${String(r)} column ${String(c)} (type ${col.typeChar}, bytes ${String(lo)}-${String(hi)}) has no diagnostic inside its bytes`,
      );
    });
  });

  if (memoNullsNeedingMissingFile > 0) {
    // R10.1: one MEMO_FILE_MISSING per memo column.
    expect(countCodes(result.warnings, 'MEMO_FILE_MISSING')).toBeGreaterThanOrEqual(
      layout.memoColumns,
    );
  }
  if (memoNullsNeedingMemoDiagnostic > 0) {
    const columnLevel = countCodes(result.warnings, COLUMN_LEVEL_MEMO_CODES) >= layout.memoColumns;
    if (!columnLevel) {
      expect(countCodes(result.warnings, PER_VALUE_MEMO_CODES)).toBeGreaterThanOrEqual(
        memoNullsNeedingMemoDiagnostic,
      );
    }
  }
}

function parseAndCheck(dbf: Uint8Array, memo?: Uint8Array): ParseResult<DbfTable> {
  const result = parseDbf(dbf, memo);
  checkNullDiscipline(dbf, memo, result);
  return result;
}

describe('P6 null discipline', () => {
  it('valid files, with their memo', () => {
    fc.assert(
      fc.property(arbValidFile, (file) => {
        parseAndCheck(file.dbf, file.memo);
      }),
    );
  });

  it('valid files, memo sidecar withheld', () => {
    fc.assert(
      fc.property(arbValidFile, (file) => {
        parseAndCheck(file.dbf);
      }),
    );
  });

  it('damaged files, with their damaged memo', () => {
    fc.assert(
      fc.property(arbDamagedFile, (file) => {
        parseAndCheck(file.dbf, file.memo);
      }),
    );
  });

  it('damaged files, memo sidecar withheld', () => {
    fc.assert(
      fc.property(arbDamagedFile, (file) => {
        parseAndCheck(file.dbf);
      }),
    );
  });

  it('damaged memo sidecars', () => {
    fc.assert(
      fc.property(arbMemoDamage, (file) => {
        parseAndCheck(file.dbf, file.memo);
      }),
    );
  });

  it('damaged files against an unrelated memo', () => {
    fc.assert(
      fc.property(arbDamagedFile, arbRandomBytes, (file, memo) => {
        parseAndCheck(file.dbf, memo);
      }),
    );
  });

  it('valid header plus random body', () => {
    fc.assert(
      fc.property(
        arbHeaderPlusBody,
        fc.option(arbRandomBytes, { nil: undefined }),
        (bytes, memo) => {
          parseAndCheck(bytes, memo);
        },
      ),
    );
  });

  it('hostile header fields', () => {
    fc.assert(
      fc.property(
        arbHostileHeader,
        fc.option(arbRandomBytes, { nil: undefined }),
        (hostile, memo) => {
          parseAndCheck(hostile.bytes, memo);
        },
      ),
    );
  });
});

describe('P6 checker self-check', () => {
  /** One `N` column of width 3 and one record holding `text`. dBASE III, no memo. */
  function oneField(text: string): Uint8Array {
    const out = new Uint8Array(32 + 32 + 1 + 4);
    out[0] = 0x03;
    out[4] = 1;
    out[8] = 65;
    out[10] = 4;
    out[32] = 0x41; // name "A"
    out[32 + 11] = 0x4e; // type N
    out[32 + 16] = 3;
    out[64] = 0x0d;
    out[65] = 0x20;
    for (let i = 0; i < 3; i++) out[66 + i] = text.charCodeAt(i);
    return out;
  }

  it('accepts a blank field and an unparseable field with its diagnostic', () => {
    expect(() => parseAndCheck(oneField('   '))).not.toThrow();
    const bad = parseAndCheck(oneField('abc'));
    expect(bad.warnings.map((w) => w.code)).toContain('DBF_NUMERIC_INVALID');
  });

  it('rejects a null whose diagnostic was removed, and a diagnostic on an empty field', () => {
    const dbf = oneField('abc');
    const parsed = parseDbf(dbf);
    expect(parsed.ok).toBe(true);
    expect(() => checkNullDiscipline(dbf, undefined, { ...parsed, warnings: [] })).toThrow();

    const blank = oneField('   ');
    const blankParsed = parseDbf(blank);
    const stray: Diagnostic = {
      code: 'DBF_NUMERIC_INVALID',
      message: 'm',
      offset: 66,
      expected: 'e',
      found: 'f',
    };
    expect(() =>
      checkNullDiscipline(blank, undefined, { ...blankParsed, warnings: [stray] }),
    ).toThrow();
  });
});
