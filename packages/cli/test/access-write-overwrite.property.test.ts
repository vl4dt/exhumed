import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { computeAccessOutputPaths } from '../src/access-outputs.js';
import type { AccessOutputPaths } from '../src/access-outputs.js';
import { writeAccessOutputSet } from '../src/access-write.js';
import type { FsAccess } from '../src/fs-access.js';
import { arbAccessExhumation } from './arbitraries.js';

const SENTINEL = 'PRE-EXISTING SENTINEL CONTENT';
const MAX_PATHS = 2 + 3 * 5;

/** In-memory FsAccess. Local to this file so parallel test files cannot collide on it. */
function createMemoryFs(): FsAccess & { files: Map<string, Uint8Array | string> } {
  const files = new Map<string, Uint8Array | string>();
  return {
    files,
    readFile(path) {
      const data = files.get(path);
      if (data === undefined) {
        return { error: `not found: ${path}` };
      }
      return typeof data === 'string' ? new TextEncoder().encode(data) : data;
    },
    readDir() {
      return [...files.keys()];
    },
    exists(path) {
      return files.has(path);
    },
    writeFile(path, data) {
      files.set(path, data);
      return undefined;
    },
    mkdir() {
      return undefined;
    },
  };
}

function flatten(paths: AccessOutputPaths): string[] {
  const list = [paths.fileReportJson, paths.fileReportText];
  for (const table of paths.tables) {
    list.push(table.csv, table.reportJson, table.reportText);
  }
  return [...new Set(list)];
}

/** A mask over the set's paths with at least one entry marked pre-existing. */
const arbMask = fc.tuple(
  fc.array(fc.boolean(), { minLength: MAX_PATHS, maxLength: MAX_PATHS }),
  fc.nat({ max: MAX_PATHS - 1 }),
);

describe('writeAccessOutputSet overwrite protection', () => {
  // Feature: access-surfaces, Property 11: Access Output_Set overwrite protection is all-or-nothing
  // **Validates: Requirements 4.4**
  it('without force writes nothing and names an existing path; with force replaces the set', () => {
    fc.assert(
      fc.property(arbAccessExhumation, arbMask, (exhumation, [mask, anchor]) => {
        const paths = computeAccessOutputPaths(
          '/in/Client.mdb',
          undefined,
          exhumation.fileReport.tables.map((t) => t.name),
        );
        const all = flatten(paths);
        const existing = all.filter((_, i) => mask[i] === true || i === anchor % all.length);
        expect(existing.length).toBeGreaterThan(0);

        const build = (): ReturnType<typeof createMemoryFs> => {
          const fs = createMemoryFs();
          for (const path of existing) fs.files.set(path, SENTINEL);
          return fs;
        };

        // Without force: refused, nothing created or modified.
        const guarded = build();
        const before = new Map(guarded.files);
        const refused = writeAccessOutputSet(
          paths,
          exhumation,
          { force: false, outDir: undefined },
          guarded,
        );
        expect(refused.ok).toBe(false);
        if (!refused.ok) {
          expect(existing).toContain(refused.path);
          expect(refused.reason).toContain(refused.path);
        }
        expect(guarded.files).toEqual(before);

        // With force: succeeds, and every pre-existing path in the set is replaced.
        const forced = build();
        const done = writeAccessOutputSet(
          paths,
          exhumation,
          { force: true, outDir: undefined },
          forced,
        );
        expect(done.ok).toBe(true);
        for (const path of [paths.fileReportJson, paths.fileReportText]) {
          expect(forced.files.has(path)).toBe(true);
          expect(forced.files.get(path)).not.toBe(SENTINEL);
        }
        for (const path of existing) {
          if (forced.files.has(path)) {
            expect(forced.files.get(path)).not.toBe(SENTINEL);
          }
        }
        if (exhumation.ok) {
          for (const table of paths.tables) {
            for (const path of [table.csv, table.reportJson, table.reportText]) {
              expect(forced.files.has(path)).toBe(true);
              expect(forced.files.get(path)).not.toBe(SENTINEL);
            }
          }
        }
      }),
      { numRuns: 100 },
    );
  });
});
