// Test-only reference for SHA-256 (Property 10). This is the only module under test/ that
// imports node:*. It is never imported by src/, and only the node vitest project runs the test
// that uses it (the edge and browser projects include test/golden only).
import { createHash } from 'node:crypto';

export function referenceSha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}
