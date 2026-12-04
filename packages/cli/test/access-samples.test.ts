// Real-file verification of the Access parser against samples/access/.
// The files are licensed public samples (see samples/README.md and samples/licenses/). The table
// names and row counts below were read with mdbtools 1.0.1 (samples/README.md, "Independent
// validation"). mdbtools is an independent oracle: the counts are not Exhumed output and must not
// be regenerated from the parser.
import { readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { exhumeAccess } from '@exhumed/core';
import type { AccessEngine, AccessExhumation } from '@exhumed/core';
import { run } from '../src/cli.js';
import type { FsAccess } from '../src/fs-access.js';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const samplesDir = join(repoRoot, 'samples', 'access');

interface Sample {
  file: string;
  engine: AccessEngine;
  tables: Record<string, number>;
}

const samples: Sample[] = [
  {
    file: 'access-examples/Access_Example_VBA.accdb',
    engine: 'ACE_2007',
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
  },
  {
    file: 'jackcess/testV1997.mdb',
    engine: 'JET3',
    tables: { Table1: 2, Table2: 0, Table3: 0, Table4: 0 },
  },
  { file: 'jackcess/test2V2000.mdb', engine: 'JET4', tables: { MSP_PROJECTS: 1 } },
  { file: 'jackcess/overflowTestV2000.mdb', engine: 'JET4', tables: { Table1: 7 } },
  {
    file: 'jackcess/testTurkishV2003.mdb',
    engine: 'JET4',
    tables: { '\u0130stanbul': 1, Table1: 1 },
  },
  {
    file: 'jackcess/testV2007.accdb',
    engine: 'ACE_2007',
    tables: { Table1: 2, Table2: 0, Table3: 0, Table4: 0 },
  },
  { file: 'jackcess/testEmoticonsV2010.accdb', engine: 'ACE_2010', tables: { data: 80 } },
  { file: 'jackcess/unsupportedFieldsTestV2007.accdb', engine: 'ACE_2007', tables: { Test: 3 } },
];

const loaded = new Map<string, AccessExhumation>();
function load(file: string): AccessExhumation {
  let result = loaded.get(file);
  if (result === undefined) {
    result = exhumeAccess(new Uint8Array(readFileSync(join(samplesDir, file))));
    loaded.set(file, result);
  }
  return result;
}

function liveRowCount(rows: { deleted: boolean }[]): number {
  return rows.filter((row) => !row.deleted).length;
}

function tableNamed(result: AccessExhumation, name: string) {
  if (!result.ok) throw new Error('parse failed');
  const table = result.database.tables.find((t) => t.name === name);
  if (table === undefined) throw new Error(`table ${name} missing`);
  return table;
}

describe('Access samples against the mdbtools 1.0.1 oracle', () => {
  for (const sample of samples) {
    describe(sample.file, () => {
      it('parses, is not encrypted, and reports the expected engine', () => {
        const result = load(sample.file);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.database.encrypted).toBe(false);
        expect(result.database.version.engine).toBe(sample.engine);
        expect(result.fileReport.source.encrypted).toBe(false);
        expect(result.fileReport.source.engine).toBe(sample.engine);
        expect(result.fileReport.diagnostics.map((d) => d.code)).not.toContain(
          'MDB_DATABASE_ENCRYPTED',
        );
      });

      it('returns exactly the user tables listed by mdbtools', () => {
        const result = load(sample.file);
        if (!result.ok) throw new Error('parse failed');
        const names = result.database.tables.map((t) => t.name).sort();
        expect(names).toEqual(Object.keys(sample.tables).sort());
      });

      it('returns the mdbtools row count for every table', () => {
        const result = load(sample.file);
        if (!result.ok) throw new Error('parse failed');
        const actual: Record<string, number> = {};
        for (const table of result.database.tables) actual[table.name] = liveRowCount(table.rows);
        expect(actual).toEqual(sample.tables);
      });

      it('emits one recovered report with passed checks for each table', () => {
        const result = load(sample.file);
        if (!result.ok) throw new Error('parse failed');
        expect(result.tableReports).toHaveLength(result.database.tables.length);
        for (const report of result.tableReports) {
          expect(report.outcome).toBe('RECOVERED');
          expect(report.summary.checksPassed).toBeGreaterThan(0);
          expect(report.summary.checksFailed).toBe(0);
          expect(report.checks.some((check) => check.outcome === 'passed')).toBe(true);
          expect(report.checks.every((check) => check.outcome !== 'failed')).toBe(true);
        }
      });
    });
  }

  it('keeps the zero-row tables present', () => {
    const empty: [string, string][] = [
      ['access-examples/Access_Example_VBA.accdb', 'tblContacts'],
      ['access-examples/Access_Example_VBA.accdb', 'tblFileList'],
      ['jackcess/testV1997.mdb', 'Table2'],
      ['jackcess/testV1997.mdb', 'Table3'],
      ['jackcess/testV1997.mdb', 'Table4'],
      ['jackcess/testV2007.accdb', 'Table2'],
      ['jackcess/testV2007.accdb', 'Table3'],
      ['jackcess/testV2007.accdb', 'Table4'],
    ];
    for (const [file, name] of empty) {
      expect(tableNamed(load(file), name).rows).toHaveLength(0);
    }
  });

  it('carries unsupported columns without dropping rows or values', () => {
    const result = load('jackcess/unsupportedFieldsTestV2007.accdb');
    const table = tableNamed(result, 'Test');
    expect(table.rows).toHaveLength(3);

    const byName = new Map(table.columns.map((c) => [c.name, c]));
    for (const name of ['UnknownVar', 'UnknownFix', 'UnknownComplex']) {
      expect(byName.has(name)).toBe(true);
    }
    const codes = (column: string): string[] =>
      table.diagnostics
        .filter((d) => d.found.includes(column) || d.expected.includes(column))
        .map((d) => d.code);
    expect(codes('UnknownVar')).toContain('MDB_COLUMN_TYPE_UNKNOWN');
    expect(codes('UnknownFix')).toContain('MDB_COLUMN_TYPE_UNKNOWN');
    expect(codes('UnknownComplex')).toContain('MDB_COLUMN_TYPE_UNSUPPORTED');

    for (const name of ['UnknownVar', 'UnknownFix', 'UnknownComplex']) {
      const index = table.columns.findIndex((c) => c.name === name);
      expect(index).toBeGreaterThanOrEqual(0);
      for (const row of table.rows) {
        expect(row.values).toHaveLength(table.columns.length);
        const value = row.values[index];
        expect(value === null || value instanceof Uint8Array || typeof value === 'number').toBe(
          true,
        );
      }
    }
  });

  it('reads astral-plane text from testEmoticonsV2010', () => {
    const table = tableNamed(load('jackcess/testEmoticonsV2010.accdb'), 'data');
    expect(table.rows).toHaveLength(80);
    const astral = /[\u{10000}-\u{10FFFF}]/u;
    const found = table.rows.some((row) =>
      row.values.some((value) => typeof value === 'string' && astral.test(value)),
    );
    expect(found).toBe(true);
  });

  it('reads memo content from Access_Example_VBA', () => {
    const result = load('access-examples/Access_Example_VBA.accdb');
    const cmd = tableNamed(result, 'CMD_LINE_TB');
    const descIndex = cmd.columns.findIndex((c) => c.name === 'DESCRIPTION');
    expect(descIndex).toBeGreaterThanOrEqual(0);
    const descriptions = cmd.rows.map((row) => row.values[descIndex]);
    expect(descriptions.some((v) => typeof v === 'string' && v.length > 0)).toBe(true);

    const ribbons = tableNamed(result, 'USysRibbons');
    const xmlIndex = ribbons.columns.findIndex((c) => c.name === 'RibbonXML');
    expect(xmlIndex).toBeGreaterThanOrEqual(0);
    const xml = ribbons.rows.map((row) => row.values[xmlIndex]);
    expect(xml.some((v) => typeof v === 'string' && v.length > 0 && v.startsWith('<'))).toBe(true);
  });
});

