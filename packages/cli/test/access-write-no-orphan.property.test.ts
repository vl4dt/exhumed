import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { computeAccessOutputPaths } from '../src/access-outputs.js';
import { writeAccessOutputSet } from '../src/access-write.js';
import type { FsAccess, FsError } from '../src/fs-access.js';
import { arbAccessExhumation } from './arbitraries.js';

const OUT_DIR = '/out';
const CAUSE = 'disk full';

interface RecordingFs extends FsAccess {
  /** Every writeFile call in order, including the one that failed. */
  attempts: string[];
  /** Paths whose write succeeded. */
  written: Set<string>;
}

/** In-memory FsAccess whose write number `failAt` (0-based) fails. Local to this file. */
function createFailingFs(failAt: number): RecordingFs {
  const attempts: string[] = [];
  const written = new Set<string>();
  return {
    attempts,
    written,
    readFile: (path): FsError => ({ error: `not found: ${path}` }),
    readDir: (path): FsError => ({ error: `not a directory: ${path}` }),
    exists: (path) => path === OUT_DIR || written.has(path),
    writeFile(path) {
      const n = attempts.length;
      attempts.push(path);
      if (n === failAt) return { error: CAUSE };
      written.add(path);
      return undefined;
    },
    mkdir: () => undefined,
  };
}

describe('writeAccessOutputSet no-orphan CSV', () => {
  // Feature: access-surfaces, Property 10: A table's CSV is never written without both of its reports
  // **Validates: Requirements 4.2**
  it('never leaves a CSV on disk without both of its reports after a write failure', () => {
    fc.assert(
      fc.property(arbAccessExhumation, fc.nat({ max: 1_000_000 }), (exhumation, pick) => {
        const names = exhumation.fileReport.tables.map((t) => t.name);
        const paths = computeAccessOutputPaths('/in/client.mdb', OUT_DIR, names);
        // The plan is the file-level pair plus three writes per recovered table.
        const total = 2 + 3 * exhumation.tableReports.length;
        const k = pick % total;
        const fs = createFailingFs(k);

        const result = writeAccessOutputSet(
          paths,
          exhumation,
          { force: false, outDir: OUT_DIR },
          fs,
        );

        // (a) The failure is reported with the path of the failing write.
        expect(result.ok).toBe(false);
        if (result.ok) return;
        const failing = fs.attempts[k];
        expect(failing).toBeDefined();
        expect(result.path).toBe(failing);
        expect(result.reason).toContain(CAUSE);

        // (b) No CSV without both of its table's reports.
        for (const table of paths.tables) {
          if (fs.written.has(table.csv)) {
            expect(fs.written.has(table.reportJson)).toBe(true);
            expect(fs.written.has(table.reportText)).toBe(true);
          }
        }

        // (c) Nothing is attempted after the failing write.
        expect(fs.attempts.length).toBe(k + 1);
        expect(fs.written.size).toBe(k);
      }),
      { numRuns: 200 },
    );
  });
});
