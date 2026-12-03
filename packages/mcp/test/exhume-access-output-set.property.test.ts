import { renderAccessFileReportText, slugifyTableNames } from '@exhumed/core';
import type { AccessFileReport } from '@exhumed/core';
import * as fc from 'fast-check';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { handleExhumeAccess } from '../src/tools/exhume-access.js';
import { parseCsvCells } from './csv-reader.js';
import { buildDbf, SMALL_SPEC } from './dbf-fixtures.js';
import { createFakeDeps } from './fake-deps.js';

// Feature: access-surfaces, Property 16: outputDir writes the same Output_Set the CLI would,
// by the same names
// **Validates: Requirements 7.1**
//
// Expected names, from packages/cli/src/access-outputs.ts: in the output directory,
// `{stem}.report.json`, `{stem}.report.txt`, and per table `{stem}.{slug}.csv`,
// `{stem}.{slug}.report.json`, `{stem}.{slug}.report.txt`. The stem is the input file name
// without its final extension. The file-level JSON is the Core file report with `slug` added to
// each tables[i]; the file-level text is the Core rendering followed by an OUTPUT FILES section
// naming each CSV (Naming_Manifest).

const core = vi.hoisted(() => ({ next: undefined as unknown }));

vi.mock('@exhumed/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@exhumed/core')>();
  return {
    ...actual,
    exhumeAccess: () => core.next,
  };
});

const ROOT = '/root';
const STEM = 'client';
const MDB = `${ROOT}/${STEM}.mdb`;
const OUT = `${ROOT}/out`;

/** Bytes 4..18 carry the engine name, so classifyInput returns ACCESS. */
function accessBytes(): Uint8Array {
  const bytes = new Uint8Array(64);
  const name = 'Standard Jet DB';
  for (let i = 0; i < name.length; i++) bytes[4 + i] = name.charCodeAt(i);
  return bytes;
}

interface GeneratedTable {
  name: string;
  columns: string[];
}

const arbColumnName: fc.Arbitrary<string> = fc.oneof(
  fc.stringMatching(/^[A-Za-z][A-Za-z0-9_]{0,10}$/),
  fc.constantFrom('a,b', 'say "hi"', '=RAW:x', ''),
);

const arbTables: fc.Arbitrary<GeneratedTable[]> = fc.array(
  fc.record({
    name: fc.oneof(fc.string({ maxLength: 12 }), fc.constantFrom('Orders', 'orders', 'A/B', '')),
    columns: fc.array(arbColumnName, { maxLength: 4 }),
  }),
  { maxLength: 5 },
);

function buildFileReport(tables: readonly GeneratedTable[], warnings: number): AccessFileReport {
  return {
    schemaVersion: 2,
    statement: 'Generated exhumation for output set tests.',
    outcome: 'RECOVERED',
    source: {
      format: 'ACCESS',
      engine: 'JET4',
      formatByte: '01',
      pageSize: 4096,
      encrypted: false,
      input: { byteLength: 64, sha256: null },
    },
    encoding: { codepage: null, textEncoding: 'UCS2' },
    tables: tables.map((table, index) => ({
      index,
      name: table.name,
      tableDefPage: index + 2,
      rowCount: 0,
      diagnosticCount: 0,
    })),
    skippedObjects: [],
    diagnostics: [],
    summary: {
      tableCount: tables.length,
      skippedObjectCount: 0,
      errorCount: 0,
      warningCount: warnings,
    },
  };
}

async function makeExhumation(tables: readonly GeneratedTable[], warnings: number) {
  const { exhumeDbf } = await vi.importActual<typeof import('@exhumed/core')>('@exhumed/core');
  const realReport = exhumeDbf(buildDbf(SMALL_SPEC).dbf).report;
  return {
    ok: true,
    database: {
      version: { formatByte: 1, subVersionByte: 0, engine: 'JET4' },
      pageSize: 4096,
      encoding: { codepage: null, textEncoding: 'UCS2' },
      encrypted: false,
      tables: tables.map((table, index) => ({
        name: table.name,
        tableDefPage: index + 2,
        columns: table.columns.map((name, c) => ({
          index: c,
          name,
          sourceType: 10,
          type: 'string',
        })),
        rows: [],
        header: { declared: { recordCount: 0 }, computed: { recordCount: 0 } },
        diagnostics: [],
      })),
      skippedObjects: [],
    },
    fileReport: buildFileReport(tables, warnings),
    // Distinct per table, so a misplaced report is detected.
    tableReports: tables.map((_, index) => ({
      ...realReport,
      statement: `Generated report for table ${index}.`,
    })),
  };
}

