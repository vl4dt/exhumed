import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { FsAccess } from '../src/fs-access.js';
import { computeOutputPaths } from '../src/outputs.js';
import { writeOutputSet } from '../src/write.js';
import { arbExhumationStub, arbSafeFileNameSegment } from './arbitraries.js';

const ROOT = '/tmp-root';

function parentOf(path: string): string {
  const index = path.lastIndexOf('/');
  return index <= 0 ? '/' : path.slice(0, index);
}

/**
 * In-memory FsAccess that tracks directories. `writeFile` fails when the parent directory does
 * not exist, so a write before directory creation is observable. `mkdir` creates parents.
 * Local to this file so parallel test files cannot collide on it.
 */
function createMemoryFs(): FsAccess & {
  files: Map<string, Uint8Array | string>;
  dirs: Set<string>;
  log: string[];
} {
  const files = new Map<string, Uint8Array | string>();
  const dirs = new Set<string>(['/', ROOT]);
  const log: string[] = [];
  return {
    files,
    dirs,
    log,
    readFile(path) {
      const data = files.get(path);
      if (data === undefined) return { error: `not found: ${path}` };
      return typeof data === 'string' ? new TextEncoder().encode(data) : data;
    },
    readDir(path) {
      if (!dirs.has(path)) return { error: `not a directory: ${path}` };
      return [...files.keys()].filter((f) => parentOf(f) === path);
    },
    exists(path) {
      return files.has(path) || dirs.has(path);
    },
    writeFile(path, data) {
      if (!dirs.has(parentOf(path))) {
        return { error: `no such directory: ${parentOf(path)}` };
      }
      log.push(`write:${path}`);
      files.set(path, data);
      return undefined;
    },
    mkdir(path) {
      log.push(`mkdir:${path}`);
      const segments = path.split('/').filter((s) => s.length > 0);
      let current = '';
      for (const segment of segments) {
        current += `/${segment}`;
        dirs.add(current);
      }
      return undefined;
    },
  };
}

const arbNestedOutDir = fc
  .array(
    arbSafeFileNameSegment.map(({ fileName }) => `d${fileName.replace(/[^A-Za-z0-9]/g, '')}`),
    {
      minLength: 1,
      maxLength: 3,
    },
  )
  .map((segments) => `${ROOT}/${segments.join('/')}`);

describe('writeOutputSet output directory creation', () => {
  // Feature: cli, Property 11: A missing `--out-dir` is created before writing
  // **Validates: Requirements 4.5**
  it('creates a missing nested --out-dir and writes every Output_Set file inside it', () => {
    fc.assert(
      fc.property(
        arbExhumationStub,
        arbSafeFileNameSegment,
        arbNestedOutDir,
        fc.boolean(),
        (exhumation, { fileName }, outDir, force) => {
          const fs = createMemoryFs();
          const paths = computeOutputPaths(`/in/${fileName}`, outDir);
          expect(fs.exists(outDir)).toBe(false);

          const result = writeOutputSet(paths, exhumation, { force, outDir }, fs);

          expect(result.ok).toBe(true);
          expect(fs.dirs.has(outDir)).toBe(true);
          const expectedPaths = exhumation.ok
            ? [paths.csv, paths.reportJson, paths.reportText]
            : [paths.reportJson, paths.reportText];
          for (const path of expectedPaths) {
            expect(parentOf(path)).toBe(outDir);
            expect(fs.files.has(path)).toBe(true);
          }
          // Directory creation precedes the first write.
          const firstWrite = fs.log.findIndex((entry) => entry.startsWith('write:'));
          const firstMkdir = fs.log.findIndex((entry) => entry.startsWith('mkdir:'));
          expect(firstMkdir).toBeGreaterThanOrEqual(0);
          expect(firstMkdir).toBeLessThan(firstWrite);
        },
      ),
      { numRuns: 100 },
    );
  });
});
