import * as fc from 'fast-check';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { computeOutputPaths } from '../src/outputs.js';
import { arbSafeFileNameSegment } from './arbitraries.js';

const arbDir = fc
  .array(fc.stringMatching(/^[A-Za-z0-9_-]{1,6}$/), { minLength: 1, maxLength: 3 })
  .map((parts) => join('/', ...parts));

describe('computeOutputPaths', () => {
  // Feature: cli, Property 9: Output path naming is a pure function of Target_File and `--out-dir`
  // **Validates: Requirements 4.1, 4.2**
  it('names outputs from the stem with only the final extension removed', () => {
    fc.assert(
      fc.property(
        arbSafeFileNameSegment,
        arbDir,
        fc.option(arbDir, { nil: undefined }),
        ({ base, fileName }, inputDir, outDir) => {
          const targetFile = join(inputDir, fileName);
          const dir = outDir ?? inputDir;
          const first = computeOutputPaths(targetFile, outDir);
          expect(first).toEqual({
            csv: join(dir, `${base}.csv`),
            reportJson: join(dir, `${base}.report.json`),
            reportText: join(dir, `${base}.report.txt`),
          });
          // Pure: the same inputs give the same result.
          expect(computeOutputPaths(targetFile, outDir)).toEqual(first);
        },
      ),
      { numRuns: 100 },
    );
  });
});
