// Real-file run of handleExhumeAccess over samples/access/, with the real node:fs dependencies.
// The expected tables, row counts, outcomes and Diagnostic codes are copied from
// packages/cli/test/access-samples.test.ts. Those counts come from mdbtools 1.0.1 and must not be
// regenerated from the parser.
// **Validates: Requirements 6.1, 6.2, 7.1**
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
} from 'node:fs';
import { statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { slugifyTableNames } from '@exhumed/core';
import { afterEach, describe, expect, it } from 'vitest';

import { outputExistsError } from '../src/errors.js';
import { ExhumeAccessOutputSchema } from '../src/schemas.js';
import type { ExhumeAccessOutput } from '../src/schemas.js';
import { createNodeDeps } from '../src/server.js';
import { handleExhumeAccess } from '../src/tools/exhume-access.js';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const samplesDir = join(repoRoot, 'samples', 'access');

const CATALOG_CODE = 'MDB_CATALOG_DELETED_SLOT_EMPTY';

type McpOutcome = ExhumeAccessOutput['outcome'];

interface Sample {
  file: string;
  /** Table names and live row counts, in the order the mdbtools oracle lists them. */
  tables: Record<string, number>;
  outcome: McpOutcome;
  codes: string[];
}

const samples: Sample[] = [
  {
    file: 'access-examples/Access_Example_VBA.accdb',
    tables: {
      CMD_LINE_TB: 14,
      CUM_VAL_TB: 59,
      DATABASE_STRUCTURE_TB: 46,
      DECUM_VAL_TB: 59,
      ROULETTE_TB: 38,
      TAG_GRP_TB: 19,
      TAG_NME_TB: 933,
      tblContacts: 0,
      tblDefaults: 1,
      tblFileList: 0,
      USysRibbons: 2,
    },
    outcome: 'recovered_clean',
    codes: [],
  },
  {
    file: 'jackcess/testV1997.mdb',
    tables: { Table1: 2, Table2: 0, Table3: 0, Table4: 0 },
    outcome: 'recovered_clean',
    codes: [],
  },
  {
    file: 'jackcess/test2V2000.mdb',
    tables: { MSP_PROJECTS: 1 },
    outcome: 'recovered_clean',
    codes: [],
  },
  {
    file: 'jackcess/overflowTestV2000.mdb',
    tables: { Table1: 7 },
    outcome: 'recovered_with_warnings',
    codes: ['MDB_CATALOG_DELETED_SLOT_EMPTY'],
  },
  {
    file: 'jackcess/testTurkishV2003.mdb',
    tables: { '\u0130stanbul': 1, Table1: 1 },
    outcome: 'recovered_clean',
    codes: [],
  },
  {
    file: 'jackcess/testV2007.accdb',
    tables: { Table1: 2, Table2: 0, Table3: 0, Table4: 0 },
    outcome: 'recovered_with_warnings',
    codes: ['MDB_CATALOG_DELETED_SLOT_EMPTY'],
  },
  {
    file: 'jackcess/testEmoticonsV2010.accdb',
    tables: { data: 80 },
    outcome: 'recovered_clean',
    codes: [],
  },
  {
    file: 'jackcess/unsupportedFieldsTestV2007.accdb',
    tables: { Test: 3 },
    outcome: 'recovered_with_warnings',
    codes: [
      'MDB_COLUMN_TYPE_UNKNOWN',
      'MDB_COLUMN_TYPE_UNSUPPORTED',
      'MDB_CATALOG_DELETED_SLOT_EMPTY',
    ],
  },
];

function walk(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...walk(full));
    else if (entry.isFile()) found.push(relative(samplesDir, full).split('\\').join('/'));
  }
  return found.sort();
}

function sha256(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

function structured(result: Awaited<ReturnType<typeof handleExhumeAccess>>): ExhumeAccessOutput {
  expect(result.isError).not.toBe(true);
  return ExhumeAccessOutputSchema.parse(result.structuredContent);
}

interface ParsedTableReport {
  diagnostics: { code: string }[];
}

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makeTempRoot(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'exhumed-mcp-samples-')));
  tempDirs.push(dir);
  return dir;
}

function snapshot(dir: string): Map<string, string> {
  const hashes = new Map<string, string>();
  for (const name of readdirSync(dir)) {
    hashes.set(name, sha256(new Uint8Array(readFileSync(join(dir, name)))));
  }
  return hashes;
}

describe('samples/access/ coverage', () => {
  it('lists the same files on disk as the expected table', () => {
    expect(walk(samplesDir)).toEqual(samples.map((s) => s.file).sort());
  });
});