const decoder = new TextDecoder();

function textOf(files: ReadonlyMap<string, Uint8Array>, path: string): string {
  const bytes = files.get(path);
  if (bytes === undefined) throw new Error(`missing output ${path}`);
  return decoder.decode(bytes);
}

beforeEach(() => {
  core.next = undefined;
});

describe('handleExhumeAccess outputDir Output_Set', () => {
  it('writes exactly 2 + 3N files under the CLI names with the CLI content', async () => {
    await fc.assert(
      fc.asyncProperty(arbTables, fc.nat({ max: 3 }), async (tables, warnings) => {
        const exhumation = await makeExhumation(tables, warnings);
        core.next = exhumation;
        const fake = createFakeDeps(
          { [MDB]: accessBytes() },
          { allowedRoot: ROOT, directories: [OUT] },
        );

        const result = await handleExhumeAccess(fake.deps, { path: MDB, outputDir: OUT });

        expect(result.isError).not.toBe(true);

        const naming = slugifyTableNames(tables.map((t) => t.name));
        const expected = [`${OUT}/${STEM}.report.json`, `${OUT}/${STEM}.report.txt`];
        for (const entry of naming) {
          expected.push(
            `${OUT}/${STEM}.${entry.slug}.csv`,
            `${OUT}/${STEM}.${entry.slug}.report.json`,
            `${OUT}/${STEM}.${entry.slug}.report.txt`,
          );
        }
        expect(expected).toHaveLength(2 + 3 * tables.length);
        expect(fake.writes.map((w) => w.path).sort()).toStrictEqual([...expected].sort());

        // File-level JSON: the file report plus per-table slugs.
        const fileJson: unknown = JSON.parse(textOf(fake.files, `${OUT}/${STEM}.report.json`));
        expect(fileJson).toStrictEqual(
          JSON.parse(
            JSON.stringify({
              ...exhumation.fileReport,
              tables: exhumation.fileReport.tables.map((t, i) => ({
                ...t,
                slug: naming[i]?.slug,
              })),
            }),
          ),
        );

        // File-level text: Core rendering plus the CSV names.
        const fileText = textOf(fake.files, `${OUT}/${STEM}.report.txt`);
        expect(fileText.startsWith(renderAccessFileReportText(exhumation.fileReport))).toBe(true);
        for (const entry of naming) {
          expect(fileText).toContain(`${STEM}.${entry.slug}.csv`);
        }

        for (const entry of naming) {
          const base = `${OUT}/${STEM}.${entry.slug}`;
          const reportJson: unknown = JSON.parse(textOf(fake.files, `${base}.report.json`));
          expect(reportJson).toStrictEqual(
            JSON.parse(JSON.stringify(exhumation.tableReports[entry.index])),
          );
          const header = parseCsvCells(textOf(fake.files, `${base}.csv`))[0] ?? [];
          expect(header.map((cell) => cell.text)).toStrictEqual([
            '_deleted',
            ...(tables[entry.index]?.columns ?? []),
          ]);
        }
      }),
    );
  });
});

describe('UNREADABLE file with outputDir', () => {
  it('writes only the file-level report pair', async () => {
    const fileReport: AccessFileReport = {
      ...buildFileReport([], 0),
      outcome: 'UNREADABLE',
      summary: { tableCount: 0, skippedObjectCount: 0, errorCount: 1, warningCount: 0 },
    };
    core.next = { ok: false, database: null, fileReport, tableReports: [] };
    const fake = createFakeDeps(
      { [MDB]: accessBytes() },
      { allowedRoot: ROOT, directories: [OUT] },
    );

    const result = await handleExhumeAccess(fake.deps, { path: MDB, outputDir: OUT });

    expect(result.isError).not.toBe(true);
    expect(fake.writes.map((w) => w.path).sort()).toStrictEqual([
      `${OUT}/${STEM}.report.json`,
      `${OUT}/${STEM}.report.txt`,
    ]);
  });
});
