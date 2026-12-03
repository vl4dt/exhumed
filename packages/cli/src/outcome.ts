import type { Exhumation } from '@exhumed/core';

export type RunOutcome =
  'RECOVERED_CLEAN' | 'RECOVERED_WITH_WARNINGS' | 'UNREADABLE' | 'USAGE_ERROR';

export type RunOutcomeInput =
  { kind: 'usage-error' } | { kind: 'exhumation'; exhumation: Exhumation };

/** Pure four-row lookup: usage error, unreadable, recovered clean, recovered with warnings. */
export function resolveOutcome(input: RunOutcomeInput): { outcome: RunOutcome; exitCode: number } {
  if (input.kind === 'usage-error') return { outcome: 'USAGE_ERROR', exitCode: 64 };
  if (!input.exhumation.ok) return { outcome: 'UNREADABLE', exitCode: 2 };
  if (input.exhumation.report.summary.warningCount === 0) {
    return { outcome: 'RECOVERED_CLEAN', exitCode: 0 };
  }
  return { outcome: 'RECOVERED_WITH_WARNINGS', exitCode: 1 };
}