describe('exhume_access on every Access sample', () => {
  // Enumerated at test time so a newly added sample is exercised even before it is tabulated.
  // The coverage test above fails until the table is updated.
  const onDisk = walk(samplesDir);
  const known = new Map(samples.map((s) => [s.file, s]));

  for (const file of onDisk) {
    describe(file, () => {
      const sample = known.get(file);

      it('previews table 0 with the oracle row counts, naming and outcome', async () => {
        const deps = createNodeDeps(samplesDir);
        const out = structured(await handleExhumeAccess(deps, { path: join(samplesDir, file) }));

        expect(out.outcome).not.toBe('unreadable');
        expect(out.writtenFiles).toBeNull();
        expect(out.naming).toEqual(slugifyTableNames(out.fileReport.tables.map((t) => t.name)));

        expect(out.preview).not.toBeNull();
        const first = out.fileReport.tables[0];
        expect(first).toBeDefined();
        if (out.preview === null || first === undefined) return;
        expect(out.preview.totalRows).toBe(first.rowCount);
        expect(out.preview.includedRows).toBeLessThanOrEqual(50);
        expect(out.preview.rows.length).toBe(out.preview.includedRows);
        expect(out.preview.columns.length).toBeGreaterThan(0);

        if (sample === undefined) return;
        expect(out.outcome).toBe(sample.outcome);
        const actual: Record<string, number> = {};
        for (const t of out.fileReport.tables) actual[t.name] = t.rowCount;
        expect(actual).toEqual(sample.tables);
        expect(out.fileReport.tables.map((t) => t.name)).toEqual(Object.keys(sample.tables));
        // File-level diagnostics are a subset of the expected codes; table-level codes are
        // checked in the outputDir case, where the table reports are on disk.
        for (const d of out.fileReport.diagnostics) expect(sample.codes).toContain(d.code);
        // The catalog code is listed once, at file level only.
        const fileCodes = out.fileReport.diagnostics.map((d) => d.code);
        const catalogCount = fileCodes.filter((c) => c === CATALOG_CODE).length;
        expect(catalogCount).toBe(sample.codes.includes(CATALOG_CODE) ? 1 : 0);
        expect(fileCodes).not.toContain('MDB_DELETED_SLOT_EMPTY');
        const tableDiagnostics = out.fileReport.tables.reduce((n, t) => n + t.diagnosticCount, 0);
        if (sample.codes.length === 0) {
          expect(tableDiagnostics + out.fileReport.diagnostics.length).toBe(0);
        } else {
          expect(tableDiagnostics + out.fileReport.diagnostics.length).toBeGreaterThan(0);
        }
      });

      it('writes the Output_Set, refuses a second run, and reproduces it with overwrite', async () => {
        const root = makeTempRoot();
        const stem = basename(file).replace(/\.[^.]+$/u, '');
        const input = join(root, basename(file));
        copyFileSync(join(samplesDir, file), input);
        const outputDir = join(root, 'out');
        mkdirSync(outputDir);
        const deps = createNodeDeps(root);

        const first = structured(await handleExhumeAccess(deps, { path: input, outputDir }));
        const tableCount = first.fileReport.tables.length;
        expect(first.preview).toBeNull();
        expect(first.writtenFiles).not.toBeNull();

        const expectedNames = new Set([`${stem}.report.json`, `${stem}.report.txt`]);
        for (const entry of first.naming) {
          for (const suffix of ['csv', 'report.json', 'report.txt']) {
            expectedNames.add(`${stem}.${entry.slug}.${suffix}`);
          }
        }
        const names = readdirSync(outputDir);
        expect(new Set(names)).toEqual(expectedNames);
        expect(names).toHaveLength(2 + 3 * tableCount);
        const sizes = names.reduce((n, name) => n + statSync(join(outputDir, name)).size, 0);
        expect(first.writtenFiles).toEqual({ count: 2 + 3 * tableCount, bytes: sizes });

        if (sample !== undefined) {
          expect(first.outcome).toBe(sample.outcome);
          expect(tableCount).toBe(Object.keys(sample.tables).length);
          const codes = new Set(first.fileReport.diagnostics.map((d) => d.code));
          for (const entry of first.naming) {
            const report = JSON.parse(
              readFileSync(join(outputDir, `${stem}.${entry.slug}.report.json`), 'utf8'),
            ) as ParsedTableReport;
            for (const d of report.diagnostics) {
              expect(d.code).not.toBe(CATALOG_CODE);
              expect(d.code).not.toBe('MDB_DELETED_SLOT_EMPTY');
              codes.add(d.code);
            }
          }
          expect([...codes].sort()).toEqual([...sample.codes].sort());
        }

        const before = snapshot(outputDir);

        const refused = await handleExhumeAccess(deps, { path: input, outputDir });
        expect(refused).toEqual(outputExistsError(join(outputDir, `${stem}.report.json`)));
        expect(snapshot(outputDir)).toEqual(before);

        const second = structured(
          await handleExhumeAccess(deps, { path: input, outputDir, overwrite: true }),
        );
        expect(second.writtenFiles).toEqual(first.writtenFiles);
        expect(snapshot(outputDir)).toEqual(before);
      });
    });
  }
});
