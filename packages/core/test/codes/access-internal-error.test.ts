import { expect, it, vi } from 'vitest';
import { parseAccess } from '../../src/access-parse.js';
import { covers } from './covers.js';

// MDB_INTERNAL_ERROR is the defect guard (R13.8). No input reaches it, because the guard exists
// for defects. The seam is vi.mock on an internal module, in this file only:
// parseDatabaseDefinitionPage is replaced by a function that returns undefined, which makes
// parseAccess dereference undefined and fail with a TypeError. src/ is untouched.
vi.mock('../../src/access/header.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/access/header.js')>();
  return { ...actual, parseDatabaseDefinitionPage: () => undefined };
});

it('MDB_INTERNAL_ERROR: an internal defect is reported, not propagated', () => {
  const result = parseAccess(new Uint8Array(8192));
  const diagnostic = covers('MDB_INTERNAL_ERROR', result);
  expect(result.ok).toBe(false);
  expect(diagnostic.offset).toBe(0);
  expect(diagnostic.expected).not.toBe('');
  expect(diagnostic.found).not.toBe('');
});
