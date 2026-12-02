// Test-only DBF writer: cell encoders (design.md 9.1, task 13.2).
//
// Independent of `src/`. Writes the `column.length` bytes of one field.
//
// Rules
// -----
// - `{ kind: 'null' }` writes the empty form of the type. Types with no empty form of their own
//   (`I`, `O`, `B` in VFP, `Y`) accept `null` only in a nullable column, where the null flag bit
//   (set by model.ts) carries the null and the bytes are zero. A `null` in a `C` column writes
//   spaces, which the parser reads as `""`; `null` is reachable for `C` only through the flag.
// - `{ kind: 'value' }` must be exactly what the parser would return for the bytes written
//   (see R4 and R5). A value the format cannot carry, or that would read back differently, is
//   rejected with `{ ok: false, problem }`.
// - Memo content is not encoded here. For `M` and non-VFP `B` the cell writes only the pointer
//   from `ctx.memoPointer`.
// - Nothing here throws.

import type { CellContext, CellEncoder, CellEncodeResult, CellValue, ColumnSpec } from './model.js';

const SPACE = 0x20;

function fail(column: ColumnSpec, problem: string): CellEncodeResult {
  return { ok: false, problem: `type ${column.type}: ${problem}` };
}

function filled(length: number, byte: number): Uint8Array {
  return new Uint8Array(Math.max(0, length)).fill(byte);
}

function describe(value: CellValue): string {
  if (value === null) return 'null';
  if (value instanceof Uint8Array) return `Uint8Array(${value.length})`;
  return `${typeof value} ${JSON.stringify(value)}`;
}

function asciiBytes(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i) & 0x7f;
  return out;
}

/** Right-justified ASCII text, space padded on the left. */
function rightJustified(column: ColumnSpec, text: string): CellEncodeResult {
  if (text.length > column.length) {
    return fail(column, `"${text}" needs ${text.length} bytes, field is ${column.length}`);
  }
  const out = filled(column.length, SPACE);
  out.set(asciiBytes(text), column.length - text.length);
  return { ok: true, bytes: out };
}

// ---- C ---------------------------------------------------------------------------------------

function encodeC(
  column: ColumnSpec,
  value: CellValue | undefined,
  ctx: CellContext,
): CellEncodeResult {
  if (value === undefined) return { ok: true, bytes: filled(column.length, SPACE) };
  if (typeof value !== 'string') return fail(column, `expected string, got ${describe(value)}`);
  const encoded = ctx.encodeText(value);
  if (!encoded.ok) return fail(column, encoded.problem);
  const bytes = encoded.bytes;
  if (bytes.length > column.length) {
    return fail(column, `text is ${bytes.length} bytes, field is ${column.length}`);
  }
  const last = bytes[bytes.length - 1];
  if (last === SPACE || last === 0x00) {
    return fail(column, 'trailing space or NUL is padding and would be stripped on read (R5.1)');
  }
  const out = filled(column.length, SPACE);
  out.set(bytes, 0);
  return { ok: true, bytes: out };
}

// ---- N, F ------------------------------------------------------------------------------------

const PLAIN_NUMBER = /^-?\d+(\.\d+)?$/;
const FLOAT_NUMBER = /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/;

function encodeNumeric(column: ColumnSpec, value: CellValue | undefined): CellEncodeResult {
  if (value === undefined) return { ok: true, bytes: filled(column.length, SPACE) };
  if (typeof value !== 'number') return fail(column, `expected number, got ${describe(value)}`);
  if (!Number.isFinite(value)) return fail(column, `${value} is not finite`);
  // The parser returns 0 for "-0" (R5.3).
  const v = value === 0 ? 0 : value;
  const grammar = column.type === 'F' ? FLOAT_NUMBER : PLAIN_NUMBER;
  const candidates: string[] = [];
  if (Number.isInteger(column.decimals) && column.decimals >= 0 && column.decimals <= 100) {
    candidates.push(v.toFixed(column.decimals));
  }
  candidates.push(String(v));
  for (const text of candidates) {
    if (!grammar.test(text) || Number(text) !== v || text.length > column.length) continue;
    return rightJustified(column, text);
  }
  return fail(
    column,
    `${v} cannot be written exactly in ${column.length} bytes with ${column.decimals} decimals`,
  );
}

// ---- L ---------------------------------------------------------------------------------------

