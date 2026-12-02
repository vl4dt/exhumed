import { makeDiag } from '../../bytes/diag.js';
import type { Source } from '../../bytes/source.js';
import { decodeText, type Codepage } from '../codepage/decode.js';
import type { Decoded } from './decoded.js';

/** Code raised for an unmappable byte. C fields use the DBF code, memo text the MEMO code. */
export type UnmappableCode = 'DBF_CODEPAGE_UNMAPPABLE_BYTE' | 'MEMO_CODEPAGE_UNMAPPABLE_BYTE';

/**
 * Decodes text bytes with the given codepage. Always returns a `value`, including for zero
 * bytes (`""`). At most one diagnostic is raised, at the first unmappable byte.
 *
 * `src` is the buffer the diagnostic offset refers to (the DBF for C fields, the memo file
 * for memo text). `baseOffset` is the absolute offset of `bytes[0]` in `src`.
 */
export function decodeTextValue(
  src: Source,
  bytes: Uint8Array,
  baseOffset: number,
  codepage: Codepage,
  code: UnmappableCode,
): Decoded<string> {
  const { text, firstUnmappable } = decodeText(bytes, codepage);
  if (firstUnmappable === null) {
    return { kind: 'value', value: text, diagnostics: [] };
  }
  const bad = bytes.subarray(firstUnmappable, firstUnmappable + 1);
  return {
    kind: 'value',
    value: text,
    diagnostics: [
      makeDiag(src, code, baseOffset + firstUnmappable, `a byte defined in ${codepage}`, bad),
    ],
  };
}
