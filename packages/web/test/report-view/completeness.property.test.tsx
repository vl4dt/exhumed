// Property 22: the Report_View shows every stated fact of a report (web-app, task 28.2).
// Written ahead of ReportView.tsx and DiagnosticList.tsx (tasks 28.6 and 28.7).
// Feature: web-app, Property 22: The Report_View shows every stated fact of a report
// Validates: Requirements 10.3, 10.4, 10.5, 10.6, 10.8, 10.10.
import { cleanup, render } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import { explanationFor } from '@exhumed/core';
import type { AccessFileReport, Report } from '@exhumed/core';
import { ReportView } from '../../src/components/ReportView.js';
import { formatCount, formatSize, strings } from '../../src/strings.js';
import { arbAccessFileReport, arbReport } from './arbitraries.js';

afterEach(cleanup);

const NUM_RUNS = 100;
const TEXT_CAP = 200;
const PAGE = 100;

/** Characters whose escaped form is specified only as a `\uXXXX` sequence. */
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\ud800-\udfff\u200e\u200f\u2028-\u202e\u2066-\u2069]/;
/** Characters that must never reach the rendered text raw (Requirement 10.8). */
const RAW_FORBIDDEN =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

const isSafe = (s: string): boolean => !UNSAFE.test(s);

/** Cap every string in a generated value, so hostile long text stays cheap. */
function capStrings<T>(value: T): T {
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return v.length > TEXT_CAP ? v.slice(0, TEXT_CAP) : v;
    if (Array.isArray(v)) return v.map(walk);
    if (v !== null && typeof v === 'object') {
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    }
    return v;
  };
  // The walk preserves the shape of the input exactly, only shortening strings.
  return walk(value) as T;
}

/** Collects the missing facts, so a failure names them. Only safe strings are asserted verbatim. */
class Facts {
  readonly missing: string[] = [];
  constructor(
    private readonly text: string,
    private readonly codes: readonly string[],
  ) {}
  has(label: string, s: string): void {
    if (isSafe(s) && !this.text.includes(s)) this.missing.push(`${label}: ${JSON.stringify(s)}`);
  }
  hasAny(label: string, options: readonly string[]): void {
    if (!options.some((s) => this.text.includes(s))) {
      this.missing.push(`${label}: one of ${JSON.stringify(options)}`);
    }
  }
  hasCode(code: string): void {
    if (isSafe(code) && !this.codes.includes(code)) {
      this.missing.push(`<code> element: ${JSON.stringify(code)}`);
    }
  }
}

function outcomeWords(outcome: string): string[] {
  return [outcome, outcome.replace(/_/g, ' ')];
}

function checkDiagnostics(f: Facts, diagnostics: Report['diagnostics']): void {
  for (const d of diagnostics.slice(0, PAGE)) {
    f.hasCode(d.code);
    f.hasAny('severity word', [d.severity === 'error' ? 'Error' : 'Warning']);
    f.has('message', d.message);
    f.hasAny('offset', [String(d.offset), formatCount(d.offset)]);
    const e = explanationFor(d.code);
    f.has('meaning', e.meaning);
    f.has('effect', e.effect);
    f.has('action', e.action);
  }
}

function checkDbf(f: Facts, r: Report): void {
  f.has('statement', r.statement);
  f.has('dbf size', formatSize(r.source.inputs.dbf.byteLength));
  if (r.source.inputs.dbf.sha256 !== null) f.has('dbf sha256', r.source.inputs.dbf.sha256);
  const memo = r.source.inputs.memo;
  if (memo !== null) {
    f.has('memo size', formatSize(memo.byteLength));
    if (memo.sha256 !== null) f.has('memo sha256', memo.sha256);
  }
  f.hasAny('format', [r.source.format, r.source.format === 'DBF' ? 'dBase' : 'Access']);
  if (r.source.codepage !== null) f.has('codepage', r.source.codepage.name);

  for (const key of ['declared', 'computed', 'returned', 'deleted', 'live'] as const) {
    const n = r.rows[key];
    if (n !== null) f.has(`rows.${key}`, formatCount(n));
  }
  for (const c of r.checks) {
    f.has('check name', c.id);
    f.hasAny('check result', outcomeWords(c.outcome));
  }
  for (const c of r.columns) {
    f.has('column name', c.name);
    f.has('column source type', c.sourceType);
    f.has('column normalized type', c.normalizedType);
  }
  checkDiagnostics(f, r.diagnostics);
}

function checkAccess(f: Facts, r: AccessFileReport): void {
  f.has('statement', r.statement);
  f.has('size', formatSize(r.source.input.byteLength));
  if (r.source.input.sha256 !== null) f.has('sha256', r.source.input.sha256);
  f.hasAny('format', [r.source.format, 'Access']);
  if (r.encoding !== null) f.has('text encoding', r.encoding.textEncoding);
  for (const t of r.tables) {
    f.has('table name', t.name);
    f.has('table row count', formatCount(t.rowCount));
  }
  checkDiagnostics(f, r.diagnostics);
}

function renderText(report: Report | AccessFileReport): {
  text: string;
  codes: string[];
  headings: string;
} {
  const { container } = render(<ReportView report={report} />);
  const text = container.textContent ?? '';
  const codes = Array.from(container.querySelectorAll('code')).map((c) => c.textContent ?? '');
  const headings = Array.from(container.querySelectorAll('h1,h2,h3,h4,h5,h6'))
    .map((h) => h.textContent ?? '')
    .join('\n');
  cleanup();
  return { text, codes, headings };
}

describe('Property 22: the Report_View shows every stated fact of a report', () => {
  it('shows every fact of a generated DBF Report', () => {
    fc.assert(
      fc.property(arbReport.map(capStrings), (report) => {
        const { text, codes, headings } = renderText(report);
        const f = new Facts(text, codes);
        checkDbf(f, report);
        for (const h of [
          strings.report.heading,
          strings.report.sourceHeading,
          strings.report.rowsHeading,
          strings.report.checksHeading,
          strings.report.columnsHeading,
          strings.report.diagnosticsHeading,
        ]) {
          if (!headings.includes(h)) f.missing.push(`heading: ${h}`);
        }
        expect(f.missing).toEqual([]);
        expect(text).not.toMatch(RAW_FORBIDDEN);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('shows every fact of a generated AccessFileReport', () => {
    fc.assert(
      fc.property(arbAccessFileReport.map(capStrings), (report) => {
        const { text, codes } = renderText(report);
        const f = new Facts(text, codes);
        checkAccess(f, report);
        expect(f.missing).toEqual([]);
        expect(text).not.toMatch(RAW_FORBIDDEN);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('shows the no-diagnostics statement when there are none', () => {
    fc.assert(
      fc.property(
        arbReport.map((r) => capStrings({ ...r, diagnostics: [] })),
        (report) => {
          const { text } = renderText(report);
          expect(text).toContain(strings.report.noDiagnostics);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});
