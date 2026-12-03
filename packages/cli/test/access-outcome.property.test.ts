// Feature: access-surfaces, Property 12: The Access exit code reflects the worst outcome across
// file and tables.
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import type { AccessFileReport, Report } from '@exhumed/core';
import { resolveAccessOutcome } from '../src/access-outcome.js';
import { arbAccessExhumation, arbReport } from './arbitraries.js';

/** Rank per component: clean 0, warnings 1, unreadable 2. The exit code is the max rank. */
const EXIT_CLEAN = 0;
const EXIT_WARNINGS = 1;
const EXIT_UNREADABLE = 2;

function withFileWarnings(file: AccessFileReport, warningCount: number): AccessFileReport {
  return { ...file, summary: { ...file.summary, warningCount } };
}

function withTableWarnings(report: Report, warningCount: number): Report {
  return { ...report, summary: { ...report.summary, warningCount } };
}

type Scenario = {
  file: AccessFileReport;
  tables: Report[];
  expected: 'RECOVERED_CLEAN' | 'RECOVERED_WITH_WARNINGS' | 'UNREADABLE';
};

const arbTables: fc.Arbitrary<Report[]> = fc.array(arbReport, { maxLength: 5 });
const arbPositive: fc.Arbitrary<number> = fc.integer({ min: 1, max: 50 });

/** Each branch targets one outcome so all three occur with meaningful frequency. */
const arbScenario: fc.Arbitrary<Scenario> = fc.oneof(
  // Clean: readable file and every table at zero warnings.
  fc.tuple(arbAccessExhumation, arbTables).map(([ex, tables]): Scenario => ({
    file: { ...withFileWarnings(ex.fileReport, 0), outcome: 'RECOVERED' },
    tables: tables.map((t) => withTableWarnings(t, 0)),
    expected: 'RECOVERED_CLEAN',
  })),
  // File-level warning only.
  fc.tuple(arbAccessExhumation, arbTables, arbPositive).map(([ex, tables, n]): Scenario => ({
    file: { ...withFileWarnings(ex.fileReport, n), outcome: 'RECOVERED' },
    tables: tables.map((t) => withTableWarnings(t, 0)),
    expected: 'RECOVERED_WITH_WARNINGS',
  })),
  // Exactly one table with a warning, file clean.
  fc
    .tuple(
      arbAccessExhumation,
      fc.array(arbReport, { minLength: 1, maxLength: 5 }),
      arbPositive,
      fc.nat(),
    )
    .map(([ex, tables, n, pick]): Scenario => {
      const at = pick % tables.length;
      return {
        file: { ...withFileWarnings(ex.fileReport, 0), outcome: 'RECOVERED' },
        tables: tables.map((t, i) => withTableWarnings(t, i === at ? n : 0)),
        expected: 'RECOVERED_WITH_WARNINGS',
      };
    }),
  // Unreadable file wins over any warning counts on file or tables.
  fc
    .tuple(arbAccessExhumation, arbTables, fc.nat({ max: 50 }), fc.nat({ max: 50 }))
    .map(([ex, tables, fileN, tableN]): Scenario => ({
      file: { ...withFileWarnings(ex.fileReport, fileN), outcome: 'UNREADABLE' },
      tables: tables.map((t) => withTableWarnings(t, tableN)),
      expected: 'UNREADABLE',
    })),
);

const EXPECTED_EXIT = {
  RECOVERED_CLEAN: EXIT_CLEAN,
  RECOVERED_WITH_WARNINGS: EXIT_WARNINGS,
  UNREADABLE: EXIT_UNREADABLE,
} as const;

describe('resolveAccessOutcome', () => {
  // **Validates: Requirements 5.1, 5.2, 5.3**
  it('maps unreadable, warning, and clean results to exit codes 2, 1, and 0', () => {
    fc.assert(
      fc.property(arbScenario, ({ file, tables, expected }) => {
        const result = resolveAccessOutcome(file, tables);
        expect(result.outcome).toBe(expected);
        expect(result.exitCode).toBe(EXPECTED_EXIT[expected]);
      }),
    );
  });

  // **Validates: Requirements 5.1, 5.2, 5.3**
  it('exit code equals the maximum rank over the file and every table', () => {
    fc.assert(
      fc.property(arbScenario, ({ file, tables }) => {
        const fileRank =
          file.outcome === 'UNREADABLE'
            ? EXIT_UNREADABLE
            : file.summary.warningCount > 0
              ? EXIT_WARNINGS
              : EXIT_CLEAN;
        const tableRanks = tables.map((t) =>
          t.summary.warningCount > 0 ? EXIT_WARNINGS : EXIT_CLEAN,
        );
        const oracle = Math.max(fileRank, ...tableRanks);
        expect(resolveAccessOutcome(file, tables).exitCode).toBe(oracle);
      }),
    );
  });

  // **Validates: Requirements 5.1, 5.2, 5.3**
  it('holds for reports taken unmodified from generated Access exhumations', () => {
    fc.assert(
      fc.property(arbAccessExhumation, (ex) => {
        const result = resolveAccessOutcome(ex.fileReport, ex.tableReports);
        const anyWarning =
          ex.fileReport.summary.warningCount > 0 ||
          ex.tableReports.some((t) => t.summary.warningCount > 0);
        const expected = !ex.ok ? EXIT_UNREADABLE : anyWarning ? EXIT_WARNINGS : EXIT_CLEAN;
        expect(result.exitCode).toBe(expected);
      }),
    );
  });
});
