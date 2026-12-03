import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { FsAccess } from '../src/fs-access.js';
import { computeOutputPaths } from '../src/outputs.js';
import { writeOutputSet } from '../src/write.js';
import { arbExhumationStub, arbSafeFileNameSegment } from './arbitraries.js';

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

describe('writeOutputSet overwrite protection', () => {
  // Feature: cli, Property 10: Overwrite protection is all-or-nothing and `--force` is the only override
  // **Validates: Requirements 4.3, 4.4**
  it('without force writes nothing when any path exists; with force writes the full set', () => {
    fc.assert(
      fc.property(
        arbExhumationStub,
        arbSafeFileNameSegment,
        fc.record({ csv: fc.boolean(), reportJson: fc.boolean(), reportText: fc.boolean() }),
        fc.string({ minLength: 1 }),
        fc.boolean(),
        (exhumation, { fileName }, present, priorContent, force) => {
          const paths = computeOutputPaths(`/in/${fileName}`, undefined);
          const all = [
            { key: 'csv', path: paths.csv },
            { key: 'reportJson', path: paths.reportJson },
            { key: 'reportText', path: paths.reportText },
          ] as const;
          const existing = all.filter((p) => present[p.key]).map((p) => p.path);

          const fs = createMemoryFs();
          for (const path of existing) fs.files.set(path, priorContent);
          const before = new Map(fs.files);

          const result = writeOutputSet(paths, exhumation, { force, outDir: undefined }, fs);

          if (existing.length > 0 && !force) {
            // R4.3: all-or-nothing, nothing written, prior content unchanged.
            expect(result.ok).toBe(false);
            if (!result.ok) {
              expect(existing).toContain(result.path);
              expect(result.reason.length).toBeGreaterThan(0);
            }
            expect(fs.files).toEqual(before);
          } else {
            // R4.4: no conflict, or --force given: the full set for the outcome is written.
            expect(result.ok).toBe(true);
            const expectedPaths = exhumation.ok
              ? [paths.csv, paths.reportJson, paths.reportText]
              : [paths.reportJson, paths.reportText];
            for (const path of expectedPaths) {
              expect(fs.files.has(path)).toBe(true);
            }
            if (force) {
              // Replaced, not merely present: content equals a write into an empty filesystem.
              const fresh = createMemoryFs();
              const freshResult = writeOutputSet(
                paths,
                exhumation,
                { force: false, outDir: undefined },
                fresh,
              );
              expect(freshResult.ok).toBe(true);
              for (const path of expectedPaths) {
                expect(fresh.files.get(path)).not.toBe(undefined);
                expect(fs.files.get(path)).toEqual(fresh.files.get(path));
              }
              // A pre-existing file outside the written set is left as it was.
              for (const path of existing) {
                if (!expectedPaths.includes(path)) {
                  expect(fs.files.get(path)).toBe(priorContent);
                }
              }
            }
            expect(fs.files.has(paths.csv)).toBe(exhumation.ok || existing.includes(paths.csv));
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});
