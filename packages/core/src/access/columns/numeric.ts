import { formatScaledDecimal } from '../../bytes/decimal.js';
import { makeDiag } from '../../bytes/diag.js';
import {
  readF32LE,
  readF64LE,
  readI16LE,
  readI32LE,
  readI64LE,
  readU32LE,
  readU8,
} from '../../bytes/read.js';
import type { Read } from '../../bytes/read.js';
import { makeSource } from '../../bytes/source.js';
import type { DiagnosticCode } from '../../codes.js';
import type { ColumnDecodeInput, ColumnDecodeResult } from '../rows.js';

// Numeric column decoders: BYTE, INT, LONGINT, MONEY, FLOAT, DOUBLE and NUMERIC (R7, R12).
//
// decodeRow calls a decoder only when the column has a value, and hands it `data`, a page-local
// byte range already checked against the row. A fixed length in a damaged file can still be
// shorter than the type needs, so every decoder checks the width against `data` before reading.
// A column too short for its type yields null and one diagnostic. All reads are little-endian
// and named as such. Nothing here throws.

/**
 * Codes this module raises, listed here because codes.ts does not register them yet:
 *   MDB_ROW_BOUNDS_INVALID  (also raised by rows.ts)
 *   MDB_NUMERIC_INVALID
 * Registered in codes.ts by task 22.1.
 */
type NumericCode = 'MDB_ROW_BOUNDS_INVALID' | 'MDB_NUMERIC_INVALID';

// Same temporary bridge as header.ts and rows.ts. Remove the cast once task 22.1 registers the
// codes above.
function code(c: NumericCode): DiagnosticCode {
  return c as string as DiagnosticCode;
}

/** Widest NUMERIC magnitude formatted, in decimal digits (R12.3). */
const MAX_NUMERIC_DIGITS = 28;
/** Largest NUMERIC scale accepted (R12.3). */
const MAX_NUMERIC_SCALE = 28;
/** Stored NUMERIC size: a 1-byte sign flag and a 16-byte magnitude. */
const NUMERIC_SIZE = 17;
/** MONEY is an int64 holding ten-thousandths (R12.1). */
const MONEY_FRACTION_DIGITS = 4;

function hex(bytes: Uint8Array): string {
  let out = '';
  for (const b of bytes) out += (b < 16 ? '0' : '') + b.toString(16).toUpperCase();
  return out;
}

/**
 * Reads `width` bytes at the start of the column's data through `read`. Returns null with a
 * diagnostic when the data is absent or shorter than `width`, or reaches past the page bytes.
 */
function readFixed<T>(
  input: ColumnDecodeInput,
  typeName: string,
  width: number,
  read: (local: ReturnType<typeof makeSource>, at: number, c: DiagnosticCode) => Read<T>,
): ColumnDecodeResult {
  const { src, page, data } = input;
  const at = data === null ? 0 : data.start;
  const available = data === null ? 0 : data.end - data.start;
  const fail = (found: string): ColumnDecodeResult => ({
    value: null,
    diagnostics: [
      makeDiag(
        src,
        code('MDB_ROW_BOUNDS_INVALID'),
        page.offsetInFile + at,
        `${width} bytes for a ${typeName} value`,
        found,
      ),
    ],
  });
  if (data === null || available < width || data.end > page.bytes.length || data.start < 0) {
    return fail(`${Math.max(0, available)} bytes in the column`);
  }
  const r = read(makeSource(page.bytes), data.start, code('MDB_ROW_BOUNDS_INVALID'));
  if (!r.ok) return fail('fewer bytes than the page holds');
  return { value: r.value as ColumnDecodeResult['value'], diagnostics: [] };
}

/** BYTE (0x02): uint8. */
export function decodeByte(input: ColumnDecodeInput): ColumnDecodeResult {
  return readFixed(input, 'BYTE', 1, readU8);
}

/** INT (0x03): int16 little-endian. */
export function decodeInt(input: ColumnDecodeInput): ColumnDecodeResult {
  return readFixed(input, 'INT', 2, readI16LE);
}

/** LONGINT (0x04): int32 little-endian. */
export function decodeLongInt(input: ColumnDecodeInput): ColumnDecodeResult {
  return readFixed(input, 'LONGINT', 4, readI32LE);
}

