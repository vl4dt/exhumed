import { expect, it } from 'vitest';
import { codesOf, descriptor, parseOk, table } from './helpers.js';

// R3.9: the only descriptor is the hidden _NullFlags field. It has a descriptor, so
// DBF_NO_FIELDS does not apply, and it still counts toward the record length.
it('foxpro-nullflags-without-visible-columns: no columns, no DBF_NO_FIELDS, one row per record', () => {
  const bytes = table({
    version: 0x30,
    count: 2,
    recordLength: 2,
    descriptors: [descriptor('_NullFlags', '0', 1, 0, 0x05)],
    body: [0x20, 0x00, 0x2a, 0x00, 0x1a],
  });
  const { table: t, warnings } = parseOk(bytes);
  expect(codesOf(warnings)).toEqual([]);
  expect(codesOf(warnings)).not.toContain('DBF_NO_FIELDS');
  expect(t.columns).toEqual([]);
  expect(t.header.computed.recordLength).toBe(2);
  expect(t.rows).toEqual([
    { deleted: false, values: [] },
    { deleted: true, values: [] },
  ]);
});
