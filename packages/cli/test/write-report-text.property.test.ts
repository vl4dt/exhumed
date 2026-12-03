import * as fc from 'fast-check';
import { renderReportText } from '@exhumed/core';
import type { Exhumation } from '@exhumed/core';
import { describe, expect, it } from 'vitest';
import type { FsAccess } from '../src/fs-access.js';
import { computeOutputPaths } from '../src/outputs.js';
import { writeOutputSet } from '../src/write.js';
import { arbReport, arbDbfTable, arbSafeFileNameSegment } from './arbitraries.js';

/** In-memory FsAccess that records every written file's content by path. */
function createMemoryFs(): { fs: FsAccess; files: Map<string, Uint8Array | string> } {
  const files = new Map<string, Uint8Array | string>();
  const dirs = new Set<string>();
  const fs: FsAccess = {
    readFile: (path) => {
      const data = files.get(path);
      if (data === undefined) return { error: `not found: ${path}` };
      return typeof data === 'string' ? new TextEncoder().encode(data) : data;
    },
    readDir: () => [...files.keys()],
    exists: (path) => files.has(path) || dirs.has(path),
    writeFile: (path, data) => {
      files.set(path, data);
      return undefined;
    },
    mkdir: (path) => {
      dirs.add(path);
      return undefined;
    },
  };
  return { fs, files };
}

/** An Exhumation built from a generated Report, ok or failed, independent of real parsing. */
const arbExhumationWithReport: fc.Arbitrary<Exhumation> = fc
  .tuple(fc.boolean(), arbReport, arbDbfTable)
  .map(([ok, report, table]): Exhumation =>
    ok ? { ok: true, table, report } : { ok: false, table: null, report },
  );

function textOf(content: Uint8Array | string | undefined): string | undefined {
  if (content === undefined) return undefined;
  return typeof content === 'string' ? content : new TextDecoder().decode(content);
}

describe('writeOutputSet report text', () => {
  // Feature: cli, Property 5: The report text file is `renderReportText`'s output, unmodified
  // **Validates: Requirements 2.6**
  it('writes exactly renderReportText(report) to the report text path', () => {
    fc.assert(
      fc.property(
        arbExhumationWithReport,
        arbSafeFileNameSegment,
        fc.option(fc.constant('/out/dir'), { nil: undefined }),
        (exhumation, { fileName }, outDir) => {
          const { fs, files } = createMemoryFs();
          const paths = computeOutputPaths(`/in/${fileName}`, outDir);
          const outcome = writeOutputSet(paths, exhumation, { force: false, outDir }, fs);
          expect(outcome.ok).toBe(true);
          expect(textOf(files.get(paths.reportText))).toBe(renderReportText(exhumation.report));
        },
      ),
    );
  });
});
