import { expect, it } from 'vitest';
import { ascii, codesOf, descriptor, parseOk, table } from './helpers.js';

// R11.8: the declared count is compared, never used as a bound.
it('declared-record-count-0xffffffff: reports DBF_RECORD_COUNT_MISMATCH and returns the computed rows', () => {
  const bytes = table({
    version: 0x03,
    count: 0xffffffff,
    recordLength: 4,
    descriptors: [descriptor('ID', 'C', 3, 0)],
    body: [0x20, ...ascii('one'), 0x20, ...ascii('two'), 0x1a],
  });
  const { table: t, warnings } = parseOk(bytes);
  expect(codesOf(warnings)).toEqual(['DBF_RECORD_COUNT_MISMATCH']);
  expect(warnings[0]?.offset).toBe(4);
  expect(warnings[0]?.expected).toBe('2');
  expect(warnings[0]?.found).toBe('4294967295');
  expect(t.header.declared.recordCount).toBe(0xffffffff);
  expect(t.rows.length).toBe(2);
});
