import type { DbfValue } from '../dbf/types.js';
import { createSha256 } from '../hash/sha256.js';
import { encodeColumnHeader, encodeDeletionHeader, encodeValue } from './canonical.js';

const DELETED_BYTE = Uint8Array.of(0x01);
const LIVE_BYTE = Uint8Array.of(0x00);

/**
 * SHA-256 of the canonical stream for one column: the column header, then each value's
 * encoding in row order. Zero rows hash the header only.
 */
export function columnChecksum(normalizedType: string, values: readonly DbfValue[]): string {
  const hasher = createSha256();
  hasher.update(encodeColumnHeader(normalizedType, values.length));
  for (const value of values) {
    hasher.update(encodeValue(value));
  }
  return hasher.digestHex();
}

/**
 * SHA-256 of the deletion stream: the deletion header, then one byte per row (0x01 deleted,
 * 0x00 otherwise). The caller returns `null` instead of calling this when the source format
 * has no deletion concept.
 */
export function deletionFlagsChecksum(deletedFlags: readonly boolean[]): string {
  const hasher = createSha256();
  hasher.update(encodeDeletionHeader(deletedFlags.length));
  for (const deleted of deletedFlags) {
    hasher.update(deleted ? DELETED_BYTE : LIVE_BYTE);
  }
  return hasher.digestHex();
}
