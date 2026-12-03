import * as fc from 'fast-check';
import { basename, dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { computeAccessOutputPaths } from '../src/access-outputs.js';
import { arbSafeFileNameSegment } from './arbitraries.js';

const arbDir = fc
  .array(fc.stringMatching(/^[A-Za-z0-9_-]{1,6}$/), { minLength: 1, maxLength: 3 })
  .map((parts) => join('/', ...parts));

const arbTableNames = fc.array(
  fc.oneof(
    fc.string({ maxLength: 12 }),
    fc.constantFrom('', 'CON', 'con', 'Orders', 'orders', '../x', '..\\..\\etc', 'a/b', 'a.b'),
    fc.string({ minLength: 130, maxLength: 160 }),
  ),
  { maxLength: 12 },
);

function allPaths(p: ReturnType<typeof computeAccessOutputPaths>): string[] {
  return [
    p.fileReportJson,
    p.fileReportText,
    ...p.tables.flatMap((t) => [t.csv, t.reportJson, t.reportText]),
  ];
}

describe('computeAccessOutputPaths', () => {
  // Feature: access-surfaces, Task 7.1: Access output path naming
  // **Validates: Requirements 3.1, 4.1**
  it('yields 2 + 3N distinct, case-insensitively distinct paths directly under the directory', () => {
    fc.assert(
      fc.property(
        arbSafeFileNameSegment,
        arbDir,
        fc.option(arbDir, { nil: undefined }),
        arbTableNames,
        ({ base, fileName }, inputDir, outDir, names) => {
          const targetFile = join(inputDir, fileName);
          const dir = outDir ?? inputDir;
          const result = computeAccessOutputPaths(targetFile, outDir, names);
          const paths = allPaths(result);
          expect(paths).toHaveLength(2 + 3 * names.length);
          expect(new Set(paths.map((p) => p.toLowerCase())).size).toBe(paths.length);
          for (const p of paths) {
            // No traversal: every path is a direct child of the chosen directory.
            expect(dirname(p)).toBe(dir);
            expect(basename(p).startsWith(`${base}.`)).toBe(true);
          }
          expect(result.fileReportJson).toBe(join(dir, `${base}.report.json`));
          expect(result.fileReportText).toBe(join(dir, `${base}.report.txt`));
          result.tables.forEach((t, i) => {
            expect(t.index).toBe(i);
            expect(t.name).toBe(names[i]);
            expect(t.csv).toBe(join(dir, `${base}.${t.slug}.csv`));
            expect(t.reportJson).toBe(join(dir, `${base}.${t.slug}.report.json`));
            expect(t.reportText).toBe(join(dir, `${base}.${t.slug}.report.txt`));
          });
          // Deterministic.
          expect(computeAccessOutputPaths(targetFile, outDir, names)).toEqual(result);
        },
      ),
      { numRuns: 100 },
    );
  });

  it('produces only the file-level pair when there are no tables', () => {
    const result = computeAccessOutputPaths('/in/Client.mdb', '/out', []);
    expect(result).toEqual({
      fileReportJson: join('/out', 'Client.report.json'),
      fileReportText: join('/out', 'Client.report.txt'),
      tables: [],
    });
  });
});
