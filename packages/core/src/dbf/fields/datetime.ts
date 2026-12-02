import { makeDiag } from '../../bytes/diag.js';
import { readI32LE } from '../../bytes/read.js';
import type { Source } from '../../bytes/source.js';
import type { Decoded } from './decoded.js';

// `T` and `@`: Julian day number (int32 LE, first 4 bytes) and milliseconds since midnight
// (int32 LE, last 4 bytes). Decoded by descriptor alone (R4.2). `bytes` is the field slice
// that starts at the absolute offset `offset` in `src`.

const MIN_JULIAN_DAY = 1721426; // 0001-01-01
const MAX_JULIAN_DAY = 5373484; // 9999-12-31
const MAX_MILLISECONDS = 86399999;

const EXPECTED =
  'Julian day 1721426-5373484 and milliseconds 0-86399999, or day 0 with milliseconds 0, or eight spaces';

function pad(n: number, width: number): string {
  let s = String(n);
  while (s.length < width) s = '0' + s;
  return s;
}

function isAllSpaces(bytes: Uint8Array): boolean {
  if (bytes.length !== 8) return false;
  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== 0x20) return false;
  }
  return true;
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
 * Decodes a `T` or `@` field to `YYYY-MM-DDTHH:MM:SS.mmm` with no zone. Day 0 with
 * milliseconds 0, or eight `0x20` bytes, is empty (R4.3). A day outside 1721426-5373484 or
 * milliseconds above 86399999, including day 0 with non-zero milliseconds, is
 * `DBF_DATETIME_INVALID` at `offset` with the raw bytes (R4.4).
 */
export function decodeDatetime(bytes: Uint8Array, offset: number, src: Source): Decoded<string> {
  if (isAllSpaces(bytes)) return { kind: 'empty' };

  const invalid = (found: Uint8Array | string): Decoded<string> => ({
    kind: 'invalid',
    diagnostics: [makeDiag(src, 'DBF_DATETIME_INVALID', offset, EXPECTED, found)],
  });

  if (bytes.length < 8) return invalid(bytes);
  const dayRead = readI32LE(src, offset, 'DBF_DATETIME_INVALID');
  if (!dayRead.ok) return { kind: 'invalid', diagnostics: [dayRead.diagnostic] };
  const msRead = readI32LE(src, offset + 4, 'DBF_DATETIME_INVALID');
  if (!msRead.ok) return { kind: 'invalid', diagnostics: [msRead.diagnostic] };
  const day = dayRead.value;
  const ms = msRead.value;

  if (day === 0 && ms === 0) return { kind: 'empty' };
  if (day < MIN_JULIAN_DAY || day > MAX_JULIAN_DAY || ms < 0 || ms > MAX_MILLISECONDS) {
    return invalid(bytes.subarray(0, 8));
  }

  const { year, month, day: dom } = julianToGregorian(day);
  const hours = Math.floor(ms / 3600000);
  const minutes = Math.floor((ms % 3600000) / 60000);
  const seconds = Math.floor((ms % 60000) / 1000);
  const millis = ms % 1000;
  const text =
    `${pad(year, 4)}-${pad(month, 2)}-${pad(dom, 2)}` +
    `T${pad(hours, 2)}:${pad(minutes, 2)}:${pad(seconds, 2)}.${pad(millis, 3)}`;
  return { kind: 'value', value: text, diagnostics: [] };
}
