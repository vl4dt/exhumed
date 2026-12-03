import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { buildOutputSet } from '../../src/output-set.js';
import { slugifyTableNames } from '../../src/report/table-naming.js';
import { arbAccessCase, arbAccessCollisionCase, arbOutputSetCase } from './arbitraries.js';
import type { OutputSetCase } from './arbitraries.js';

const NUM_RUNS = 200;

interface ExpectedFile {
  name: string;
  kind: 'CSV' | 'REPORT_JSON' | 'REPORT_TEXT';
  tableIndex: number | null;
}

/**
 * Reference model of the CLI naming rule, restated from `computeOutputPaths`
 * (packages/cli/src/outputs.ts) and `computeAccessOutputPaths`
 * (packages/cli/src/access-outputs.ts) with the directory join removed. Core
 * tests may not import packages/cli.
 *
 * Order, from `writeOutputSet` and `writeAccessOutputSet`:
 *   dBase:  report.json, report.txt, then `.csv` only when the exhumation is ok.
 *   Access: file-level report.json, report.txt; then, only when a database was
 *           read, for each table report: report.json, report.txt, csv.
 * Per-table names use `${stem}.${slug}`, where the slugs come from
 * `slugifyTableNames` over the file report's table names.
 */
function referenceNames(stem: string, input: OutputSetCase['input']): ExpectedFile[] {
  if (input.format === 'DBF') {
    const files: ExpectedFile[] = [
      { name: `${stem}.report.json`, kind: 'REPORT_JSON', tableIndex: null },
      { name: `${stem}.report.txt`, kind: 'REPORT_TEXT', tableIndex: null },
    ];
    if (input.exhumation.ok) files.push({ name: `${stem}.csv`, kind: 'CSV', tableIndex: null });
    return files;
  }
  const { exhumation } = input;
  const files: ExpectedFile[] = [
    { name: `${stem}.report.json`, kind: 'REPORT_JSON', tableIndex: null },
    { name: `${stem}.report.txt`, kind: 'REPORT_TEXT', tableIndex: null },
  ];
  const naming = slugifyTableNames(exhumation.fileReport.tables.map((t) => t.name));
  if (exhumation.database !== null) {
    for (let i = 0; i < exhumation.tableReports.length; i++) {
      const slug = naming[i]?.slug ?? '';
      files.push(
        { name: `${stem}.${slug}.report.json`, kind: 'REPORT_JSON', tableIndex: i },
        { name: `${stem}.${slug}.report.txt`, kind: 'REPORT_TEXT', tableIndex: i },
        { name: `${stem}.${slug}.csv`, kind: 'CSV', tableIndex: i },
      );
    }
  }
  return files;
}

/** Stem as the CLI derives it: basename with only the final extension removed. */
function referenceStem(fileName: string): string {
  let end = fileName.length;
  while (end > 0 && fileName[end - 1] === '/') end -= 1;
  const trimmed = fileName.slice(0, end);
  const base = trimmed.slice(trimmed.lastIndexOf('/') + 1);
  const dot = base.lastIndexOf('.');
  const ext = dot <= 0 || base === '..' ? '' : base.slice(dot);
  return base.slice(0, base.length - ext.length);
}

const arbStemOverride: fc.Arbitrary<string> = fc.oneof(
  fc.stringMatching(/^[A-Za-z0-9_-]{0,12}$/),
  fc.string({ maxLength: 12 }),
  fc.constantFrom('', '.', 'a.b', 'Q1 report', 'é'),
);

function actualOf(stem: string, input: OutputSetCase['input']): ExpectedFile[] {
  const result = buildOutputSet(stem, input);
  expect(result.ok).toBe(true);
  if (!result.ok) return [];
  return result.files.map((f) => ({ name: f.name, kind: f.kind, tableIndex: f.tableIndex }));
}

describe('buildOutputSet naming', () => {
  // Feature: web-app, Property 2: buildOutputSet names match the CLI's naming rule
  // **Validates: Requirements 5.1, 5.7, 6.4**
  it('returns the CLI names, kinds and order for any dBase or Access exhumation', () => {
    fc.assert(
      fc.property(arbOutputSetCase, (c) => {
        const stem = referenceStem(c.fileName);
        expect(actualOf(stem, c.input)).toEqual(referenceNames(stem, c.input));
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: web-app, Property 2: buildOutputSet names match the CLI's naming rule
  // **Validates: Requirements 5.1, 5.7, 6.4**
  it('follows the same rule for any stem string', () => {
    fc.assert(
      fc.property(arbOutputSetCase, arbStemOverride, (c, stem) => {
        expect(actualOf(stem, c.input)).toEqual(referenceNames(stem, c.input));
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: web-app, Property 2: buildOutputSet names match the CLI's naming rule
  // **Validates: Requirements 5.1, 5.7, 6.4**
  it('keeps every name distinct and in table order when table names collide after slugifying', () => {
    fc.assert(
      fc.property(arbAccessCollisionCase, arbStemOverride, (c, stem) => {
        const actual = actualOf(stem, c.input);
        expect(actual).toEqual(referenceNames(stem, c.input));
        const folded = actual.map((f) => f.name.toLowerCase());
        expect(new Set(folded).size).toBe(folded.length);
        const tableIndexes = actual.flatMap((f) => (f.tableIndex === null ? [] : [f.tableIndex]));
        expect(tableIndexes).toEqual([...tableIndexes].sort((a, b) => a - b));
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: web-app, Property 2: buildOutputSet names match the CLI's naming rule
  // **Validates: Requirements 5.1, 5.7, 6.4**
  it('emits three files per table after the file-level pair for a readable Access file', () => {
    fc.assert(
      fc.property(arbAccessCase, arbStemOverride, (c, stem) => {
        const actual = actualOf(stem, c.input);
        const tableCount = c.input.exhumation.tableReports.length;
        expect(actual).toHaveLength(2 + 3 * tableCount);
        expect(actual.slice(0, 2).map((f) => f.kind)).toEqual(['REPORT_JSON', 'REPORT_TEXT']);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
