import { expect, it } from 'vitest';
import { codesOf, descriptor, parseOk, table } from './helpers.js';

// R3.4: a Clipper C field of 300 bytes stores 44 in byte 16 and 1 in byte 17.
it('clipper-c-field-over-255: reports DBF_FIELD_LENGTH_EXTENDED and reads 300 bytes', () => {
  const text = 'x'.repeat(300);
  const bytes = table({
    version: 0x03,
    count: 1,
    recordLength: 301,
    descriptors: [descriptor('NOTE', 'C', 44, 1)],
    body: [0x20, ...Array.from(text, (c) => c.charCodeAt(0)), 0x1a],
  });
  const { table: t, warnings } = parseOk(bytes);
  expect(codesOf(warnings)).toEqual(['DBF_FIELD_LENGTH_EXTENDED']);
  expect(warnings[0]?.offset).toBe(32);
  expect(t.columns[0]?.length).toBe(300);
  expect(t.columns[0]?.decimals).toBe(0);
  expect(t.rows).toEqual([{ deleted: false, values: [text] }]);
});
