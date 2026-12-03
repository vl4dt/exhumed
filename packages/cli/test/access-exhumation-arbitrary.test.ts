import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { slugifyTableNames } from '@exhumed/core';
import { arbAccessExhumation } from './arbitraries.js';

describe('arbAccessExhumation', () => {
  it('produces structurally consistent values and covers every variant', () => {
    const seen = {
      unreadable: false,
      empty: false,
      tables: false,
      fileWarn: false,
      tableWarn: false,
    };
    fc.assert(
      fc.property(arbAccessExhumation, (ex) => {
        expect(ex.fileReport.schemaVersion).toBe(2);
        if (!ex.ok) {
          expect(ex.database).toBeNull();
          expect(ex.tableReports).toEqual([]);
          expect(ex.fileReport.outcome).toBe('UNREADABLE');
          seen.unreadable = true;
          return;
        }
        const n = ex.database.tables.length;
        expect(ex.tableReports).toHaveLength(n);
        expect(ex.fileReport.tables.map((t) => t.name)).toEqual(
          ex.database.tables.map((t) => t.name),
        );
        expect(ex.fileReport.summary.tableCount).toBe(n);
        expect(ex.fileReport.summary.warningCount).toBe(ex.fileReport.diagnostics.length);
        const slugs = slugifyTableNames(ex.fileReport.tables.map((t) => t.name));
        expect(new Set(slugs.map((s) => s.slug.toLowerCase())).size).toBe(n);
        if (n === 0) seen.empty = true;
        else seen.tables = true;
        if (ex.fileReport.summary.warningCount > 0) seen.fileWarn = true;
        if (ex.tableReports.some((r) => r.summary.warningCount > 0)) seen.tableWarn = true;
      }),
      { numRuns: 300 },
    );
    expect(seen).toEqual({
      unreadable: true,
      empty: true,
      tables: true,
      fileWarn: true,
      tableWarn: true,
    });
  });
});
