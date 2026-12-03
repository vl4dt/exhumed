// Verdict derivation (requirements 10.1, 10.2, 13.6). Pure, total, never throws.
import type { AccessFileReport, Report } from '@exhumed/core';
import type { Verdict } from '../strings.js';

export type VerdictInput =
  | { format: 'DBF'; report: Report }
  | { format: 'ACCESS'; fileReport: AccessFileReport; tableReports: readonly Report[] };

/**
 * UNREADABLE when the outcome is UNREADABLE. Otherwise RECOVERED_WITH_WARNINGS
 * when the file report or any table report has a warning count above 0.
 * Otherwise RECOVERED.
 */
export function deriveVerdict(input: VerdictInput): Verdict {
  if (input.format === 'DBF') {
    if (input.report.outcome === 'UNREADABLE') return 'UNREADABLE';
    return input.report.summary.warningCount > 0 ? 'RECOVERED_WITH_WARNINGS' : 'RECOVERED';
  }
  if (input.fileReport.outcome === 'UNREADABLE') return 'UNREADABLE';
  if (input.fileReport.summary.warningCount > 0) return 'RECOVERED_WITH_WARNINGS';
  for (const table of input.tableReports) {
    if (table.summary.warningCount > 0) return 'RECOVERED_WITH_WARNINGS';
  }
  return 'RECOVERED';
}
