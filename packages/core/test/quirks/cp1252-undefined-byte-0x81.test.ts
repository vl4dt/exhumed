import { expect, it } from 'vitest';
import { ascii, codesOf, descriptor, parseOk, table } from './helpers.js';

// R9.4: 0x81 has no CP1252 mapping. It becomes U+FFFD, reported once at its absolute offset.
it('cp1252-undefined-byte-0x81: reports DBF_CODEPAGE_UNMAPPABLE_BYTE and substitutes U+FFFD', () => {
  const bytes = table({
    version: 0x03,
    count: 1,
    recordLength: 4,
    driver: 0x03,
    descriptors: [descriptor('NAME', 'C', 3, 0)],
    body: [0x20, ...ascii('a'), 0x81, ...ascii('b'), 0x1a],
  });
  const { table: t, warnings } = parseOk(bytes);
  expect(t.header.codepage).toBe('CP1252');
  expect(codesOf(warnings)).toEqual(['DBF_CODEPAGE_UNMAPPABLE_BYTE']);
  // Header 65 bytes, deletion flag at 65, field starts at 66, the 0x81 byte is at 67.
  expect(warnings[0]?.offset).toBe(67);
  expect(t.rows).toEqual([{ deleted: false, values: ['a\uFFFDb'] }]);
});
