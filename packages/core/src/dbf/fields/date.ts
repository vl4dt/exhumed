import type { Source } from '../../bytes/source.js';
import { makeDiag } from '../../bytes/diag.js';
import type { Decoded } from './decoded.js';

const EXPECTED = 'eight digits YYYYMMDD forming a valid date in years 0001-9999, or blank';

function isLeap(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year: number, month: number): number {
  switch (month) {
    case 2:
      return isLeap(year) ? 29 : 28;
    case 4:
    case 6:
    case 9:
    case 11:
      return 30;
    default:
      return 31;
  }
}

function allBytesEqual(bytes: Uint8Array, value: number): boolean {
  if (bytes.length === 0) return false;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] !== value) return false;
  }
  return true;
}

function pad(n: number, width: number): string {
  let s = String(n);
  while (s.length < width) s = '0' + s;
  return s;
}

/**
 * Decodes a `D` field. All spaces, all NUL, or all `0x30` is empty. Eight digits forming a valid
 * Gregorian date in years 0001-9999 give `YYYY-MM-DD`. Anything else is `DBF_DATE_INVALID` at
 * `offset` with the raw text. `offset` is absolute in `src`.
 */
export function decodeDate(bytes: Uint8Array, offset: number, src: Source): Decoded<string> {
  if (allBytesEqual(bytes, 0x20) || allBytesEqual(bytes, 0x00) || allBytesEqual(bytes, 0x30)) {
    return { kind: 'empty' };
  }
  const invalid: Decoded<string> = {
    kind: 'invalid',
    diagnostics: [makeDiag(src, 'DBF_DATE_INVALID', offset, EXPECTED, bytes)],
  };
  if (bytes.length !== 8) return invalid;

  const digits: number[] = [];
  for (let i = 0; i < 8; i++) {
    const b = bytes[i] ?? 0;
    if (b < 0x30 || b > 0x39) return invalid;
    digits.push(b - 0x30);
  }
  const d = (i: number): number => digits[i] ?? 0;
  const year = d(0) * 1000 + d(1) * 100 + d(2) * 10 + d(3);
  const month = d(4) * 10 + d(5);
  const day = d(6) * 10 + d(7);
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    return invalid;
  }
  return {
    kind: 'value',
    value: `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`,
    diagnostics: [],
  };
}
