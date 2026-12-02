import type { Source } from '../../bytes/source.js';
import { makeDiag } from '../../bytes/diag.js';
import type { Decoded } from './decoded.js';

const EXPECTED = 'T, t, Y, y, F, f, N, n, ?, space or NUL in a 1-byte logical field';

/**
 * Decodes an `L` field. `T t Y y` are true, `F f N n` are false, `?`, space and NUL are empty.
 * Any other byte is `DBF_LOGICAL_INVALID` at `offset`. `offset` is absolute in `src`.
 */
export function decodeLogical(bytes: Uint8Array, offset: number, src: Source): Decoded<boolean> {
  if (bytes.length !== 1) {
    return {
      kind: 'invalid',
      diagnostics: [makeDiag(src, 'DBF_LOGICAL_INVALID', offset, EXPECTED, bytes)],
    };
  }
  const b = bytes[0] ?? 0;
  switch (b) {
    case 0x54: // T
    case 0x74: // t
    case 0x59: // Y
    case 0x79: // y
      return { kind: 'value', value: true, diagnostics: [] };
    case 0x46: // F
    case 0x66: // f
    case 0x4e: // N
    case 0x6e: // n
      return { kind: 'value', value: false, diagnostics: [] };
    case 0x3f: // ?
    case 0x20: // space
    case 0x00: // NUL
      return { kind: 'empty' };
    default:
      return {
        kind: 'invalid',
        diagnostics: [makeDiag(src, 'DBF_LOGICAL_INVALID', offset, EXPECTED, bytes)],
      };
  }
}
