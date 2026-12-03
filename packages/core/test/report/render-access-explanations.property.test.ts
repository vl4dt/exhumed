import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { CODES, isDiagnosticCode } from '../../src/codes.js';
import { explanationFor, UNREGISTERED_EXPLANATION } from '../../src/report/explanations.js';
import type { Explanation } from '../../src/report/explanations.js';
import { renderAccessFileReportText } from '../../src/report/render-access.js';
import type { AccessFileReport, ReportDiagnosticEntry } from '../../src/report/types.js';
import {
  arbAccessFileReport,
  arbBuiltAccessFileReport,
  arbHostileAccessFileReport,
} from './access-report-arbitraries.js';

const RUNS = { numRuns: 100 };

const REGISTERED_CODES = Object.keys(CODES).filter(isDiagnosticCode);

function expectExplanation(text: string, x: Explanation): void {
  expect(text).toContain(x.meaning);
  expect(text).toContain(x.effect);
  expect(text).toContain(x.action);
}

function entryFor(
  code: string,
  severity: 'error' | 'warning',
  offset: number,
): ReportDiagnosticEntry {
  return {
    code,
    registered: isDiagnosticCode(code),
    severity,
    buffer: 'unknown',
    offset,
    record: null,
    message: 'm',
    expected: 'e',
    found: 'f',
  };
}

/** A hostile report whose diagnostics are replaced by entries with registered codes. */
const arbRegisteredReport: fc.Arbitrary<{ report: AccessFileReport; codes: string[] }> = fc
  .tuple(
    arbHostileAccessFileReport,
    fc.array(
      fc.record({
        code: fc.constantFrom(...REGISTERED_CODES),
        severity: fc.constantFrom<'error' | 'warning'>('error', 'warning'),
        offset: fc.integer({ min: 0, max: 1000 }),
      }),
      { minLength: 1, maxLength: 6 },
    ),
  )
  .map(([base, entries]) => ({
    report: {
      ...base,
      diagnostics: entries.map((e) => entryFor(e.code, e.severity, e.offset)),
    },
    codes: entries.map((e) => e.code),
  }));

/** Codes that are not in the registry, including empty and hostile strings. */
const arbUnregisteredCode: fc.Arbitrary<string> = fc
  .oneof(
    fc.stringMatching(/^[A-Z][A-Z0-9_]{0,30}$/),
    fc.constantFrom('', 'NOT_A_CODE', 'dbf_header_truncated', 'toString', '__proto__'),
    fc.string({ maxLength: 12 }),
  )
  .filter((c) => !isDiagnosticCode(c));

const arbUnregisteredReport: fc.Arbitrary<{ report: AccessFileReport; codes: string[] }> = fc
  .tuple(arbHostileAccessFileReport, fc.array(arbUnregisteredCode, { minLength: 1, maxLength: 6 }))
  .map(([base, codes]) => ({
    report: {
      ...base,
      diagnostics: codes.map((c, i) => entryFor(c, 'warning', i)),
    },
    codes,
  }));

// Feature: access-surfaces, Property 2: Access report diagnostics render with their registered explanation
// **Validates: Requirements 1.5**
describe('renderAccessFileReportText: registered explanations', () => {
  it('registers an explanation for every code the generators can use', () => {
    expect(REGISTERED_CODES.length).toBeGreaterThan(0);
    for (const code of REGISTERED_CODES) {
      expect(explanationFor(code)).not.toBe(UNREGISTERED_EXPLANATION);
    }
  });

  it('renders meaning, effect, and action for every registered code in the diagnostics', () => {
    fc.assert(
      fc.property(arbRegisteredReport, ({ report, codes }) => {
        const text = renderAccessFileReportText(report);
        for (const code of codes) {
          expect(text).toContain(code);
          expectExplanation(text, explanationFor(code));
        }
      }),
      RUNS,
    );
  });

  it('renders the explanation of a single registered code from any registry entry', () => {
    fc.assert(
      fc.property(
        arbHostileAccessFileReport,
        fc.constantFrom(...REGISTERED_CODES),
        (base, code) => {
          const report: AccessFileReport = {
            ...base,
            diagnostics: [entryFor(code, 'warning', 0)],
          };
          expectExplanation(renderAccessFileReportText(report), explanationFor(code));
        },
      ),
      RUNS,
    );
  });

  it('renders the registered explanation for every registered code in built and hostile reports', () => {
    fc.assert(
      fc.property(arbAccessFileReport, (report) => {
        const text = renderAccessFileReportText(report);
        for (const d of report.diagnostics) {
          if (isDiagnosticCode(d.code)) expectExplanation(text, explanationFor(d.code));
        }
      }),
      RUNS,
    );
  });

  it('renders the registered explanation for every registered code in reports built from files', () => {
    fc.assert(
      fc.property(arbBuiltAccessFileReport, (report) => {
        const text = renderAccessFileReportText(report);
        for (const d of report.diagnostics) {
          if (isDiagnosticCode(d.code)) expectExplanation(text, explanationFor(d.code));
        }
      }),
      RUNS,
    );
  });

  it('renders the fixed unregistered explanation for codes outside the registry', () => {
    fc.assert(
      fc.property(arbUnregisteredReport, ({ report }) => {
        expectExplanation(renderAccessFileReportText(report), UNREGISTERED_EXPLANATION);
      }),
      RUNS,
    );
  });

  it('renders the explanation again when the diagnostics list holds more entries than the cap', () => {
    fc.assert(
      fc.property(
        arbHostileAccessFileReport,
        fc.constantFrom(...REGISTERED_CODES),
        fc.integer({ min: 2, max: 30 }),
        (base, code, count) => {
          const report: AccessFileReport = {
            ...base,
            diagnostics: Array.from({ length: count }, (_, i) => entryFor(code, 'warning', i)),
          };
          const text = renderAccessFileReportText(report, { maxPerCode: 1 });
          expectExplanation(text, explanationFor(code));
        },
      ),
      RUNS,
    );
  });
});
