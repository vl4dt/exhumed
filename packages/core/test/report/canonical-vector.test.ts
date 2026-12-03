import { expect, it } from 'vitest';
import { sha256Hex } from '../../src/hash/sha256.js';
import { encodeColumnHeader, encodeValue } from '../../src/report/canonical.js';
import { columnChecksum } from '../../src/report/checksum.js';
import type { DbfValue } from '../../src/dbf/types.js';

// Validates: Requirements 7.5, 7.3

// Hand-derived stream for a `number` column of three rows [0, null, -0].
//   header  "exhumed.column.v1:number:3\n" in ASCII
//   row 1   0x02 + 00 00 00 00 00 00 00 00   (number 0, big-endian binary64)
//   row 2   0x00                             (null)
//   row 3   0x02 + 00 00 00 00 00 00 00 00   (-0 folded to +0)
const EXPECTED_HEX =
  '657868756d65642e636f6c756d6e2e76313a6e756d6265723a330a' + // header
  '020000000000000000' +
  '00' +
  '020000000000000000';

// SHA-256 of the bytes above, computed with an independent tool (shasum -a 256).
const EXPECTED_DIGEST = 'f527c19536c2e94df401d23a21f85249bfa1ed37c52ef1723cd36b2cd2ffb0cc';

function toHex(bytes: Uint8Array): string {
  let out = '';
  for (const b of bytes) out += b.toString(16).padStart(2, '0');
  return out;
}

function stream(values: DbfValue[]): Uint8Array {
  const parts = [encodeColumnHeader('number', values.length), ...values.map(encodeValue)];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

it('canonical-vector-zero-null-negative-zero', () => {
  const bytes = stream([0, null, -0]);
  expect(toHex(bytes)).toBe(EXPECTED_HEX);
  expect(sha256Hex(bytes)).toBe(EXPECTED_DIGEST);
});

it('canonical-vector-column-checksum-matches-digest', () => {
  expect(columnChecksum('number', [0, null, -0])).toBe(EXPECTED_DIGEST);
});

it('canonical-vector-negative-zero-equals-positive-zero', () => {
  expect(toHex(stream([0, null, -0]))).toBe(toHex(stream([0, null, 0])));
  expect(sha256Hex(stream([0, null, -0]))).toBe(sha256Hex(stream([0, null, 0])));
});
