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

describe('writeOutputSet file set', () => {
  // Feature: cli, Property 3: The written file set depends only on whether the Exhumation succeeded
  // **Validates: Requirements 2.2, 2.3, 2.4**
  it('writes three files when ok, and only the two report files when not ok', () => {
    fc.assert(
      fc.property(
        arbExhumationStub,
        arbSafeFileNameSegment,
        fc.boolean(),
        (exhumation, { fileName }, force) => {
          const fs = createMemoryFs();
          const paths = computeOutputPaths(`/in/${fileName}`, undefined);
          const result = writeOutputSet(paths, exhumation, { force, outDir: undefined }, fs);

          expect(result.ok).toBe(true);
          const expectedPaths = exhumation.ok
            ? [paths.csv, paths.reportJson, paths.reportText]
            : [paths.reportJson, paths.reportText];
          expect([...fs.files.keys()].sort()).toEqual([...expectedPaths].sort());
          expect(fs.files.has(paths.csv)).toBe(exhumation.ok);

          // The CSV is never written without the report JSON.
          if (fs.files.has(paths.csv)) {
            expect(fs.files.has(paths.reportJson)).toBe(true);
          }

          if (result.ok) {
            const expectedWritten = exhumation.ok
              ? ['csv', 'reportJson', 'reportText']
              : ['reportJson', 'reportText'];
            expect([...result.value.written].sort()).toEqual([...expectedWritten].sort());
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});
