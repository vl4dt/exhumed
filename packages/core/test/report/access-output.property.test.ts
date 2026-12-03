import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { renderAccessFileReportOutput } from '../../src/report/access-output.js';
import { renderAccessFileReportText } from '../../src/report/render-access.js';
import { slugifyTableNames } from '../../src/report/table-naming.js';
import type { AccessFileReport } from '../../src/report/types.js';
import { arbAccessFileReport } from './access-report-arbitraries.js';

const RUNS = { numRuns: 100 };

/** A report whose table indexes equal their positions, as exhumeAccess produces. */
function reindexed(report: AccessFileReport): AccessFileReport {
  return { ...report, tables: report.tables.map((t, i) => ({ ...t, index: i })) };
}

function compose(report: AccessFileReport): {
  out: { json: string; text: string };
  csvNames: string[];
  slugs: string[];
} {
  const naming = slugifyTableNames(report.tables.map((t) => t.name));
  const csvNames = naming.map((n) => `stem.${n.slug}.csv`);
  return {
    out: renderAccessFileReportOutput(report, naming, csvNames),
    csvNames,
    slugs: naming.map((n) => n.slug),
  };
}

// Feature: access-surfaces, shared file-level output composition
// **Validates: Requirements 3.7, 4.1**
describe('renderAccessFileReportOutput', () => {
  it('writes JSON that parses back to the file report plus a slug on each table', () => {
    fc.assert(
      fc.property(arbAccessFileReport, (generated) => {
        const report = reindexed(generated);
        const { out, slugs } = compose(report);
        const expected = {
          ...report,
          tables: report.tables.map((t, i) => ({ ...t, slug: slugs[i] })),
        };
        expect(JSON.parse(out.json)).toEqual(JSON.parse(JSON.stringify(expected)));
      }),
      RUNS,
    );
  });

  it('starts the text with the rendered report and lists each CSV name in order', () => {
    fc.assert(
      fc.property(arbAccessFileReport, (generated) => {
        const report = reindexed(generated);
        const { out, csvNames } = compose(report);
        const rendered = renderAccessFileReportText(report);
        expect(out.text.startsWith(`${rendered}\nOUTPUT FILES\n`)).toBe(true);
        const manifest = out.text.slice(rendered.length + 1).split('\n');
        expect(manifest[0]).toBe('OUTPUT FILES');
        csvNames.forEach((csv, i) => {
          expect(manifest[i + 1]?.endsWith(`, CSV ${csv}`)).toBe(true);
          expect(manifest[i + 1]?.startsWith(`Table ${i}: `)).toBe(true);
        });
        expect(manifest.length).toBe(csvNames.length + 2);
        expect(manifest[manifest.length - 1]).toBe('');
      }),
      RUNS,
    );
  });

  it('does not mutate the report and is deterministic', () => {
    fc.assert(
      fc.property(arbAccessFileReport, (generated) => {
        const report = reindexed(generated);
        const before = structuredClone(report);
        const first = compose(report).out;
        expect(report).toEqual(before);
        expect(compose(report).out).toEqual(first);
      }),
      RUNS,
    );
  });

  it('writes a table without a naming entry unchanged', () => {
    fc.assert(
      fc.property(arbAccessFileReport, (generated) => {
        const report = reindexed(generated);
        const out = renderAccessFileReportOutput(report, [], []);
        expect(JSON.parse(out.json)).toEqual(JSON.parse(JSON.stringify(report)));
      }),
      RUNS,
    );
  });
});
