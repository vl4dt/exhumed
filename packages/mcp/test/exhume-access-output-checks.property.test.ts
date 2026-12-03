import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { AccessExhumation } from '@exhumed/core';
import * as fc from 'fast-check';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import {
  outputDirectoryMissingError,
  outputExistsError,
  outputIsSymlinkError,
  outsideRootError,
} from '../src/errors.js';
import { handleExhumeAccess } from '../src/tools/exhume-access.js';
import { createFakeDeps } from './fake-deps.js';

// Feature: access-surfaces, Property 17: MCP Access output-target checks run for every planned file before any write.
// **Validates: Requirements 7.2, 7.3, 7.4**
//
// Core's exhumeAccess is replaced by a synthetic exhumation with N tables. Only the call
// outcome and the writeFile count are asserted; the content of the written files belongs to
// tasks 18.1 and 18.3.

const core = vi.hoisted(() => ({
  tableCount: 1,
  template: undefined as unknown,
}));

vi.mock('@exhumed/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@exhumed/core')>();
  return {
    ...actual,
    exhumeAccess: (): AccessExhumation => {
      const template = core.template as Extract<AccessExhumation, { ok: true }>;
      const names = Array.from({ length: core.tableCount }, (_, i) => `Table${i}`);
      const baseTable = template.database.tables[0];
      const baseEntry = template.fileReport.tables[0];
      const baseReport = template.tableReports[0];
      if (baseTable === undefined || baseEntry === undefined || baseReport === undefined) {
        throw new Error('template exhumation has no table');
      }
      return {
        ...template,
        database: {
          ...template.database,
          tables: names.map((name) => ({ ...baseTable, name })),
        },
        fileReport: {
          ...template.fileReport,
          tables: names.map((name, index) => ({ ...baseEntry, index, name })),
          summary: { ...template.fileReport.summary, tableCount: names.length },
        },
        tableReports: names.map(() => baseReport),
      };
    },
  };
});

const ROOT = '/root';
const INPUT = `${ROOT}/ledger.mdb`;
const OUT_DIR = `${ROOT}/out`;
const SENTINEL = new Uint8Array([9, 9, 9]);

/** "Standard Jet DB" at bytes 4 to 18, so classifyInput does not report a DBF. */
const accessBytes = new Uint8Array(64);
accessBytes.set(new TextEncoder().encode('Standard Jet DB'), 4);

beforeAll(async () => {
  const actual = await vi.importActual<typeof import('@exhumed/core')>('@exhumed/core');
  const here = dirname(fileURLToPath(import.meta.url));
  const sample = join(here, '..', '..', '..', 'samples', 'access', 'jackcess', 'testV1997.mdb');
  core.template = actual.exhumeAccess(new Uint8Array(readFileSync(sample)));
});

/** The planned Output_Set, in the order of Requirement 7.1: 2 file-level + 3 per table. */
function plannedFiles(tableCount: number): string[] {
  const names = Array.from({ length: tableCount }, (_, i) => `Table${i}`);
  const paths = [`${OUT_DIR}/ledger.report.json`, `${OUT_DIR}/ledger.report.txt`];
  for (const [i] of names.entries()) {
    const slug = `Table${i}`; // names are already within [A-Za-z0-9_-], so the slug is the name
    paths.push(
      `${OUT_DIR}/ledger.${slug}.csv`,
      `${OUT_DIR}/ledger.${slug}.report.json`,
      `${OUT_DIR}/ledger.${slug}.report.txt`,
    );
  }
  return paths;
}

const arbTableCount = fc.integer({ min: 1, max: 4 });

/** A table count plus an index into the planned list, so shrinking reduces both. */
const arbPlannedChoice = arbTableCount.chain((tableCount) =>
  fc.record({
    tableCount: fc.constant(tableCount),
    index: fc.integer({ min: 0, max: 2 + 3 * tableCount - 1 }),
  }),
);

function setup(
  tableCount: number,
  extra: {
    files?: Record<string, Uint8Array>;
    symlinks?: Record<string, string>;
    directories?: string[];
  } = {},
) {
  core.tableCount = tableCount;
  return createFakeDeps(
    { [INPUT]: accessBytes, ...(extra.files ?? {}) },
    {
      allowedRoot: ROOT,
      directories: [OUT_DIR, ...(extra.directories ?? [])],
      ...(extra.symlinks !== undefined ? { symlinks: extra.symlinks } : {}),
    },
  );
}