/** FLOAT (0x06): float32 little-endian. NaN and infinities are returned as read. */
export function decodeFloat(input: ColumnDecodeInput): ColumnDecodeResult {
  return readFixed(input, 'FLOAT', 4, readF32LE);
}

/** DOUBLE (0x07): float64 little-endian. NaN and infinities are returned as read. */
export function decodeDouble(input: ColumnDecodeInput): ColumnDecodeResult {
  return readFixed(input, 'DOUBLE', 8, readF64LE);
}

/** MONEY (0x05): int64 little-endian over 10000, as a decimal string with 4 fraction digits. */
export function decodeMoney(input: ColumnDecodeInput): ColumnDecodeResult {
  const r = readFixed(input, 'MONEY', 8, readI64LE);
  if (typeof r.value !== 'bigint') return r;
  return { value: formatScaledDecimal(r.value, MONEY_FRACTION_DIGITS), diagnostics: [] };
}

/**
 * NUMERIC (0x10): a sign byte (non-zero is negative) and 16 magnitude bytes stored as four
 * 4-byte groups, each little-endian, most significant group first. Reading each group as a
 * little-endian u32 and joining the groups big-endian gives the same integer as reversing the
 * bytes of each group and reading 16 big-endian bytes (R12.2; Jackcess `fixNumericByteOrder`).
 * The result is the magnitude over 10^scale as a decimal string with `scale` fraction digits.
 * A scale outside 0-28, or a magnitude of more than 28 digits, gives null and
 * MDB_NUMERIC_INVALID with the stored magnitude bytes in hex (R12.3).
 */
export function decodeNumeric(input: ColumnDecodeInput, scale: number): ColumnDecodeResult {
  const { src, page, data } = input;
  const base = data === null ? 0 : data.start;
  if (data === null || data.end - data.start < NUMERIC_SIZE || data.end > page.bytes.length) {
    return readFixed(input, 'NUMERIC', NUMERIC_SIZE, readU8);
  }
  const local = makeSource(page.bytes);
  const c = code('MDB_ROW_BOUNDS_INVALID');
  const sign = readU8(local, base, c);
  const groups: number[] = [];
  for (let i = 0; i < 4; i++) {
    const g = readU32LE(local, base + 1 + i * 4, c);
    if (!g.ok) return { value: null, diagnostics: [g.diagnostic] };
    groups.push(g.value);
  }
  if (!sign.ok) return { value: null, diagnostics: [sign.diagnostic] };

  const raw = page.bytes.subarray(base + 1, base + NUMERIC_SIZE);
  const invalid = (expected: string): ColumnDecodeResult => ({
    value: null,
    diagnostics: [
      makeDiag(src, code('MDB_NUMERIC_INVALID'), page.offsetInFile + base + 1, expected, hex(raw)),
    ],
  });

  if (!Number.isInteger(scale) || scale < 0 || scale > MAX_NUMERIC_SCALE) {
    return invalid(`a NUMERIC scale of 0 to ${MAX_NUMERIC_SCALE}, declared scale ${scale}`);
  }
  let magnitude = 0n;
  for (const g of groups) magnitude = (magnitude << 32n) | BigInt(g);
  if (magnitude.toString().length > MAX_NUMERIC_DIGITS) {
    return invalid(`a NUMERIC magnitude of at most ${MAX_NUMERIC_DIGITS} digits`);
  }
  const signed = sign.value !== 0 ? -magnitude : magnitude;
  return { value: formatScaledDecimal(signed, scale), diagnostics: [] };
}

/**
 * Returns the decoder for a numeric source type byte, or null for any other type. `scale` is the
 * column's declared decimal scale and is used by NUMERIC only.
 */
export function numericDecoderFor(
  sourceType: number,
  scale: number,
): ((input: ColumnDecodeInput) => ColumnDecodeResult) | null {
  switch (sourceType) {
    case 0x02:
      return decodeByte;
    case 0x03:
      return decodeInt;
    case 0x04:
      return decodeLongInt;
    case 0x05:
      return decodeMoney;
    case 0x06:
      return decodeFloat;
    case 0x07:
      return decodeDouble;
    case 0x10:
      return (input) => decodeNumeric(input, scale);
    default:
      return null;
  }
}
