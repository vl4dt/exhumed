import { makeDiag } from '../../bytes/diag.js';
import type { DiagnosticCode } from '../../codes.js';
import type { ColumnDecodeInput, ColumnDecodeResult } from '../rows.js';

// REPID (source type 0x0F): a 16-byte GUID (R12.4). The first three groups (4, 2 and 2 bytes) are
// little-endian integers in storage, so each is byte-swapped. The last 8 bytes are already in
// display order. The result is formatted {XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX} in uppercase hex.
// This is a pure byte rearrangement. Nothing here throws.

/**
 * Code this module raises, listed here because codes.ts does not register it yet:
 *   MDB_ROW_BOUNDS_INVALID  (also raised by rows.ts)
 * Registered in codes.ts by task 22.1.
 */
// Same temporary bridge as numeric.ts. Remove the cast once task 22.1 registers the code above.
function boundsCode(): DiagnosticCode {
  return 'MDB_ROW_BOUNDS_INVALID' as string as DiagnosticCode;
}

/** Stored REPID size in bytes. */
const GUID_SIZE = 16;

/**
 * Source index for each of the 16 display-order bytes: the first 4 bytes reversed, the next 2
 * reversed, the next 2 reversed, then the last 8 unchanged.
 */
const DISPLAY_ORDER: readonly number[] = [3, 2, 1, 0, 5, 4, 7, 6, 8, 9, 10, 11, 12, 13, 14, 15];

/** Hyphen goes before these display-order byte positions. */
const HYPHEN_BEFORE: ReadonlySet<number> = new Set([4, 6, 8, 10]);

function formatGuid(bytes: Uint8Array, start: number): string {
  let out = '{';
  for (let i = 0; i < GUID_SIZE; i++) {
    if (HYPHEN_BEFORE.has(i)) out += '-';
    const b = bytes[start + (DISPLAY_ORDER[i] ?? 0)] ?? 0;
    out += (b < 16 ? '0' : '') + b.toString(16).toUpperCase();
  }
  return out + '}';
}

/**
 * Decodes a REPID column from the 16 bytes at the start of the column's data. Returns null with
 * MDB_ROW_BOUNDS_INVALID (absolute offset) when the data is absent, shorter than 16 bytes, or
 * reaches past the page bytes.
 */
export function decodeGuid(input: ColumnDecodeInput): ColumnDecodeResult {
  const { src, page, data } = input;
  const at = data === null ? 0 : data.start;
  const available = data === null ? 0 : data.end - data.start;
  if (data === null || available < GUID_SIZE || data.start < 0 || data.end > page.bytes.length) {
    return {
      value: null,
      diagnostics: [
        makeDiag(
          src,
          boundsCode(),
          page.offsetInFile + at,
          `${GUID_SIZE} bytes for a REPID value`,
          `${Math.max(0, available)} bytes in the column`,
        ),
      ],
    };
  }
  return { value: formatGuid(page.bytes, data.start), diagnostics: [] };
}
