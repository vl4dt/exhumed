import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { formatAccessSummaryLine, formatSummaryLine } from '../src/messages.js';
import type { RunOutcome } from '../src/outcome.js';

// Feature: access-surfaces, Property 13: The CLI's Access summary line caps printed paths at 10.
// **Validates: Requirements 4.5**
//
// The outcome phrase comes from the existing OUTCOME_PHRASES map. That map is not exported, so
// it is read through formatSummaryLine, which renders `<phrase>. Files written: none.` for an
// empty list. No phrase text is copied into this file.

const CAP = 10;

const arbOutcome = fc.constantFrom<RunOutcome>(
  'RECOVERED_CLEAN',
  'RECOVERED_WITH_WARNINGS',
  'UNREADABLE',
  'USAGE_ERROR',
);

function phraseFor(outcome: RunOutcome): string {
  const suffix = '. Files written: none.';
  const line = formatSummaryLine(outcome, []);
  expect(line.endsWith(suffix)).toBe(true);
  return line.slice(0, line.length - suffix.length);
}

// Each path carries its index, so paths are pairwise distinct and none is a substring of
// another (the index is followed by a dash). Stems exclude commas, spaces, and newlines.
const arbPaths = fc
  .array(fc.stringMatching(/^[A-Za-z0-9_]{1,8}$/), { minLength: 0, maxLength: 40 })
  .map((stems) => stems.map((stem, i) => `/out/t${i}-${stem}.csv`));

const arbTableCount = fc.integer({ min: 0, max: 1000 });

const OMITTED = /(\d+) further paths? omitted/u;

describe('formatAccessSummaryLine caps printed paths at 10', () => {
  it('states the outcome phrase, the table count, and the file count', () => {
    fc.assert(
      fc.property(arbOutcome, arbTableCount, arbPaths, (outcome, tableCount, paths) => {
        const line = formatAccessSummaryLine(outcome, tableCount, paths);
        expect(line.startsWith(`${phraseFor(outcome)}. Tables recovered: ${tableCount}. `)).toBe(
          true,
        );
        expect(line).toContain(`Files written: ${paths.length}.`);
      }),
    );
  });

  it('prints exactly min(n, 10) paths, the first ones, in order', () => {
    fc.assert(
      fc.property(arbOutcome, arbTableCount, arbPaths, (outcome, tableCount, paths) => {
        const line = formatAccessSummaryLine(outcome, tableCount, paths);
        const shown = paths.slice(0, CAP);
        const hidden = paths.slice(CAP);
        let from = 0;
        for (const p of shown) {
          const at = line.indexOf(p, from);
          expect(at).toBeGreaterThanOrEqual(from);
          from = at + p.length;
        }
        for (const p of hidden) expect(line).not.toContain(p);
        expect(line.match(/\/out\/t\d+-/gu)?.length ?? 0).toBe(Math.min(paths.length, CAP));
      }),
    );
  });

  it('adds the omitted clause iff n > 10, with k = n - 10', () => {
    fc.assert(
      fc.property(arbOutcome, arbTableCount, arbPaths, (outcome, tableCount, paths) => {
        const line = formatAccessSummaryLine(outcome, tableCount, paths);
        const match = OMITTED.exec(line);
        if (paths.length > CAP) {
          expect(match).not.toBeNull();
          expect(Number(match?.[1])).toBe(paths.length - CAP);
        } else {
          expect(match).toBeNull();
          expect(line).not.toMatch(/omitted/u);
        }
      }),
    );
  });

  it('is a single line when no path contains a newline', () => {
    fc.assert(
      fc.property(arbOutcome, arbTableCount, arbPaths, (outcome, tableCount, paths) => {
        const line = formatAccessSummaryLine(outcome, tableCount, paths);
        expect(line).not.toMatch(/[\r\n]/u);
      }),
    );
  });
});