function encodeL(column: ColumnSpec, value: CellValue | undefined): CellEncodeResult {
  if (column.length !== 1) return fail(column, `field length ${column.length} is not 1`);
  if (value === undefined) return { ok: true, bytes: Uint8Array.of(0x3f) }; // '?'
  if (typeof value !== 'boolean') return fail(column, `expected boolean, got ${describe(value)}`);
  return { ok: true, bytes: Uint8Array.of(value ? 0x54 : 0x46) }; // 'T' | 'F'
}

// ---- D and T/@ date handling -----------------------------------------------------------------

function isLeap(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) return isLeap(year) ? 29 : 28;
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

function validDate(year: number, month: number, day: number): boolean {
  return (
    year >= 1 &&
    year <= 9999 &&
    month >= 1 &&
    month <= 12 &&
    day >= 1 &&
    day <= daysInMonth(year, month)
  );
}

/** Julian day number of a proleptic Gregorian date. 0001-01-01 is 1721426. */
function julianDay(year: number, month: number, day: number): number {
  const a = Math.floor((14 - month) / 12);
  const y = year + 4800 - a;
  const m = month + 12 * a - 3;
  return (
    day +
    Math.floor((153 * m + 2) / 5) +
    365 * y +
    Math.floor(y / 4) -
    Math.floor(y / 100) +
    Math.floor(y / 400) -
    32045
  );
}

const DATE_TEXT = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATETIME_TEXT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\.(\d{3})$/;

function encodeD(column: ColumnSpec, value: CellValue | undefined): CellEncodeResult {
  if (column.length !== 8) return fail(column, `field length ${column.length} is not 8`);
  if (value === undefined) return { ok: true, bytes: filled(8, SPACE) };
  if (typeof value !== 'string')
    return fail(column, `expected YYYY-MM-DD string, got ${describe(value)}`);
  const m = DATE_TEXT.exec(value);
  if (m === null) return fail(column, `"${value}" is not YYYY-MM-DD`);
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (!validDate(year, month, day))
    return fail(column, `"${value}" is not a calendar date in 0001-9999`);
  return { ok: true, bytes: asciiBytes(`${m[1]}${m[2]}${m[3]}`) };
}

function encodeT(column: ColumnSpec, value: CellValue | undefined): CellEncodeResult {
  if (column.length !== 8) return fail(column, `field length ${column.length} is not 8`);
  if (value === undefined) return { ok: true, bytes: filled(8, 0) };
  if (typeof value !== 'string') {
    return fail(column, `expected YYYY-MM-DDTHH:MM:SS.mmm string, got ${describe(value)}`);
  }
  const m = DATETIME_TEXT.exec(value);
  if (m === null) return fail(column, `"${value}" is not YYYY-MM-DDTHH:MM:SS.mmm`);
  const [year, month, day, hour, minute, second, milli] = m.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  if (!validDate(year, month, day)) return fail(column, `"${value}" has no such calendar date`);
  if (hour > 23 || minute > 59 || second > 59) return fail(column, `"${value}" has no such time`);
  const out = new Uint8Array(8);
  const view = new DataView(out.buffer);
  view.setInt32(0, julianDay(year, month, day), true);
  view.setInt32(4, ((hour * 60 + minute) * 60 + second) * 1000 + milli, true);
  return { ok: true, bytes: out };
}

// ---- I, O, B (VFP), Y ------------------------------------------------------------------------

/** `I`, `O`, `B`, `Y` have no empty form; null is carried by the flag bit of a nullable column. */
function nullOnlyInNullable(column: ColumnSpec): CellEncodeResult {
  if (!column.nullable) {
    return fail(column, 'no empty form; null needs a nullable column (all-zero bytes read as 0)');
  }
  return { ok: true, bytes: filled(column.length, 0) };
}

function encodeI(column: ColumnSpec, value: CellValue | undefined): CellEncodeResult {
  if (column.length !== 4) return fail(column, `field length ${column.length} is not 4`);
  if (value === undefined) return nullOnlyInNullable(column);
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    return fail(column, `expected integer, got ${describe(value)}`);
  }
  if (value < -2147483648 || value > 2147483647) return fail(column, `${value} is outside int32`);
  const out = new Uint8Array(4);
  new DataView(out.buffer).setInt32(0, value, true);
  return { ok: true, bytes: out };
}

