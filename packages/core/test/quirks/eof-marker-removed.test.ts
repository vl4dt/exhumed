import { expect, it } from 'vitest';
import { ascii, codesOf, descriptor, parseOk, table } from './helpers.js';

// R6.8 (amended by eof-marker-and-offset-wording): the file ends exactly after the last whole
// record, so the trailing 0x1A marker is absent. The record is returned and one warning is raised.
it('eof-marker-removed: reports DBF_EOF_MARKER_MISSING when the trailing 0x1A is cut off', () => {
  const bytes = table({
    version: 0x03,
    count: 1,
    recordLength: 4,
    descriptors: [descriptor('ID', 'C', 3, 0)],
    body: [0x20, ...ascii('abc')],
  });
  const { table: t, warnings } = parseOk(bytes);
  expect(codesOf(warnings)).toEqual(['DBF_EOF_MARKER_MISSING']);
  // Header 65 bytes, one record of 4: the marker belongs at offset 69, which is the input length.
  expect(warnings[0]?.offset).toBe(69);
  expect(warnings[0]?.offset).toBe(bytes.length);
  expect(t.rows).toEqual([{ deleted: false, values: ['abc'] }]);
});
