// Real-sample regression for the catalog deleted-slot code. Core cannot read samples/, so the
// files are read here. Empty deleted slots of the system catalog (MSysObjects) are reported once,
// at file level, under MDB_CATALOG_DELETED_SLOT_EMPTY. No per-table report holds a deleted-slot
// code. Assertions use Diagnostic.code only.
import { readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { exhumeAccess } from '@exhumed/core';
import { run } from '../src/cli.js';
import type { FsAccess } from '../src/fs-access.js';

const samplesDir = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
  'samples',
  'access',
);

const files = [
  'jackcess/overflowTestV2000.mdb',
  'jackcess/testV2007.accdb',
  'jackcess/unsupportedFieldsTestV2007.accdb',
];

function count(codes: string[], code: string): number {
  return codes.filter((c) => c === code).length;
}

function exitCodeOf(file: string, bytes: Uint8Array): number {
  const input = `/in/${basename(file)}`;
  const store = new Map<string, Uint8Array | string>([[input, bytes]]);
  const fs: FsAccess = {
    readFile(path) {
      const data = store.get(path);
      if (data === undefined) return { error: `not found: ${path}` };
      return typeof data === 'string' ? new TextEncoder().encode(data) : data;
    },
    readDir: () => [],
    exists: (path) => store.has(path),
    writeFile(path, data) {
      store.set(path, data);
      return undefined;
    },
    mkdir: () => undefined,
  };
  return run([input], { stdout: () => undefined, stderr: () => undefined, fs });
}

describe('Catalog deleted slots on the jackcess samples', () => {
  for (const file of files) {
    describe(file, () => {
      const bytes = new Uint8Array(readFileSync(join(samplesDir, file)));
      const result = exhumeAccess(bytes);

      it('lists MDB_CATALOG_DELETED_SLOT_EMPTY once at file level and not the table code', () => {
        expect(result.ok).toBe(true);
        const codes = result.fileReport.diagnostics.map((d) => d.code);
        expect(count(codes, 'MDB_CATALOG_DELETED_SLOT_EMPTY')).toBe(1);
        expect(count(codes, 'MDB_DELETED_SLOT_EMPTY')).toBe(0);
      });

      it('lists no deleted-slot code in any per-table report', () => {
        if (!result.ok) throw new Error('parse failed');
        expect(result.tableReports.length).toBeGreaterThan(0);
        for (const report of result.tableReports) {
          const codes = report.diagnostics.map((d) => d.code);
          expect(codes).not.toContain('MDB_CATALOG_DELETED_SLOT_EMPTY');
          expect(codes).not.toContain('MDB_DELETED_SLOT_EMPTY');
        }
        for (const table of result.database.tables) {
          const codes = table.diagnostics.map((d) => d.code);
          expect(codes).not.toContain('MDB_CATALOG_DELETED_SLOT_EMPTY');
          expect(codes).not.toContain('MDB_DELETED_SLOT_EMPTY');
        }
      });

      it('keeps every diagnostic offset within the file length', () => {
        if (!result.ok) throw new Error('parse failed');
        const all = [
          ...result.fileReport.diagnostics,
          ...result.tableReports.flatMap((report) => report.diagnostics),
        ];
        expect(all.length).toBeGreaterThan(0);
        for (const d of all) {
          expect(d.offset).toBeGreaterThanOrEqual(0);
          expect(d.offset).toBeLessThanOrEqual(bytes.length);
        }
      });

      it('exits with code 1', () => {
        expect(exitCodeOf(file, bytes)).toBe(1);
      });
    });
  }

  it('keeps the unknown and unsupported column codes in the Test table report', () => {
    const result = exhumeAccess(
      new Uint8Array(readFileSync(join(samplesDir, 'jackcess/unsupportedFieldsTestV2007.accdb'))),
    );
    if (!result.ok) throw new Error('parse failed');
    const index = result.database.tables.findIndex((t) => t.name === 'Test');
    expect(index).toBeGreaterThanOrEqual(0);
    const codes = (result.tableReports[index]?.diagnostics ?? []).map((d) => d.code);
    expect(codes).toContain('MDB_COLUMN_TYPE_UNKNOWN');
    expect(codes).toContain('MDB_COLUMN_TYPE_UNSUPPORTED');
  });
});
