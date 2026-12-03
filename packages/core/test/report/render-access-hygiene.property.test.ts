import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { renderAccessFileReportText } from '../../src/report/render-access.js';
import { BANNED_TERMS, STATEMENT } from '../../src/report/statement.js';
import type { AccessFileReport } from '../../src/report/types.js';
import { arbAccessFileReport } from './access-report-arbitraries.js';
import { containsBannedTerm } from './arbitraries.js';

// Feature: access-surfaces, Property 4: Access report rendering carries no banned term outside copied text
// Validates: Requirements 1.9

const RUNS = { numRuns: 100 };

/** Replaces any copied text that holds a banned term, so a banned term can only come from the renderer. */
const safe = (s: string): string => (containsBannedTerm(s) ? 'x' : s);

/**
 * Returns the report with every file-derived string made free of banned terms. Table names,
 * skipped-object names, diagnostic text and codes, and the other copied scalars are all covered.
 */
function sanitize(report: AccessFileReport): AccessFileReport {
  return {
    ...report,
    source: {
      ...report.source,
      formatByte: report.source.formatByte === null ? null : safe(report.source.formatByte),
      input: {
        ...report.source.input,
        sha256: report.source.input.sha256 === null ? null : safe(report.source.input.sha256),
      },
    },
    encoding:
      report.encoding === null
        ? null
        : { ...report.encoding, textEncoding: safe(report.encoding.textEncoding) },
    tables: report.tables.map((t) => ({ ...t, name: safe(t.name) })),
    skippedObjects: report.skippedObjects.map((o) => ({ ...o, name: safe(o.name) })),
    diagnostics: report.diagnostics.map((d) => ({
      ...d,
      code: safe(d.code),
      message: safe(d.message),
      expected: safe(d.expected),
      found: safe(d.found),
    })),
  };
}

/** The fixed Statement sentence is exempt; remove its single leading occurrence. */
function withoutStatement(text: string): string {
  return text.startsWith(STATEMENT) ? text.slice(STATEMENT.length) : text;
}

describe('renderAccessFileReportText banned-term hygiene', () => {
  it('has no banned term outside the Statement when copied text is safe', () => {
    fc.assert(
      fc.property(arbAccessFileReport, (generated) => {
        const report = sanitize(generated);
        const text = renderAccessFileReportText(report);
        expect(typeof text).toBe('string');
        const lower = withoutStatement(text).toLowerCase();
        for (const term of BANNED_TERMS) {
          expect(lower.includes(term), `output contains "${term}"`).toBe(false);
        }
      }),
      RUNS,
    );
  });

  it('keeps the Statement as the only place a banned term may appear', () => {
    fc.assert(
      fc.property(arbAccessFileReport, (generated) => {
        const text = renderAccessFileReportText(sanitize(generated));
        expect(text.startsWith(STATEMENT)).toBe(true);
        expect(containsBannedTerm(withoutStatement(text))).toBe(false);
      }),
      RUNS,
    );
  });
});
