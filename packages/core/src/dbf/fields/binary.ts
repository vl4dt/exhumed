import { makeDiag } from '../../bytes/diag.js';
import { readF64LE, readI32LE, readI64LE } from '../../bytes/read.js';
import type { Source } from '../../bytes/source.js';
import type { Decoded } from './decoded.js';

// Binary field types: I (int32 LE), O and VFP B (float64 LE), Y (int64 LE, 4 implied decimals).
// Decoded by descriptor alone, regardless of file family (R4.2). These types have no empty
// form: all-zero bytes decode to 0 (R4.5). `bytes` is the field slice that starts at the
// absolute offset `offset` in `src`.

/** Returns an invalid result when the field slice is shorter than the type requires. */
function shortField(
  bytes: Uint8Array,
  offset: number,
  src: Source,
  width: number,
): Decoded<never> | undefined {
  if (bytes.length >= width) return undefined;
  return {
    kind: 'invalid',
    diagnostics: [
      makeDiag(src, 'DBF_FIELD_LENGTH_INVALID', offset, String(width), String(bytes.length)),
    ],
  };
}

/** `I`: signed 32-bit little-endian integer. */
export function decodeInteger(bytes: Uint8Array, offset: number, src: Source): Decoded<number> {
  const short = shortField(bytes, offset, src, 4);
  if (short) return short;
  const r = readI32LE(src, offset, 'DBF_FIELD_LENGTH_INVALID');
  if (!r.ok) return { kind: 'invalid', diagnostics: [r.diagnostic] };
  return { kind: 'value', value: r.value, diagnostics: [] };
}

/**
 * `O` and VFP `B`: IEEE 754 float64 little-endian. NaN and infinity give `invalid` with
 * `DBF_DOUBLE_NONFINITE` and the raw bytes in `found` (R4.6). `-0` is returned as `0`, as for
 * `N` and `F` (R4.7, R5.3).
 */
export function decodeDouble(bytes: Uint8Array, offset: number, src: Source): Decoded<number> {
  const short = shortField(bytes, offset, src, 8);
  if (short) return short;
  const r = readF64LE(src, offset, 'DBF_FIELD_LENGTH_INVALID');
  if (!r.ok) return { kind: 'invalid', diagnostics: [r.diagnostic] };
  if (!Number.isFinite(r.value)) {
    return {
      kind: 'invalid',
      diagnostics: [
        makeDiag(
          src,
          'DBF_DOUBLE_NONFINITE',
          offset,
          'a finite float64 value',
          bytes.subarray(0, 8),
        ),
      ],
    };
  }
  return { kind: 'value', value: r.value === 0 ? 0 : r.value, diagnostics: [] };
}

/**
 * `Y`: signed 64-bit little-endian integer scaled by 10000. Returns an exact decimal
 * string with 4 fraction digits. The arithmetic stays in `bigint`, so no precision is lost.
 */
export function decodeCurrency(bytes: Uint8Array, offset: number, src: Source): Decoded<string> {
  const short = shortField(bytes, offset, src, 8);
  if (short) return short;
  const r = readI64LE(src, offset, 'DBF_FIELD_LENGTH_INVALID');
  if (!r.ok) return { kind: 'invalid', diagnostics: [r.diagnostic] };
  const negative = r.value < 0n;
  const abs = negative ? -r.value : r.value;
  const whole = abs / 10000n;
  const frac = (abs % 10000n).toString().padStart(4, '0');
  const text = `${negative ? '-' : ''}${whole.toString()}.${frac}`;
  return { kind: 'value', value: text, diagnostics: [] };
}
