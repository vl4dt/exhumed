import { makeDiag } from '../../bytes/diag.js';
import { readF64LE } from '../../bytes/read.js';
import { makeSource } from '../../bytes/source.js';
import type { DiagnosticCode } from '../../codes.js';
import type { Diagnostic } from '../../result.js';
import type { ColumnDecodeInput, ColumnDecodeResult } from '../rows.js';

// DATETIME (source type 0x08): an 8-byte little-endian float64 of days since 1899-12-30 (R9.1).
// The whole-day part is the integer part of the value (truncated toward zero). The time of day
// is the absolute value's fractional part, always a non-negative fraction of a day, so for a
// date before the epoch the time of day is added to the negative whole-day count, not
// subtracted from it. This is the convention Jackcess uses (ColumnImpl.fromLocalDateDouble).
// The calendar date comes from integer arithmetic on a day number. No `Date` object is used,
// so the result does not depend on the host time zone or runtime.

/**
 * Codes this module raises, listed here because codes.ts does not register them yet:
 *   MDB_DATETIME_INVALID
 * Registered in codes.ts by task 22.1.
 */
type DatetimeCode = 'MDB_DATETIME_INVALID';

// Same temporary bridge as header.ts. Remove the cast once task 22.1 registers the code above.
function code(c: DatetimeCode): DiagnosticCode {
  return c as string as DiagnosticCode;
}

const MS_PER_DAY = 86_400_000;
/** Julian day number of the epoch 1899-12-30 (proleptic Gregorian). */
const EPOCH_JULIAN_DAY = 2_415_019;
/** Julian day numbers of 0001-01-01 and 9999-12-31, the years a four-digit year can show. */
const MIN_JULIAN_DAY = 1_721_426;
const MAX_JULIAN_DAY = 5_373_484;

const EXPECTED =
  'a finite 8-byte little-endian float64 of days between 0001-01-01 and 9999-12-31 after 1899-12-30';

function pad(n: number, width: number): string {
  let s = String(n);
  while (s.length < width) s = '0' + s;
  return s;
}

/** Julian day number to proleptic Gregorian date (Fliegel and Van Flandern, integer form). */
function julianToGregorian(jd: number): { year: number; month: number; day: number } {
  let l = jd + 68569;
  const n = Math.floor((4 * l) / 146097);
  l = l - Math.floor((146097 * n + 3) / 4);
  const i = Math.floor((4000 * (l + 1)) / 1461001);
  l = l - Math.floor((1461 * i) / 4) + 31;
  const j = Math.floor((80 * l) / 2447);
  const day = l - Math.floor((2447 * j) / 80);
  l = Math.floor(j / 11);
  const month = j + 2 - 12 * l;
  const year = 100 * (n - 49) + i + l;
  return { year, month, day };
}

/**
 * Formats a DATETIME day count as `YYYY-MM-DDTHH:MM:SS.mmm` (R9.2), or returns null when the
 * value is not finite or lies outside years 0001 to 9999.
 */
export function formatAccessDatetime(value: number): string | null {
  if (!Number.isFinite(value)) return null;
  const wholeDays = Math.trunc(value);
  // Guard before multiplying so the arithmetic below stays exact.
  if (Math.abs(wholeDays) > 10_000_000) return null;
  const timeMs = Math.round((Math.abs(value) % 1) * MS_PER_DAY);
  const totalMs = wholeDays * MS_PER_DAY + timeMs;
  const dayIndex = Math.floor(totalMs / MS_PER_DAY);
  const msOfDay = totalMs - dayIndex * MS_PER_DAY;

  const jd = EPOCH_JULIAN_DAY + dayIndex;
  if (jd < MIN_JULIAN_DAY || jd > MAX_JULIAN_DAY) return null;
  const { year, month, day } = julianToGregorian(jd);
  const hours = Math.floor(msOfDay / 3_600_000);
  const minutes = Math.floor((msOfDay % 3_600_000) / 60_000);
  const seconds = Math.floor((msOfDay % 60_000) / 1000);
  const millis = msOfDay % 1000;
  return (
    `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}` +
    `T${pad(hours, 2)}:${pad(minutes, 2)}:${pad(seconds, 2)}.${pad(millis, 3)}`
  );
}

function invalid(input: ColumnDecodeInput, start: number, found: Uint8Array): ColumnDecodeResult {
  const d: Diagnostic = makeDiag(
    input.src,
    code('MDB_DATETIME_INVALID'),
    input.page.offsetInFile + start,
    EXPECTED,
    found,
  );
  return { value: null, diagnostics: [d] };
}

/**
 * Decodes a DATETIME column from `input.data`. A value that is NaN, infinite, outside years
 * 0001 to 9999, or shorter than 8 bytes is `null` with `MDB_DATETIME_INVALID` at the value's
 * absolute offset, carrying the raw bytes (R9.3). Never throws.
 */
export function decodeDatetime(input: ColumnDecodeInput): ColumnDecodeResult {
  const data = input.data;
  if (data === null) return { value: null, diagnostics: [] };
  const bytes = input.page.bytes;
  const start = data.start;
  const end = Math.min(data.end, bytes.length);
  if (!Number.isSafeInteger(start) || start < 0 || end - start < 8) {
    const from = Math.min(Math.max(Number.isSafeInteger(start) ? start : 0, 0), bytes.length);
    return invalid(input, from, bytes.slice(from, Math.max(from, end)));
  }
  const read = readF64LE(makeSource(bytes), start, code('MDB_DATETIME_INVALID'));
  // Unreachable after the length check above; kept so a read failure still reports an absolute
  // offset instead of the page-local one the reader would give.
  if (!read.ok) return invalid(input, start, bytes.slice(start, end));
  const text = formatAccessDatetime(read.value);
  if (text === null) return invalid(input, start, bytes.slice(start, start + 8));
  return { value: text, diagnostics: [] };
}