// Full CLI runs over every published sample. An in-memory FsAccess keeps the run off disk.
//
// Table sets: `mdb-tables -1` (mdbtools 1.0.1, run on 2026-12-03) lists the same user tables as the
// `samples` array above for all eight files, so no difference is left to reconcile. mdbtools omits
// system tables (MSys*) by default and the CLI emits none either. The CLI would also write a
// hidden table (MDB_TABLE_HIDDEN) that mdb-tables skips, but none of these samples holds one.
//
// Exit codes: 1 means a warning was raised, 0 means none. MDB_CATALOG_DELETED_SLOT_EMPTY is raised
// when a deleted slot of the system catalog holds no recoverable bytes. It is listed at file level
// only. The three files below contain such slots, so they exit 1.
// unsupportedFieldsTestV2007.accdb also carries columns of types the parser reports instead of
// guessing.
const CATALOG_CODE = 'MDB_CATALOG_DELETED_SLOT_EMPTY';
const expectedWarnings: Record<string, { exitCode: 0 | 1; codes: string[] }> = {
  'jackcess/overflowTestV2000.mdb': { exitCode: 1, codes: [CATALOG_CODE] },
  'jackcess/testV2007.accdb': { exitCode: 1, codes: [CATALOG_CODE] },
  'jackcess/unsupportedFieldsTestV2007.accdb': {
    exitCode: 1,
    codes: ['MDB_COLUMN_TYPE_UNKNOWN', 'MDB_COLUMN_TYPE_UNSUPPORTED', CATALOG_CODE],
  },
};

