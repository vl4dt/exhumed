// Property 21: The Verdict is a total, three-way function of outcome and warning counts.
// Validates: Requirements 10.1, 10.2, 13.6
//
// Chosen signature (design gives none), implemented in src/model/verdict.ts by task 26.2:
//   deriveVerdict(input:
//     | { format: 'DBF'; report: Report }
//     | { format: 'ACCESS'; fileReport: AccessFileReport; tableReports: readonly Report[] }
//   ): Verdict
// Rule, matching packages/cli/src/outcome.ts and access-outcome.ts: UNREADABLE first, then any
// warning in the file report or any table report, then clean.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { exhumeAccess, exhumeDbf } from '@exhumed/core';
import type { AccessFileReport, Report } from '@exhumed/core';
import { deriveVerdict } from '../../src/model/verdict.js';
import { strings } from '../../src/strings.js';
import type { Verdict } from '../../src/strings.js';

type VerdictInput = Parameters<typeof deriveVerdict>[0];

const samplesDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'samples');
const sample = (...parts: string[]): Uint8Array =>
  new Uint8Array(readFileSync(join(samplesDir, ...parts)));

// Real reports act as templates. Generated values override only the fields the rule reads.
const dbfTemplate: Report = exhumeDbf(sample('dbf', 'standalone', 'SAMPLE.DBF')).report;
const accessTemplate = exhumeAccess(sample('access', 'jackcess', 'testV2007.accdb'));
const fileTemplate: AccessFileReport = accessTemplate.fileReport;

const ALL_VERDICTS: readonly Verdict[] = ['RECOVERED', 'RECOVERED_WITH_WARNINGS', 'UNREADABLE'];

const outcomeArb = fc.constantFrom('RECOVERED', 'UNREADABLE') as fc.Arbitrary<Report['outcome']>;
const countArb = fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 1_000_000 }));

const reportArb: fc.Arbitrary<Report> = fc
  .record({ outcome: outcomeArb, warningCount: countArb, errorCount: countArb })
  .map(({ outcome, warningCount, errorCount }) => ({
    ...dbfTemplate,
    outcome,
    summary: { ...dbfTemplate.summary, warningCount, errorCount },
  }));

const fileReportArb: fc.Arbitrary<AccessFileReport> = fc
  .record({ outcome: outcomeArb, warningCount: countArb, errorCount: countArb })
  .map(({ outcome, warningCount, errorCount }) => ({
    ...fileTemplate,
    outcome,
    summary: { ...fileTemplate.summary, warningCount, errorCount },
  }));

const inputArb: fc.Arbitrary<VerdictInput> = fc.oneof(
  reportArb.map((report): VerdictInput => ({ format: 'DBF', report })),
  fc
    .record({
      fileReport: fileReportArb,
      tableReports: fc.array(reportArb, { maxLength: 6 }),
    })
    .map((v): VerdictInput => ({ format: 'ACCESS', ...v })),
);

/** Reference restatement of the CLI rule. */
function reference(input: VerdictInput): Verdict {
  if (input.format === 'DBF') {
    if (input.report.outcome === 'UNREADABLE') return 'UNREADABLE';
    return input.report.summary.warningCount > 0 ? 'RECOVERED_WITH_WARNINGS' : 'RECOVERED';
  }
  if (input.fileReport.outcome === 'UNREADABLE') return 'UNREADABLE';
  if (
    input.fileReport.summary.warningCount > 0 ||
    input.tableReports.some((r) => r.summary.warningCount > 0)
  ) {
    return 'RECOVERED_WITH_WARNINGS';
  }
  return 'RECOVERED';
}

const TEXT: Readonly<Record<Verdict, string>> = {
  RECOVERED: 'RECOVERED',
  RECOVERED_WITH_WARNINGS: 'RECOVERED WITH WARNINGS',
  UNREADABLE: 'UNREADABLE',
};

