import { expect, it, vi } from 'vitest';
import { ascii } from '../quirks/helpers.js';
import { covers, parse, single } from './covers.js';

// DBF_INTERNAL_ERROR is the defect guard (R11.10). No input reaches it, because the guard exists
// for defects. The seam is vi.mock on an internal module, in this file only: parseHeader is
// replaced by a function that returns undefined, which makes parseDbf dereference undefined
// and fail with a TypeError. src/ is untouched and keeps its guard and its single code path.
vi.mock('../../src/dbf/header.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/dbf/header.js')>();
  return { ...actual, parseHeader: () => undefined };
});

it('DBF_INTERNAL_ERROR: an internal defect is reported, not propagated', () => {
  const result = parse(single('C', ascii('a')));
  const diagnostic = covers('DBF_INTERNAL_ERROR', result);
  expect(result.ok).toBe(false);
  expect(diagnostic.offset).toBe(0);
  expect(diagnostic.expected).not.toBe('');
  expect(diagnostic.found).not.toBe('');
});
