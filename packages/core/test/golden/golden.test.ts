// Golden-file tests (task 17.4).
//
// `parseDbf` output over fixed synthetic inputs is serialized to JSON and compared as text with
// the committed `<case>.json`. The same file runs under Node, the edge runtime, and a browser
// (see vitest.config.ts and vitest.browser.config.ts), so the output must not vary by runtime.
// A difference fails the test; update the golden files deliberately with `npm run golden:update`
// and review the diff.

import { describe, expect, it } from 'vitest';
import { parseDbf } from '../../src/dbf-parse.js';
import codepage1252 from './codepage-cp1252.json?raw';
import codepage437 from './codepage-cp437.json?raw';
import codepage850 from './codepage-cp850.json?raw';
import codepage852 from './codepage-cp852.json?raw';
import codepage866 from './codepage-cp866.json?raw';
import headerTruncated from './header-truncated.json?raw';
import { goldenInputs } from './inputs.js';
import ledgerCount from './ledger-count-0xffffffff.json?raw';
import ledgerTruncated from './ledger-truncated-mid-record.json?raw';
import ledger from './ledger.json?raw';
import notes from './notes.json?raw';
import { serializeGolden } from './serialize.js';
import stock from './stock.json?raw';

const goldens: Readonly<Record<string, string>> = {
  ledger,
  notes,
  stock,
  'ledger-truncated-mid-record': ledgerTruncated,
  'ledger-count-0xffffffff': ledgerCount,
  'header-truncated': headerTruncated,
  'codepage-cp437': codepage437,
  'codepage-cp850': codepage850,
  'codepage-cp1252': codepage1252,
  'codepage-cp852': codepage852,
  'codepage-cp866': codepage866,
};

describe('golden files', () => {
  it('has a golden file for every input and an input for every golden file', () => {
    expect(Object.keys(goldens).sort()).toEqual(Object.keys(goldenInputs).sort());
  });

  describe.each(Object.entries(goldenInputs))('%s', (name, input) => {
    it('serialized parseDbf output equals the committed golden text', () => {
      const actual = serializeGolden(parseDbf(input.dbf, input.memo));
      expect(actual).toBe(goldens[name]);
    });
  });
});
