import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { FsAccess, FsError } from '../src/fs-access.js';
import { computeOutputPaths } from '../src/outputs.js';
import { writeOutputSet } from '../src/write.js';
import { arbExhumationStub } from './arbitraries.js';

const OUT_DIR = '/out';
const CAUSE = 'disk full';

/** FsAccess fake: only the output directory exists (unless mkdir is to fail), chosen calls fail. */
function createFailingFs(options: { failWriteOn?: string; failMkdir?: boolean }): FsAccess & {
  writes: string[];
  mkdirs: string[];
} {
  const writes: string[] = [];
  const mkdirs: string[] = [];
  return {
    writes,
    mkdirs,
    readFile: (path): FsError => ({ error: `not found: ${path}` }),
    readDir: (path): FsError => ({ error: `not a directory: ${path}` }),
    exists: (path) => path === OUT_DIR && options.failMkdir !== true,
    writeFile(path) {
      if (path === options.failWriteOn) return { error: CAUSE };
      writes.push(path);
      return undefined;
    },
    mkdir(path) {
      mkdirs.push(path);
      return options.failMkdir === true ? { error: CAUSE } : undefined;
    },
  };
}

describe('writeOutputSet filesystem write failures', () => {
  it('reports a failed write as ok:false naming the path and writes nothing after it', () => {
    fc.assert(
      fc.property(arbExhumationStub, fc.nat(2), (exhumation, pick) => {
        const paths = computeOutputPaths('/in/client.dbf', OUT_DIR);
        // Write order: reportJson, reportText, then csv (only when the exhumation succeeded).
        const order = exhumation.ok
          ? [paths.reportJson, paths.reportText, paths.csv]
          : [paths.reportJson, paths.reportText];
        const index = pick % order.length;
        const failing = order[index] as string;
        const fs = createFailingFs({ failWriteOn: failing });

        const result = writeOutputSet(paths, exhumation, { force: false, outDir: OUT_DIR }, fs);

        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(result.path).toBe(failing);
        expect(result.reason).toContain(failing);
        expect(result.reason).toContain(CAUSE);
        expect(fs.writes).toEqual(order.slice(0, index));
      }),
      { numRuns: 100 },
    );
  });

  it('reports a failed mkdir as ok:false naming the directory and writes nothing', () => {
    fc.assert(
      fc.property(arbExhumationStub, (exhumation) => {
        const paths = computeOutputPaths('/in/client.dbf', OUT_DIR);
        const fs = createFailingFs({ failMkdir: true });

        const result = writeOutputSet(paths, exhumation, { force: false, outDir: OUT_DIR }, fs);

        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(result.path).toBe(OUT_DIR);
        expect(result.reason).toContain(OUT_DIR);
        expect(fs.writes).toEqual([]);
      }),
      { numRuns: 20 },
    );
  });
});