describe('Property 21: Verdict derivation', () => {
  // Feature: web-app, Property 21: The Verdict is a total, three-way function of outcome and warning counts
  it('is total, agrees with the CLI rule, and maps to exact strings.verdict text', () => {
    fc.assert(
      fc.property(inputArb, (input) => {
        let verdict: Verdict | undefined;
        expect(() => {
          verdict = deriveVerdict(input);
        }).not.toThrow();
        expect(ALL_VERDICTS).toContain(verdict);
        if (verdict === undefined) return;
        expect(verdict).toBe(reference(input));
        expect(strings.verdict[verdict]).toBe(TEXT[verdict]);
      }),
      { numRuns: 300 },
    );
  });

  // Feature: web-app, Property 21: The Verdict is a total, three-way function of outcome and warning counts
  it('an UNREADABLE outcome wins over any warning count', () => {
    fc.assert(
      fc.property(fileReportArb, fc.array(reportArb, { maxLength: 4 }), (file, tables) => {
        const input: VerdictInput = {
          format: 'ACCESS',
          fileReport: { ...file, outcome: 'UNREADABLE' },
          tableReports: tables,
        };
        expect(deriveVerdict(input)).toBe('UNREADABLE');
      }),
      { numRuns: 100 },
    );
  });

  // Feature: web-app, Property 21: The Verdict is a total, three-way function of outcome and warning counts
  it('one warning in any single table report is enough for RECOVERED_WITH_WARNINGS', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 5 }),
        fc.integer({ min: 0, max: 5 }),
        fc.integer({ min: 1, max: 100 }),
        (before, after, warnings) => {
          const clean: Report = {
            ...dbfTemplate,
            outcome: 'RECOVERED',
            summary: { ...dbfTemplate.summary, warningCount: 0 },
          };
          const noisy: Report = {
            ...clean,
            summary: { ...clean.summary, warningCount: warnings },
          };
          const input: VerdictInput = {
            format: 'ACCESS',
            fileReport: {
              ...fileTemplate,
              outcome: 'RECOVERED',
              summary: { ...fileTemplate.summary, warningCount: 0 },
            },
            tableReports: [
              ...Array.from({ length: before }, () => clean),
              noisy,
              ...Array.from({ length: after }, () => clean),
            ],
          };
          expect(deriveVerdict(input)).toBe('RECOVERED_WITH_WARNINGS');
        },
      ),
      { numRuns: 100 },
    );
  });

  describe('real core output', () => {
    const dbfFiles = [
      ['dbf', 'standalone', 'SAMPLE.DBF'],
      ['dbf', 'codebase', 'CITIES.DBF'],
    ];
    const accessFiles = [
      ['access', 'jackcess', 'testV2007.accdb'],
      ['access', 'jackcess', 'testV1997.mdb'],
      ['access', 'jackcess', 'unsupportedFieldsTestV2007.accdb'],
    ];

    it.each(dbfFiles)('dBase sample %s/%s/%s', (...parts) => {
      const report = exhumeDbf(sample(...parts)).report;
      const input: VerdictInput = { format: 'DBF', report };
      expect(deriveVerdict(input)).toBe(reference(input));
    });

    it.each(accessFiles)('Access sample %s/%s/%s', (...parts) => {
      const { fileReport, tableReports } = exhumeAccess(sample(...parts));
      const input: VerdictInput = { format: 'ACCESS', fileReport, tableReports };
      expect(deriveVerdict(input)).toBe(reference(input));
    });

    it('unreadable bytes give UNREADABLE for both formats', () => {
      const bytes = new Uint8Array(0);
      expect(deriveVerdict({ format: 'DBF', report: exhumeDbf(bytes).report })).toBe('UNREADABLE');
      const access = exhumeAccess(bytes);
      expect(
        deriveVerdict({
          format: 'ACCESS',
          fileReport: access.fileReport,
          tableReports: access.tableReports,
        }),
      ).toBe('UNREADABLE');
    });
  });
});
