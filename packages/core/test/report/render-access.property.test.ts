import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { escapeControlAndSurrogates } from '../../src/report/escape.js';
import { renderAccessFileReportText } from '../../src/report/render-access.js';
import { STATEMENT } from '../../src/report/statement.js';
import { arbAccessFileReport } from './access-report-arbitraries.js';

const RUNS = { numRuns: 100 };

/** Section headings, each on a line of its own, in render order (design.md, section 3). */
const HEADINGS = ['SOURCE', 'ENCODING', 'TABLES', 'SKIPPED OBJECTS', 'DIAGNOSTICS'];

const TIMESTAMP = /\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/;

function esc(s: string): string {
  return escapeControlAndSurrogates(s);
}

// Feature: access-surfaces, Property 1: Access file report rendering is deterministic, ordered, and complete
// **Validates: Requirements 1.2, 1.3, 1.4, 1.8**
describe('renderAccessFileReportText: determinism, statement first, section order', () => {
  it('writes the statement first', () => {
    fc.assert(
      fc.property(arbAccessFileReport, (report) => {
        const text = renderAccessFileReportText(report);
        expect(text.startsWith(STATEMENT)).toBe(true);
        expect(text.split('\n')[0]).toBe(report.statement);
      }),
      RUNS,
    );
  });

  it('writes the section headings in the fixed order', () => {
    fc.assert(
      fc.property(arbAccessFileReport, (report) => {
        const lines = renderAccessFileReportText(report).split('\n');
        const idx = HEADINGS.map((h) => lines.indexOf(h));
        for (const i of idx) expect(i).toBeGreaterThan(0);
        for (let i = 1; i < idx.length; i++) expect(idx[i]!).toBeGreaterThan(idx[i - 1]!);
      }),
      RUNS,
    );
  });

  it('uses LF only, with no tab, no ESC, and no timestamp', () => {
    fc.assert(
      fc.property(arbAccessFileReport, (report) => {
        const text = renderAccessFileReportText(report);
        expect(text).not.toContain('\r');
        expect(text).not.toContain('\t');
        expect(text).not.toContain('\u001b');
        expect(TIMESTAMP.test(text)).toBe(false);
      }),
      RUNS,
    );
  });

  it('gives identical text for the same report and for a deep copy', () => {
    fc.assert(
      fc.property(arbAccessFileReport, (report) => {
        const first = renderAccessFileReportText(report);
        expect(renderAccessFileReportText(report)).toBe(first);
        expect(renderAccessFileReportText(structuredClone(report))).toBe(first);
      }),
      RUNS,
    );
  });

  it('contains the source facts, encoding facts, tables, skipped objects, and diagnostic codes', () => {
    fc.assert(
      fc.property(arbAccessFileReport, (report) => {
        const text = renderAccessFileReportText(report);
        expect(text).toContain(report.outcome);
        expect(text).toContain(esc(report.source.engine));
        if (report.source.formatByte !== null)
          expect(text).toContain(esc(report.source.formatByte));
        if (report.source.pageSize !== null) expect(text).toContain(String(report.source.pageSize));
        expect(text).toContain(String(report.source.input.byteLength));
        if (report.source.input.sha256 !== null)
          expect(text).toContain(esc(report.source.input.sha256));
        if (report.encoding !== null) {
          expect(text).toContain(esc(report.encoding.textEncoding));
          if (report.encoding.codepage !== null)
            expect(text).toContain(String(report.encoding.codepage));
        }
        for (const t of report.tables) {
          expect(text).toContain(esc(t.name));
          expect(text).toContain(String(t.rowCount));
        }
        for (const s of report.skippedObjects) {
          expect(text).toContain(esc(s.name));
          expect(text).toContain(esc(s.type));
        }
        for (const d of report.diagnostics) expect(text).toContain(esc(d.code));
      }),
      RUNS,
    );
  });

  it('writes one TABLES line per table entry, in table order', () => {
    fc.assert(
      fc.property(arbAccessFileReport, (report) => {
        const lines = renderAccessFileReportText(report).split('\n');
        const from = lines.indexOf('TABLES');
        const to = lines.indexOf('SKIPPED OBJECTS');
        const section = lines.slice(from + 1, to).join('\n');
        let at = 0;
        for (const t of report.tables) {
          const found = section.indexOf(esc(t.name), at);
          expect(found).toBeGreaterThanOrEqual(0);
          at = found + 1;
        }
      }),
      RUNS,
    );
  });
});
