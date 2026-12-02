import type { Decoded } from './decoded.js';

/**
 * `RAW`: the field bytes, for an unknown type or an invalid length (R3.7, R3.8). The
 * diagnostic for the column was raised once at the descriptor, so none is raised here.
 * The result is a copy and does not alias the input (R11.6).
 */
export function decodeRaw(bytes: Uint8Array): Decoded<Uint8Array> {
  return { kind: 'value', value: bytes.slice(), diagnostics: [] };
}
