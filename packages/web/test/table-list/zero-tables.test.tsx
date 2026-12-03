// Unit test: the zero-table case (web-app, task 32.6).
// Validates: Requirement 12.6.
//
// The input is a real core result: exhumeAccess on bytes that are not an Access file yields an
// AccessFileReport with no tables. The App-level wiring of TableList and ReportView is covered by
// the later App task; this test checks the two components on that report.
import { cleanup, render, screen } from '@testing-library/react';
import { exhumeAccess } from '@exhumed/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReportView } from '../../src/components/ReportView.js';
import { TableList } from '../../src/components/TableList.js';
import { strings } from '../../src/strings.js';

afterEach(cleanup);

const fileReport = exhumeAccess(new Uint8Array(64)).fileReport;

describe('zero-table Access file', () => {
  it('the fixture is a real file report with no tables', () => {
    expect(fileReport.tables).toEqual([]);
  });

  it('TableList states that the file holds no tables and renders no list or button', () => {
    const onSelect = vi.fn();
    const { container } = render(
      <TableList tables={[]} naming={[]} selectedIndex={null} onSelect={onSelect} />,
    );
    expect(screen.getByText(strings.tableList.noTables)).toBeTruthy();
    expect(container.querySelector('ol')).toBeNull();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('ReportView still shows the statement, the source section and the diagnostics heading', () => {
    const { container } = render(<ReportView report={fileReport} />);
    expect(fileReport.statement.length).toBeGreaterThan(0);
    expect(container.querySelector('.report-view__statement')?.textContent).toBe(
      fileReport.statement,
    );
    expect(screen.getByRole('heading', { name: strings.report.sourceHeading })).toBeTruthy();
    expect(screen.getByRole('heading', { name: strings.report.diagnosticsHeading })).toBeTruthy();
  });
});
