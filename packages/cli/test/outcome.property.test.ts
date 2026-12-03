import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { resolveOutcome } from '../src/outcome.js';
import type { RunOutcome } from '../src/outcome.js';
import { arbRunOutcomeInput } from './arbitraries.js';
import type { RunOutcomeInput } from './arbitraries.js';

/** The four-row mapping table from design.md "Outcome and exit code", restated independently. */
function expected(input: RunOutcomeInput): { outcome: RunOutcome; exitCode: number } {
  if (input.kind === 'usage-error') return { outcome: 'USAGE_ERROR', exitCode: 64 };
  if (!input.exhumation.ok) return { outcome: 'UNREADABLE', exitCode: 2 };
  if (input.exhumation.report.summary.warningCount === 0) {
    return { outcome: 'RECOVERED_CLEAN', exitCode: 0 };
  }
  return { outcome: 'RECOVERED_WITH_WARNINGS', exitCode: 1 };
}

describe('resolveOutcome', () => {
  // Feature: cli, Property 12: Outcome and exit code are a total, exclusive function of the run's result
  // **Validates: Requirements 5.1, 5.2, 5.3, 5.4**
  it('maps every run result to exactly one outcome and exit code', () => {
    fc.assert(
      fc.property(arbRunOutcomeInput, (input) => {
        expect(resolveOutcome(input)).toEqual(expected(input));
      }),
      { numRuns: 200 },
    );
  });
});
