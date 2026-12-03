import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Exhumation } from '@exhumed/core';
import type { FsAccess } from '../src/fs-access.js';
import { computeOutputPaths } from '../src/outputs.js';
import { writeOutputSet } from '../src/write.js';
import { arbDbfTable, arbReport } from './arbitraries.js';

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

function readText(fs: ReturnType<typeof createMemoryFs>, path: string): string | undefined {
  const data = fs.files.get(path);
  if (data === undefined) {
    return undefined;
  }
  return typeof data === 'string' ? data : new TextDecoder().decode(data);
}

const arbExhumation: fc.Arbitrary<Exhumation> = fc
  .tuple(arbReport, arbDbfTable, fc.boolean())
  .map(([report, table, ok]): Exhumation =>
    ok ? { ok: true, table, report } : { ok: false, table: null, report },
  );

describe('writeOutputSet report JSON', () => {
  // Feature: cli, Property 4: The report JSON file is the Report, unmodified, round-tripped through JSON
  // **Validates: Requirements 2.5**
  it('writes exactly JSON.stringify(report), which parses back to the Report', () => {
    fc.assert(
      fc.property(arbExhumation, fc.boolean(), (exhumation, force) => {
        const fs = createMemoryFs();
        const paths = computeOutputPaths('/in/CLIENT.DBF', undefined);
        const outcome = writeOutputSet(paths, exhumation, { force, outDir: undefined }, fs);

        expect(outcome.ok).toBe(true);
        const written = readText(fs, paths.reportJson);
        expect(written).toBe(JSON.stringify(exhumation.report));
        expect(JSON.parse(written ?? '')).toEqual(JSON.parse(JSON.stringify(exhumation.report)));
      }),
    );
  });
});