function createMemoryFs(initial: Record<string, Uint8Array>): {
  fs: FsAccess;
  files: Map<string, Uint8Array | string>;
} {
  const files = new Map<string, Uint8Array | string>(Object.entries(initial));
  const fs: FsAccess = {
    readFile(path) {
      const data = files.get(path);
      if (data === undefined) return { error: `not found: ${path}` };
      return typeof data === 'string' ? new TextEncoder().encode(data) : data;
    },
    readDir: () => [],
    exists: (path) => files.has(path),
    writeFile(path, data) {
      files.set(path, data);
      return undefined;
    },
    mkdir: () => undefined,
  };
  return { fs, files };
}

function text(data: Uint8Array | string | undefined): string {
  if (data === undefined) throw new Error('file was not written');
  return typeof data === 'string' ? data : new TextDecoder().decode(data);
}

interface ParsedFileReport {
  tables: { index: number; name: string; slug: string; rowCount: number }[];
  diagnostics: { code: string }[];
}
interface ParsedTableReport {
  diagnostics: { code: string }[];
}

describe('Full CLI run on every Access sample', () => {
  for (const sample of samples) {
    it(`${sample.file}: writes the full Output_Set and the known exit code`, () => {
      const stem = basename(sample.file).replace(/\.[^.]+$/u, '');
      const input = `/in/${basename(sample.file)}`;
      const { fs, files } = createMemoryFs({
        [input]: new Uint8Array(readFileSync(join(samplesDir, sample.file))),
      });
      const out: string[] = [];
      const err: string[] = [];

      const code = run([input], { stdout: (t) => out.push(t), stderr: (t) => err.push(t), fs });

      const expected = expectedWarnings[sample.file] ?? { exitCode: 0, codes: [] };
      expect(code).toBe(expected.exitCode);
      expect(err).toEqual([]);
      expect(out).toHaveLength(1);
      expect(out[0]?.endsWith('\n')).toBe(true);
      expect(out[0]?.slice(0, -1)).not.toContain('\n');

      const tableCount = Object.keys(sample.tables).length;
      const written = [...files.keys()].filter((path) => path !== input);
      expect(written).toHaveLength(2 + 3 * tableCount);

      const fileReport = JSON.parse(text(files.get(`/in/${stem}.report.json`))) as ParsedFileReport;
      expect(fileReport.tables).toHaveLength(tableCount);
      expect(fileReport.tables.map((t) => t.name).sort()).toEqual(
        Object.keys(sample.tables).sort(),
      );

      const expectedPaths = new Set([`/in/${stem}.report.json`, `/in/${stem}.report.txt`]);
      const codes = new Set(fileReport.diagnostics.map((d) => d.code));
      const fileLevelCatalog = fileReport.diagnostics.filter((d) => d.code === CATALOG_CODE);
      expect(fileLevelCatalog).toHaveLength(expected.codes.includes(CATALOG_CODE) ? 1 : 0);
      for (const table of fileReport.tables) {
        const base = `/in/${stem}.${table.slug}`;
        for (const suffix of ['.csv', '.report.json', '.report.txt']) {
          expect(files.has(base + suffix)).toBe(true);
          expectedPaths.add(base + suffix);
        }
        expect(table.rowCount).toBe(sample.tables[table.name]);
        const tableReport = JSON.parse(text(files.get(`${base}.report.json`))) as ParsedTableReport;
        for (const d of tableReport.diagnostics) {
          expect(d.code).not.toBe(CATALOG_CODE);
          expect(d.code).not.toBe('MDB_DELETED_SLOT_EMPTY');
          codes.add(d.code);
        }
      }
      expect(new Set(written)).toEqual(expectedPaths);
      expect([...codes].sort()).toEqual([...expected.codes].sort());
    });
  }
});
