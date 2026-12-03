import { makeDiag } from '../../bytes/diag.js';
import type { Source } from '../../bytes/source.js';
import type { DiagnosticCode } from '../../codes.js';
import type { Diagnostic } from '../../result.js';
import { decodeJet3Text, decodeJet4Text, jet3CodepageFor } from '../codepage.js';
import { CODE_PAGE_OFFSET, type DatabaseHeader } from '../header.js';
import type { ColumnDecodeInput, ColumnDecodeResult } from '../rows.js';

// TEXT (source type 0x0A) and the byte-to-string step of MEMO (R10). Jet3 bytes go through the
// database codepage. Jet4, ACE and UNKNOWN engines are read as UCS-2LE with the optional
// 0xFF 0xFE compressed form. Both paths live in access/codepage.ts; this module only picks one.
// Nothing here throws.

/** The part of the database header text decoding depends on. */
export type TextHeader = Pick<DatabaseHeader, 'engine' | 'codepage'>;

// Same temporary bridge as numeric.ts and guid.ts. Remove the cast once task 22.1 registers
// MDB_ROW_BOUNDS_INVALID (also raised by rows.ts).
function boundsCode(): DiagnosticCode {
  return 'MDB_ROW_BOUNDS_INVALID' as string as DiagnosticCode;
}

/**
 * Decodes already-assembled text bytes. `absoluteOffset` is the offset of `bytes[0]` in `src`.
 *
 * Jet3 uses the codepage named by `header.codepage`. A codepage outside the supported set decodes
 * as CP1252, and the MDB_CODEPAGE_UNSUPPORTED diagnostic is not repeated here: it concerns the
 * header field, not the value, so the caller raises it once with
 * `jet3CodepageFor(src, header.codepage, CODE_PAGE_OFFSET)`.
 *
 * Jet4, ACE and UNKNOWN decode as UCS-2LE. The compressed-form check (R10.3, R11.6) runs on
 * `bytes` as given, so a MEMO assembled from a chain is judged as a whole.
 */
export function decodeTextBytes(
  src: Source,
  header: TextHeader,
  bytes: Uint8Array,
  absoluteOffset: number,
): { text: string; diagnostics: Diagnostic[] } {
  if (header.engine === 'JET3') {
    const { codepage } = jet3CodepageFor(src, header.codepage, CODE_PAGE_OFFSET);
    return decodeJet3Text(src, bytes, absoluteOffset, codepage);
  }
  return decodeJet4Text(src, bytes, absoluteOffset);
}

/**
 * Decodes a TEXT column from the column's byte range. Returns null with MDB_ROW_BOUNDS_INVALID
 * (absolute offset) when the range is absent or lies outside the page bytes. A zero-length range
 * is the empty string, not null.
 */
export function decodeTextColumn(header: TextHeader, input: ColumnDecodeInput): ColumnDecodeResult {
  const { src, page, data } = input;
  if (data === null || data.start < 0 || data.end < data.start || data.end > page.bytes.length) {
    const at = data === null ? 0 : Math.max(0, data.start);
    return {
      value: null,
      diagnostics: [
        makeDiag(
          src,
          boundsCode(),
          page.offsetInFile + at,
          'a byte range inside the page for a TEXT value',
          data === null ? 'no byte range for the column' : `range ${data.start}..${data.end}`,
        ),
      ],
    };
  }
  const bytes = page.bytes.subarray(data.start, data.end);
  const { text, diagnostics } = decodeTextBytes(src, header, bytes, page.offsetInFile + data.start);
  return { value: text, diagnostics };
}

/**
 * Builds the `decode` function of a TEXT `RowColumnPlan`. The row header handed to decode
 * carries no codepage, so the database header is bound here.
 */
export function makeTextDecoder(
  header: TextHeader,
): (input: ColumnDecodeInput) => ColumnDecodeResult {
  return (input) => decodeTextColumn(header, input);
}
