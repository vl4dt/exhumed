import type { AccessFileReport, Report } from '@exhumed/core';
import type { RunOutcome } from './outcome.js';

/** Worst outcome across the file report and every table report. Pure; no I/O. */
export function resolveAccessOutcome(
  fileReport: AccessFileReport,
  tableReports: readonly Report[],
): { outcome: RunOutcome; exitCode: number } {
  if (fileReport.outcome === 'UNREADABLE') return { outcome: 'UNREADABLE', exitCode: 2 };
  if (
    fileReport.summary.warningCount > 0 ||
    tableReports.some((report) => report.summary.warningCount > 0)
  ) {
    return { outcome: 'RECOVERED_WITH_WARNINGS', exitCode: 1 };
  }
  return { outcome: 'RECOVERED_CLEAN', exitCode: 0 };
}
