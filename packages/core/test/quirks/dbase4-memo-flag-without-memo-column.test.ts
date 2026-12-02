import { expect, it } from 'vitest';
import { ascii, codesOf, descriptor, parseOk, table } from './helpers.js';

// R10.2: version 0x8B has the memo bit set, but the table has no memo column. The bit does not
// affect memo resolution. Only a supplied memo file is reported, as MEMO_FILE_UNUSED.
it('dbase4-memo-flag-without-memo-column: only a supplied memo file is reported, as MEMO_FILE_UNUSED', () => {
  const bytes = table({
    version: 0x8b,
    count: 1,
    recordLength: 6,
    descriptors: [descriptor('NAME', 'C', 5, 0)],
    body: [0x20, ...ascii('Alice'), 0x1a],
  });
  const without = parseOk(bytes);
  expect(codesOf(without.warnings)).toEqual([]);
  expect(without.table.rows).toEqual([{ deleted: false, values: ['Alice'] }]);

  const withMemo = parseOk(bytes, new Uint8Array(512));
  expect(codesOf(withMemo.warnings)).toEqual(['MEMO_FILE_UNUSED']);
  expect(withMemo.warnings[0]?.offset).toBe(0);
  expect(withMemo.table.rows).toEqual([{ deleted: false, values: ['Alice'] }]);
});
