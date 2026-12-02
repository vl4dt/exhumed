import { expect, it } from 'vitest';
import { ascii, codesOf, descriptor, parseOk, table } from './helpers.js';

// R6.1: a VFP table whose declared header length ends at the terminator has no 263-byte
// backlink area. The declared length selects that case, so no mismatch is reported.
it('vfp-header-without-backlink: no DBF_HEADER_LENGTH_MISMATCH and the record is read', () => {
  const bytes = table({
    version: 0x30,
    count: 1,
    recordLength: 4,
    descriptors: [descriptor('ID', 'C', 3, 0)],
    body: [0x20, ...ascii('abc'), 0x1a],
  });
  const { table: t, warnings } = parseOk(bytes);
  expect(codesOf(warnings)).toEqual([]);
  expect(t.header.computed.headerLength).toBe(65);
  expect(t.rows).toEqual([{ deleted: false, values: ['abc'] }]);
});
