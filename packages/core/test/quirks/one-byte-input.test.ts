import { expect, it } from 'vitest';
import { parseDbf } from '../../src/dbf-parse.js';

// R2.1
it('one-byte-input: reports DBF_HEADER_TRUNCATED at offset 1', () => {
  const result = parseDbf(new Uint8Array([0x03]));
  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(result.error.code).toBe('DBF_HEADER_TRUNCATED');
  expect(result.error.offset).toBe(1);
  expect(result.error.found).toBe('1');
});
