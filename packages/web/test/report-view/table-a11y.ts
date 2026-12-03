// Reusable accessibility check for rendered data tables (Requirement 14.6, Property 31).
// Used by the ReportView test and, later, by RowPreview and TableList tests.
import { expect } from 'vitest';

/** Number of grid columns a row spans: the sum of its cells' colspan values. */
function spanOf(row: HTMLTableRowElement): number {
  let total = 0;
  for (const cell of Array.from(row.cells)) {
    const raw = cell.getAttribute('colspan');
    const parsed = raw === null ? 1 : Number.parseInt(raw, 10);
    total += Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
  }
  return total;
}

/**
 * Asserts that every table in `container` has a non-empty caption, a thead of
 * `th scope="col"` cells and no td, row headers (th in tbody) marked `scope="row"`,
 * and a header column count equal to the column count of every body row.
 */
export function assertAccessibleTables(container: ParentNode): void {
  const tables = Array.from(container.querySelectorAll('table'));
  tables.forEach((table, index) => {
    const label = `table ${index}`;
    const caption = table.querySelector(':scope > caption');
    expect(caption, `${label}: caption present`).not.toBeNull();
    expect((caption?.textContent ?? '').trim(), `${label}: caption non-empty`).not.toBe('');

    const thead = table.querySelector(':scope > thead');
    expect(thead, `${label}: thead present`).not.toBeNull();
    if (thead === null) return;
    expect(thead.querySelectorAll('td').length, `${label}: no td in thead`).toBe(0);
    const headerCells = Array.from(thead.querySelectorAll('th'));
    expect(headerCells.length, `${label}: header cells present`).toBeGreaterThan(0);
    for (const th of headerCells) {
      expect(th.getAttribute('scope'), `${label}: thead th scope`).toBe('col');
    }

    const headerRows = Array.from(table.tHead?.rows ?? []);
    const headerCount = headerRows.reduce((max, row) => Math.max(max, spanOf(row)), 0);

    for (const body of Array.from(table.tBodies)) {
      for (const row of Array.from(body.rows)) {
        for (const th of Array.from(row.querySelectorAll('th'))) {
          expect(th.getAttribute('scope'), `${label}: row header scope`).toBe('row');
        }
        expect(spanOf(row), `${label}: body row column count`).toBe(headerCount);
      }
    }
  });
}
