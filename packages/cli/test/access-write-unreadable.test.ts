import { exhumeAccess } from '@exhumed/core';
import { describe, expect, it } from 'vitest';
import { computeAccessOutputPaths } from '../src/access-outputs.js';
import { writeAccessOutputSet } from '../src/access-write.js';
import type { FsAccess, FsError } from '../src/fs-access.js';

const OUT_DIR = '/out';

/** In-memory FsAccess fake: records every file written; only the output directory exists. */
function createMemoryFs(): FsAccess & { files: Map<string, string> } {
  const files = new Map<string, string>();
  return {
    files,
    readFile: (path): FsError => ({ error: `not found: ${path}` }),
    readDir: (path): FsError => ({ error: `not a directory: ${path}` }),
    exists: (path) => path === OUT_DIR || files.has(path),
    writeFile(path, text) {
      files.set(path, typeof text === 'string' ? text : new TextDecoder().decode(text));
      return undefined;
    },
    mkdir: () => undefined,
  };
}

/** A "Standard Jet DB" signature at offset 4, cut off before any page data. */
function truncatedJetHeader(): Uint8Array {
  const bytes = new Uint8Array(64);
  bytes.set([0x00, 0x01, 0x00, 0x00], 0);
  bytes.set(new TextEncoder().encode('Standard Jet DB'), 4);
  return bytes;
}

describe('writeAccessOutputSet UNREADABLE Access file', () => {
  it('writes only the file-level report pair and no table file', () => {
    const exhumation = exhumeAccess(truncatedJetHeader());
    expect(exhumation.fileReport.outcome).toBe('UNREADABLE');
    expect(exhumation.tableReports).toEqual([]);

    const paths = computeAccessOutputPaths('/in/client.mdb', OUT_DIR, []);
    expect(paths.tables).toEqual([]);
    const fs = createMemoryFs();

    const result = writeAccessOutputSet(paths, exhumation, { force: false, outDir: OUT_DIR }, fs);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.fileLevel).toEqual(['reportJson', 'reportText']);
    expect(result.value.tables).toEqual([]);
    expect([...fs.files.keys()].sort()).toEqual(
      [paths.fileReportJson, paths.fileReportText].sort(),
    );
    expect([...fs.files.keys()].some((path) => path.endsWith('.csv'))).toBe(false);
  });
});
