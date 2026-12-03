import { slugifyTableNames } from '@exhumed/core';
import * as fc from 'fast-check';
import { basename, extname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { computeAccessOutputPaths } from '../src/access-outputs.js';
import { writeAccessOutputSet } from '../src/access-write.js';
import type { FsAccess } from '../src/fs-access.js';
import { arbAccessExhumation, arbSafeFileNameSegment } from './arbitraries.js';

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

describe('writeAccessOutputSet completeness', () => {
  // Feature: access-surfaces, Property 9: The CLI writes a complete per-table Output_Set named by slug
  // **Validates: Requirements 4.1, 4.6**
  it('writes exactly the file-level pair plus csv + two reports per table, named by slug', () => {
    fc.assert(
      fc.property(
        arbAccessExhumation.filter((e) => e.ok),
        arbSafeFileNameSegment,
        fc.constantFrom<string | undefined>(undefined, '/out'),
        (exhumation, { base, ext }, outDir) => {
          const target = `/in/${base}${ext}`;
          const stem = basename(target, extname(target));
          const names = exhumation.fileReport.tables.map((t) => t.name);
          const paths = computeAccessOutputPaths(target, outDir, names);
          const dir = outDir ?? '/in';

          const fs = createMemoryFs();
          const result = writeAccessOutputSet(paths, exhumation, { force: false, outDir }, fs);

          expect(result.ok).toBe(true);
          if (!result.ok) return;

          // Expected file set, derived from the slug rule and the stem, not from `paths`.
          const slugs = slugifyTableNames(names);
          const expected = new Set<string>([
            join(dir, `${stem}.report.json`),
            join(dir, `${stem}.report.txt`),
          ]);
          for (const entry of slugs) {
            expected.add(join(dir, `${stem}.${entry.slug}.csv`));
            expected.add(join(dir, `${stem}.${entry.slug}.report.json`));
            expected.add(join(dir, `${stem}.${entry.slug}.report.txt`));
          }

          // 2 + 3N distinct files, no others.
          expect(expected.size).toBe(2 + 3 * names.length);
          expect(new Set(fs.files.keys())).toEqual(expected);
          expect(fs.files.size).toBe(2 + 3 * names.length);

          // Naming_Manifest: the file-level JSON carries each table's slug, and the file-level
          // text lists each table's CSV filename.
          const json = fs.files.get(join(dir, `${stem}.report.json`));
          const text = fs.files.get(join(dir, `${stem}.report.txt`));
          expect(typeof json).toBe('string');
          expect(typeof text).toBe('string');
          const parsed: { tables: Array<{ slug?: unknown }> } = JSON.parse(String(json));
          expect(parsed.tables.length).toBe(slugs.length);
          slugs.forEach((entry, i) => {
            expect(parsed.tables[i]?.slug).toBe(entry.slug);
            expect(String(text)).toContain(`${stem}.${entry.slug}.csv`);
          });

          // The returned value agrees with what was written.
          expect(result.value.fileLevel).toEqual(['reportJson', 'reportText']);
          expect(result.value.tables.length).toBe(names.length);
          result.value.tables.forEach((t, i) => {
            expect(t.index).toBe(i);
            expect([...t.written].sort()).toEqual(['csv', 'reportJson', 'reportText']);
          });
        },
      ),
      { numRuns: 100 },
    );
  });
});
