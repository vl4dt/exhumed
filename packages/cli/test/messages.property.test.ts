import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { formatSummaryLine } from '../src/messages.js';

// Run_Outcome keywords use the product.md terminology. Clean and with-warnings runs both
// report "recovered"; the with-warnings line additionally must not claim "verified" clean
// status, so only the shared keyword is asserted here.
const OUTCOME_KEYWORDS = {
  RECOVERED_CLEAN: 'recovered',
  RECOVERED_WITH_WARNINGS: 'recovered',
  UNREADABLE: 'unreadable',
  USAGE_ERROR: 'usage',
} as const;

type OutcomeName = keyof typeof OUTCOME_KEYWORDS;

const arbOutcome = fc.constantFrom<OutcomeName>(
  'RECOVERED_CLEAN',
  'RECOVERED_WITH_WARNINGS',
  'UNREADABLE',
  'USAGE_ERROR',
);

const arbStem = fc.stringMatching(/^[A-Za-z0-9_-]{1,8}$/);
const arbDir = fc
  .array(fc.stringMatching(/^[A-Za-z0-9_-]{1,6}$/), { minLength: 1, maxLength: 3 })
  .map((parts) => `/${parts.join('/')}`);

// The three Output_Set paths share a directory and stem and differ by suffix, so none is a
// substring of another. A subset of them is the "written" set.
const arbPaths = fc.tuple(arbDir, arbStem).map(([dir, stem]) => ({
  csv: `${dir}/${stem}.csv`,
  reportJson: `${dir}/${stem}.report.json`,
  reportText: `${dir}/${stem}.report.txt`,
}));

const arbWritten = fc
  .tuple(arbPaths, fc.subarray(['csv', 'reportJson', 'reportText'] as const))
  .map(([paths, keys]) => ({
    all: Object.values(paths),
    written: keys.map((k) => paths[k]),
  }));

describe('formatSummaryLine', () => {
  // Feature: cli, Property 13: The stdout summary line names the outcome and every written path, nothing else
  // **Validates: Requirements 5.5**
  it('names the outcome keyword and every written path, and no unwritten path', () => {
    fc.assert(
      fc.property(arbOutcome, arbWritten, (outcome, { all, written }) => {
        const line = formatSummaryLine(outcome, written);
        expect(line.toLowerCase()).toContain(OUTCOME_KEYWORDS[outcome]);
        for (const path of written) {
          expect(line).toContain(path);
        }
        for (const path of all.filter((p) => !written.includes(p))) {
          expect(line).not.toContain(path);
        }
        // One line: no embedded line break.
        expect(line).not.toMatch(/[\r\n]/);
      }),
      { numRuns: 100 },
    );
  });
});
