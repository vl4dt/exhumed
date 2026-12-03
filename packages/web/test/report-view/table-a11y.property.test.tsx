// Property 31: Rendered data tables carry a caption and scoped header cells.
//
// Contract assumed (tasks 28.6 and 28.7, not yet written): `ReportView` is a named export of
// src/components/ReportView.tsx taking `{ report: Report | AccessFileReport }`, and renders its
// columns, checks and (Access) tables summary as HTML tables. ReportView is imported
// dynamically so the helper self-check still runs while the module is missing.
import { cleanup, render } from '@testing-library/react';
import fc from 'fast-check';
import type { ComponentType } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { AccessFileReport, Report } from '@exhumed/core';
import { arbAccessFileReport, arbReport } from './arbitraries.js';
import { assertAccessibleTables } from './table-a11y.js';

afterEach(cleanup);

function mount(html: string): HTMLElement {
  const host = document.createElement('div');
  host.innerHTML = html;
  return host;
}

const GOOD =
  '<table><caption>Columns</caption><thead><tr><th scope="col">A</th><th scope="col">B</th></tr></thead>' +
  '<tbody><tr><th scope="row">x</th><td>1</td></tr></tbody></table>';

describe('assertAccessibleTables self-check', () => {
  it('accepts a well-formed table', () => {
    expect(() => assertAccessibleTables(mount(GOOD))).not.toThrow();
  });

  it('rejects a table missing its caption', () => {
    const bad = GOOD.replace('<caption>Columns</caption>', '');
    expect(() => assertAccessibleTables(mount(bad))).toThrow();
  });

  it('rejects an empty caption, unscoped header, td in thead, and a column count mismatch', () => {
    const blank = GOOD.replace('Columns', '  ');
    const unscoped = GOOD.replace('<th scope="col">A</th>', '<th>A</th>');
    const tdInHead = GOOD.replace('<th scope="col">B</th>', '<td>B</td>');
    const short = GOOD.replace('<td>1</td>', '');
    for (const html of [blank, unscoped, tdInHead, short]) {
      expect(() => assertAccessibleTables(mount(html))).toThrow();
    }
  });
});

describe('ReportView tables', () => {
  // Feature: web-app, Property 31: Rendered data tables carry a caption and scoped header cells
  // **Validates: Requirements 14.6**
  it('renders every table with a caption and scoped header cells', async () => {
    // import.meta.glob yields no loader while the module is missing, so the self-checks above still run.
    const loader = Object.values(
      import.meta.glob<{ ReportView: ComponentType<{ report: Report | AccessFileReport }> }>(
        '../../src/components/ReportView.tsx',
      ),
    )[0];
    expect(loader, 'src/components/ReportView.tsx exists').toBeDefined();
    if (loader === undefined) return;
    const { ReportView } = await loader();
    await fc.assert(
      fc.property(fc.oneof(arbReport, arbAccessFileReport), (report) => {
        try {
          const { container } = render(<ReportView report={report} />);
          assertAccessibleTables(container);
        } finally {
          cleanup();
        }
      }),
      { numRuns: 100 },
    );
  });
});
