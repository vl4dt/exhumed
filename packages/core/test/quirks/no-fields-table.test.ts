import { expect, it } from 'vitest';
import { codesOf, parseOk, table } from './helpers.js';

// R3.11: zero descriptors is a valid result. Each remaining byte is one record of length 1.
it('no-fields-table: reports DBF_NO_FIELDS at offset 32 and returns rows without values', () => {
  const bytes = table({
    version: 0x03,
    count: 2,
    recordLength: 1,
    descriptors: [],
    body: [0x20, 0x2a],
  });
  const { table: t, warnings } = parseOk(bytes);
  expect(codesOf(warnings)).toEqual(['DBF_NO_FIELDS']);
  expect(warnings[0]?.offset).toBe(32);
  expect(t.columns).toEqual([]);
  expect(t.header.computed.recordLength).toBe(1);
  expect(t.rows).toEqual([
    { deleted: false, values: [] },
    { deleted: true, values: [] },
  ]);
});
