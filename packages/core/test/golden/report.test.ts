// Golden report-text tests (verification-report task 20.2).
//
// `renderReportText` output for `exhumeDbf` over fixed synthetic inputs is compared byte for
// byte with the committed `<case>.report.txt`. Runs under Node, the edge runtime, and a browser.
// Update deliberately with `npm run golden:update` and review the diff.

import { describe, expect, it } from 'vitest';
import { exhumeDbf, renderReportText } from '../../src/index.js';
import { goldenInputs } from './inputs.js';
import ledger from './ledger.report.txt?raw';
import notes from './notes.report.txt?raw';

const goldens: Readonly<Record<string, string>> = { ledger, notes };

describe('golden report text', () => {
  describe.each(Object.entries(goldens))('%s', (name, expected) => {
    it('rendered report equals the committed golden text', () => {
      const input = goldenInputs[name];
      expect(input).toBeDefined();
      if (input === undefined) return;
      const actual = renderReportText(exhumeDbf(input.dbf, input.memo).report);
      expect(actual).toBe(expected);
    });
  });
});
