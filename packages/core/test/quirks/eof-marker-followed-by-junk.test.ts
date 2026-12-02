import { expect, it } from 'vitest';
import { ascii, codesOf, descriptor, parseOk, table } from './helpers.js';

// R6.8: bytes after the 0x1A marker are reported, and are not read as a record. The junk plus
// the marker (3 bytes) is shorter than one record (4 bytes), so the record count is unchanged.
it('eof-marker-followed-by-junk: reports DBF_TRAILING_BYTES after the marker', () => {
  const bytes = table({
    version: 0x03,
    count: 1,
    recordLength: 4,
    descriptors: [descriptor('ID', 'C', 3, 0)],
    body: [0x20, ...ascii('abc'), 0x1a, 0xde, 0xad],
  });
  const { table: t, warnings } = parseOk(bytes);
  expect(codesOf(warnings)).toEqual(['DBF_TRAILING_BYTES']);
  // Header 65 bytes, one record of 4, marker at 69, junk from 70.
  expect(warnings[0]?.offset).toBe(70);
  expect(warnings[0]?.found).toBe('2');
  expect(t.rows).toEqual([{ deleted: false, values: ['abc'] }]);
});
