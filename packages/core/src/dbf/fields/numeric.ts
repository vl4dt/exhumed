import { asciiToString, trimPadding } from '../../bytes/ascii.js';
import { makeDiag } from '../../bytes/diag.js';
import type { Source } from '../../bytes/source.js';
import type { Decoded } from './decoded.js';

/** Digits beyond this count (after leading zeros) may not survive conversion to a double. */
const MAX_EXACT_DIGITS = 15;

/**
 * Decoded numeric field. `number` is the public value. `text` is the exact trimmed source
 * text; it is internal and is not part of `DbfValue` (design.md 6.3).
 */
export interface NumericValue {
  number: number;
  text: string;
}

function isDigit(c: number): boolean {
  return c >= 0x30 && c <= 0x39;
}

/**
 * Linear scanner for `[+-]?(\d+\.?\d*|\.\d+)`, plus `[eE][+-]?\d+` when `allowExponent`.
 * Returns the count of mantissa digits after dropping leading zeros, or -1 on no match.
 * No RegExp: the cost on hostile input is one pass.
 */
function scanNumeric(text: string, allowExponent: boolean): number {
  const n = text.length;
  let i = 0;
  const first = text.charCodeAt(0);
  if (first === 0x2b || first === 0x2d) i++;

  let intDigits = 0;
  let fracDigits = 0;
  let significant = 0;
  let seenNonZero = false;

  while (i < n && isDigit(text.charCodeAt(i))) {
    if (seenNonZero || text.charCodeAt(i) !== 0x30) {
      seenNonZero = true;
      significant++;
    }
    intDigits++;
    i++;
  }
  if (i < n && text.charCodeAt(i) === 0x2e) {
    i++;
    while (i < n && isDigit(text.charCodeAt(i))) {
      if (seenNonZero || text.charCodeAt(i) !== 0x30) {
        seenNonZero = true;
        significant++;
      }
      fracDigits++;
      i++;
    }
  }
  if (intDigits + fracDigits === 0) return -1;

  if (allowExponent && i < n) {
    const e = text.charCodeAt(i);
    if (e === 0x65 || e === 0x45) {
      i++;
      const s = text.charCodeAt(i);
      if (s === 0x2b || s === 0x2d) i++;
      let expDigits = 0;
      while (i < n && isDigit(text.charCodeAt(i))) {
        expDigits++;
        i++;
      }
      if (expDigits === 0) return -1;
    }
  }
  return i === n ? significant : -1;
}

/**
 * Decodes an `N` or `F` field (R5.2 to R5.5).
 *
 * `offset` is the absolute offset of `bytes[0]` in the input `src` describes.
 * Padding-only is `empty`. Text outside the grammar is `invalid` with
 * `DBF_NUMERIC_INVALID`. More than 15 significant digits returns the value with
 * `DBF_NUMERIC_PRECISION_LOSS`. `-0` yields `0`.
 */
export function decodeNumeric(
  bytes: Uint8Array,
  offset: number,
  src: Source,
  kind: 'N' | 'F',
): Decoded<NumericValue> {
  const trimmed = trimPadding(bytes);
  if (trimmed.length === 0) return { kind: 'empty' };

  const text = asciiToString(trimmed);
  const grammar =
    kind === 'F'
      ? 'F: [+-]?(digits[.digits]|.digits)([eE][+-]?digits)?'
      : 'N: [+-]?(digits[.digits]|.digits)';
  const significant = scanNumeric(text, kind === 'F');
  const parsed = significant < 0 ? Number.NaN : Number(text);

  if (significant < 0 || !Number.isFinite(parsed)) {
    return {
      kind: 'invalid',
      diagnostics: [
        makeDiag(
          src,
          'DBF_NUMERIC_INVALID',
          offset,
          significant < 0 ? `numeric text matching ${grammar}` : 'a finite number',
          text,
        ),
      ],
    };
  }

  const number = parsed === 0 ? 0 : parsed;
  const diagnostics =
    significant > MAX_EXACT_DIGITS
      ? [
          makeDiag(
            src,
            'DBF_NUMERIC_PRECISION_LOSS',
            offset,
            `at most ${MAX_EXACT_DIGITS} significant digits`,
            text,
          ),
        ]
      : [];
  return { kind: 'value', value: { number, text }, diagnostics };
}