describe('Property 17: output-target checks run for every planned file before any write', () => {
  it('plans 2 + 3N files, including the last table CSV', () => {
    fc.assert(
      fc.property(arbTableCount, (n) => {
        const planned = plannedFiles(n);
        expect(planned).toHaveLength(2 + 3 * n);
        expect(planned).toContain(`${OUT_DIR}/ledger.Table${n - 1}.csv`);
      }),
    );
  });

  it('refuses a pre-existing file without overwrite and writes nothing', async () => {
    await fc.assert(
      fc.asyncProperty(arbPlannedChoice, async ({ tableCount, index }) => {
        const planned = plannedFiles(tableCount);
        const target = planned[index];
        if (target === undefined) throw new Error('index outside the planned list');
        const fake = setup(tableCount, { files: { [target]: SENTINEL } });

        const result = await handleExhumeAccess(fake.deps, { path: INPUT, outputDir: OUT_DIR });

        expect(result).toStrictEqual(outputExistsError(target));
        expect(fake.calls.writeFile).toBe(0);
        expect(fake.writes).toHaveLength(0);
        expect(fake.files.get(target)).toStrictEqual(SENTINEL);
        expect(fake.files.size).toBe(2);
      }),
    );
  });

  it('refuses a symlink at any planned path, whatever overwrite says, and writes nothing', async () => {
    await fc.assert(
      fc.asyncProperty(
        arbPlannedChoice,
        fc.constantFrom<boolean | undefined>(undefined, false, true),
        fc.boolean(),
        async ({ tableCount, index }, overwrite, danglingLink) => {
          const planned = plannedFiles(tableCount);
          const target = planned[index];
          if (target === undefined) throw new Error('index outside the planned list');
          const linkTarget = `${ROOT}/elsewhere.txt`;
          const fake = setup(tableCount, {
            files: danglingLink ? {} : { [linkTarget]: SENTINEL },
            symlinks: { [target]: linkTarget },
          });

          const result = await handleExhumeAccess(fake.deps, {
            path: INPUT,
            outputDir: OUT_DIR,
            ...(overwrite !== undefined ? { overwrite } : {}),
          });

          expect(result).toStrictEqual(outputIsSymlinkError(target));
          expect(fake.calls.writeFile).toBe(0);
          expect(fake.writes).toHaveLength(0);
          expect(fake.symlinks.get(target)).toBe(linkTarget);
          if (!danglingLink) expect(fake.files.get(linkTarget)).toStrictEqual(SENTINEL);
        },
      ),
    );
  });

  it('names one of the existing files when several exist, and writes nothing', async () => {
    await fc.assert(
      fc.asyncProperty(
        arbTableCount.chain((tableCount) =>
          fc.record({
            tableCount: fc.constant(tableCount),
            indexes: fc.uniqueArray(fc.integer({ min: 0, max: 2 + 3 * tableCount - 1 }), {
              minLength: 2,
              maxLength: 2 + 3 * tableCount,
            }),
          }),
        ),
        async ({ tableCount, indexes }) => {
          const planned = plannedFiles(tableCount);
          const existing = indexes
            .map((i) => planned[i])
            .filter((p): p is string => p !== undefined);
          const fake = setup(tableCount, {
            files: Object.fromEntries(existing.map((p) => [p, SENTINEL])),
          });

          const result = await handleExhumeAccess(fake.deps, { path: INPUT, outputDir: OUT_DIR });

          expect(existing.map((p) => outputExistsError(p))).toContainEqual(result);
          expect(fake.calls.writeFile).toBe(0);
        },
      ),
    );
  });

  it('replaces pre-existing regular files when overwrite is true', async () => {
    await fc.assert(
      fc.asyncProperty(
        arbTableCount.chain((tableCount) =>
          fc.record({
            tableCount: fc.constant(tableCount),
            indexes: fc.uniqueArray(fc.integer({ min: 0, max: 2 + 3 * tableCount - 1 }), {
              minLength: 1,
              maxLength: 2 + 3 * tableCount,
            }),
          }),
        ),
        async ({ tableCount, indexes }) => {
          const planned = plannedFiles(tableCount);
          const existing = indexes
            .map((i) => planned[i])
            .filter((p): p is string => p !== undefined);
          const fake = setup(tableCount, {
            files: Object.fromEntries(existing.map((p) => [p, SENTINEL])),
          });

          const result = await handleExhumeAccess(fake.deps, {
            path: INPUT,
            outputDir: OUT_DIR,
            overwrite: true,
          });

          expect(result.isError).not.toBe(true);
          for (const path of existing) {
            const now = fake.files.get(path);
            expect(now).toBeDefined();
            expect(now).not.toStrictEqual(SENTINEL);
            expect(fake.writes.some((w) => w.path === path)).toBe(true);
          }
        },
      ),
    );
  });

  it('rejects an outputDir outside the allowed root without writing', async () => {
    await fc.assert(
      fc.asyncProperty(
        arbTableCount,
        fc.constantFrom('/elsewhere/out', '/out', `${ROOT}/../outside`),
        fc.boolean(),
        async (tableCount, outputDir, overwrite) => {
          const fake = setup(tableCount, { directories: ['/elsewhere/out', '/out', '/outside'] });

          const result = await handleExhumeAccess(fake.deps, {
            path: INPUT,
            outputDir,
            overwrite,
          });

          expect(result).toStrictEqual(outsideRootError(outputDir));
          expect(fake.calls.writeFile).toBe(0);
        },
      ),
    );
  });

  it('rejects a missing outputDir without creating it or writing', async () => {
    await fc.assert(
      fc.asyncProperty(
        arbTableCount,
        fc.stringMatching(/^[a-z]{1,8}$/),
        fc.boolean(),
        async (tableCount, name, overwrite) => {
          const outputDir = `${ROOT}/missing-${name}`;
          const fake = setup(tableCount);
          const before = new Set(fake.directories);

          const result = await handleExhumeAccess(fake.deps, {
            path: INPUT,
            outputDir,
            overwrite,
          });

          expect(result).toStrictEqual(outputDirectoryMissingError(outputDir));
          expect(fake.calls.writeFile).toBe(0);
          expect(fake.directories).toStrictEqual(before);
        },
      ),
    );
  });
});
