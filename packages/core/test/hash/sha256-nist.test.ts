import { expect, it } from 'vitest';
import { sha256Hex } from '../../src/hash/sha256.js';

// R8.4: published FIPS 180-4 / NIST CAVP example digests.
function ascii(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i);
  return out;
}

it('sha256-nist-empty', () => {
  expect(sha256Hex(new Uint8Array(0))).toBe(
    'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
  );
});

it('sha256-nist-abc', () => {
  expect(sha256Hex(ascii('abc'))).toBe(
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
  );
});

it('sha256-nist-448-bit', () => {
  expect(sha256Hex(ascii('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'))).toBe(
    '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
  );
});

it('sha256-nist-million-a', () => {
  const bytes = new Uint8Array(1_000_000);
  bytes.fill(0x61);
  expect(sha256Hex(bytes)).toBe('cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0');
});
