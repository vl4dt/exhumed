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
  // A zero-column file cannot carry a marker (a 0x1A would read as a record), so the input ends
  // at Record_End: 32-byte header + terminator + two one-byte records = 35.
  expect(codesOf(warnings)).toEqual(['DBF_NO_FIELDS', 'DBF_EOF_MARKER_MISSING']);
  expect(warnings[0]?.offset).toBe(32);
  expect(warnings[1]?.offset).toBe(bytes.length);
  expect(warnings[1]?.offset).toBe(35);
  expect(t.columns).toEqual([]);
  expect(t.header.computed.recordLength).toBe(1);
  expect(t.rows).toEqual([
    { deleted: false, values: [] },
    { deleted: true, values: [] },
  ]);
});
