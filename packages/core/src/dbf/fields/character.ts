import type { Source } from '../../bytes/source.js';
import type { Codepage } from '../codepage/decode.js';
import type { Decoded } from './decoded.js';
import { decodeTextValue } from './text.js';

/** Length of `bytes` without its trailing run of 0x20 and 0x00. Embedded NULs are kept. */
function trimmedLength(bytes: Uint8Array): number {
  let end = bytes.length;
  while (end > 0) {
    const b = bytes[end - 1];
    if (b !== 0x20 && b !== 0x00) break;
    end--;
  }
  return end;
}

/**
 * Decodes a `C` field (R5.1). `field` is the field's bytes and `offset` is its absolute
 * offset in `src`. All-padding input yields `""`, never `empty`.
 */
export function decodeCharacter(
  src: Source,
  field: Uint8Array,
  offset: number,
  codepage: Codepage,
): Decoded<string> {
  const kept = field.subarray(0, trimmedLength(field));
  return decodeTextValue(src, kept, offset, codepage, 'DBF_CODEPAGE_UNMAPPABLE_BYTE');
}
