import type { ColumnDecodeInput, ColumnDecodeResult } from '../rows.js';

// BOOL (source type 0x01). The value is the column's Null_Mask bit, never Row bytes (R8.1):
// bit set is true, bit clear is false. A BOOL value is never null, so a clear bit, or a column
// number at or beyond the row's own column count, reads as false (decodeRow always calls this
// decoder for BOOL, with `data: null`). No diagnostics are raised.

/** Decodes a BOOL column from the Null_Mask bit in `input.maskBit`. Never throws. */
export function decodeBoolean(input: ColumnDecodeInput): ColumnDecodeResult {
  return { value: input.maskBit, diagnostics: [] };
}
