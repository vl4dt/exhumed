// Smoke test for the ReportView generators (web-app, task 28.1).
// Validates: Requirements 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9, 10.10
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { explanationFor } from '@exhumed/core';
import {
  DIAGNOSTIC_PAGE_SIZE,
  REGISTERED_CODES,
  UNREGISTERED_CODES,
  arbAccessFileReport,
  arbDiagnosticEntry,
  arbHostileText,
  arbPagedAccessFileReport,
  arbPagedReport,
  arbReport,
  realAccessFileReport,
  realDbfReport,
  realUnreadableAccessFileReport,
  realUnreadableDbfReport,
} from './arbitraries.js';

describe('report-view arbitraries', () => {
  it('produces well-shaped reports and covers hostile text and unregistered codes', () => {
    const sawOutcome = new Set<string>();
    let sawMarkup = false;
    let sawLoneSurrogate = false;
    let sawUnregistered = false;
    let sawRegistered = false;
    let maxColumns = 0;
    let minColumns = Infinity;

    fc.assert(
      fc.property(arbReport, arbAccessFileReport, (report, access) => {
        expect(report.schemaVersion).toBe(1);
        expect(access.schemaVersion).toBe(2);
        expect(report.summary.errorCount + report.summary.warningCount).toBe(
          report.diagnostics.length,
        );
        expect(access.summary.tableCount).toBe(access.tables.length);
        sawOutcome.add(report.outcome);
        sawOutcome.add(access.outcome);
        maxColumns = Math.max(maxColumns, report.columns.length);
        minColumns = Math.min(minColumns, report.columns.length);
        for (const d of [...report.diagnostics, ...access.diagnostics]) {
          if (/<script>|onerror|&amp;/.test(d.message + d.found + d.expected)) sawMarkup = true;
          if (/[\ud800-\udfff]/.test(d.message)) sawLoneSurrogate = true;
          if (d.registered) sawRegistered = true;
          else sawUnregistered = true;
        }
      }),
      { numRuns: 200 },
    );

    expect([...sawOutcome].sort()).toEqual(['RECOVERED', 'UNREADABLE']);
    expect(minColumns).toBe(0);
    expect(maxColumns).toBeGreaterThan(1);
    expect(sawMarkup).toBe(true);
    expect(sawLoneSurrogate).toBe(true);
    expect(sawRegistered).toBe(true);
    expect(sawUnregistered).toBe(true);
  });

  it('keeps the registered flag consistent with explanationFor', () => {
    const generic = explanationFor('NOT_A_REGISTERED_CODE');
    for (const code of REGISTERED_CODES) expect(explanationFor(code)).not.toEqual(generic);
    for (const code of UNREGISTERED_CODES) expect(explanationFor(code)).toEqual(generic);
    fc.assert(
      fc.property(arbDiagnosticEntry, (d) => {
        if (d.registered) expect(REGISTERED_CODES).toContain(d.code);
        else expect(REGISTERED_CODES).not.toContain(d.code);
      }),
      { numRuns: 100 },
    );
  });

  it('reaches counts on both sides of the page size, bounded at 350', () => {
    const counts = new Set<number>();
    fc.assert(
      fc.property(arbPagedReport, arbPagedAccessFileReport, (report, access) => {
        counts.add(report.diagnostics.length);
        counts.add(access.diagnostics.length);
        expect(report.diagnostics.length).toBeLessThanOrEqual(350);
        expect(access.diagnostics.length).toBeLessThanOrEqual(350);
      }),
      { numRuns: 100 },
    );
    expect([...counts].some((n) => n > DIAGNOSTIC_PAGE_SIZE)).toBe(true);
    expect([...counts].some((n) => n <= DIAGNOSTIC_PAGE_SIZE)).toBe(true);
  });

  it('generates hostile text that includes newlines and markup', () => {
    const samples = fc.sample(arbHostileText, 300).join('');
    expect(samples).toContain('\n');
    expect(samples).toContain('<');
  });

  it('exports real reports from core', () => {
    expect(realDbfReport.schemaVersion).toBe(1);
    expect(realDbfReport.outcome).toBe('RECOVERED');
    expect(realAccessFileReport.schemaVersion).toBe(2);
    expect(realAccessFileReport.outcome).toBe('RECOVERED');
    expect(realUnreadableDbfReport.outcome).toBe('UNREADABLE');
    expect(realUnreadableAccessFileReport.outcome).toBe('UNREADABLE');
  });
});
