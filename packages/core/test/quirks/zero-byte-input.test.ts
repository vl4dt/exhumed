import { expect, it } from 'vitest';
import { parseDbf } from '../../src/dbf-parse.js';

// R2.1
it('zero-byte-input: reports DBF_HEADER_TRUNCATED at offset 0', () => {
  const result = parseDbf(new Uint8Array(0));
  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(result.error.code).toBe('DBF_HEADER_TRUNCATED');
  expect(result.error.offset).toBe(0);
  expect(result.error.expected).toBe('32');
});