function encodeDouble(column: ColumnSpec, value: CellValue | undefined): CellEncodeResult {
  if (column.length !== 8) return fail(column, `field length ${column.length} is not 8`);
  if (value === undefined) return nullOnlyInNullable(column);
  if (typeof value !== 'number') return fail(column, `expected number, got ${describe(value)}`);
  if (!Number.isFinite(value)) return fail(column, `${value} is not finite (R4.6)`);
  const out = new Uint8Array(8);
  // The parser returns 0 for -0 (R4.7), so -0 is written as the +0 pattern.
  new DataView(out.buffer).setFloat64(0, value === 0 ? 0 : value, true);
  return { ok: true, bytes: out };
}

const CURRENCY_TEXT = /^(-?)(\d+)\.(\d{4})$/;
const INT64_MIN = -(2n ** 63n);
const INT64_MAX = 2n ** 63n - 1n;

function encodeY(column: ColumnSpec, value: CellValue | undefined): CellEncodeResult {
  if (column.length !== 8) return fail(column, `field length ${column.length} is not 8`);
  if (value === undefined) return nullOnlyInNullable(column);
  if (typeof value !== 'string')
    return fail(column, `expected decimal string, got ${describe(value)}`);
  const m = CURRENCY_TEXT.exec(value);
  if (m === null) return fail(column, `"${value}" is not [-]digits.dddd`);
  const sign = m[1] ?? '';
  const whole = m[2] ?? '';
  const fraction = m[3] ?? '';
  if (whole.length > 1 && whole.startsWith('0'))
    return fail(column, `"${value}" has leading zeros`);
  let scaled = BigInt(whole) * 10000n + BigInt(fraction);
  if (sign === '-') {
    if (scaled === 0n)
      return fail(column, `"${value}" is negative zero; the parser returns "0.0000"`);
    scaled = -scaled;
  }
  if (scaled < INT64_MIN || scaled > INT64_MAX) return fail(column, `"${value}" is outside int64`);
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigInt64(0, scaled, true);
  return { ok: true, bytes: out };
}

// ---- M and memo B ----------------------------------------------------------------------------

function encodeMemoPointer(
  column: ColumnSpec,
  value: CellValue | undefined,
  ctx: CellContext,
): CellEncodeResult {
  const binary = ctx.memoPointerEncoding === 'u32le';
  if (value === undefined) {
    // Blank pointer (R10.4): spaces for ASCII, zero for the binary form.
    return { ok: true, bytes: filled(column.length, binary ? 0 : SPACE) };
  }
  const pointer = ctx.memoPointer;
  if (pointer === undefined) {
    return fail(column, 'cell has a value but owns no memo block; add a MemoBlockSpec for it');
  }
  if (!Number.isInteger(pointer) || pointer < 1) {
    return fail(column, `block number ${pointer} is not a positive integer (0 reads as empty)`);
  }
  if (binary) {
    if (column.length !== 4)
      return fail(column, `u32 pointer needs field length 4, got ${column.length}`);
    if (pointer > 0xffffffff) return fail(column, `block number ${pointer} exceeds uint32`);
    const out = new Uint8Array(4);
    new DataView(out.buffer).setUint32(0, pointer, true);
    return { ok: true, bytes: out };
  }
  const digits = String(pointer);
  if (digits.length > column.length) {
    return fail(
      column,
      `block number ${pointer} needs ${digits.length} digits, field is ${column.length}`,
    );
  }
  const out = filled(column.length, 0x30);
  out.set(asciiBytes(digits), column.length - digits.length);
  return { ok: true, bytes: out };
}

// ---- Dispatch --------------------------------------------------------------------------------

export const encodeCell: CellEncoder = (column, cell, ctx) => {
  // A `value: null` is the same request as `{ kind: 'null' }`.
  const value: CellValue | undefined =
    cell.kind === 'null' || cell.value === null ? undefined : cell.value;

  switch (column.type) {
    case 'C':
      return encodeC(column, value, ctx);
    case 'N':
    case 'F':
      return encodeNumeric(column, value);
    case 'L':
      return encodeL(column, value);
    case 'D':
      return encodeD(column, value);
    case 'M':
      return encodeMemoPointer(column, value, ctx);
    case 'B':
      return ctx.family === 'VFP'
        ? encodeDouble(column, value)
        : encodeMemoPointer(column, value, ctx);
    case 'O':
      return encodeDouble(column, value);
    case 'I':
      return encodeI(column, value);
    case 'Y':
      return encodeY(column, value);
    case 'T':
    case '@':
      return encodeT(column, value);
  }
};
