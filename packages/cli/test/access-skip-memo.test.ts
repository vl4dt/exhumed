import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FsAccess } from '../src/fs-access.js';

vi.mock('@exhumed/core', async (importOriginal) => {
  const original = await importOriginal<typeof import('@exhumed/core')>();
  return { ...original, exhumeAccess: vi.fn(original.exhumeAccess) };
});

const { exhumeAccess } = await import('@exhumed/core');
const { locateInputs } = await import('../src/locate.js');
const { dispatchExhumation } = await import('../src/dispatch.js');

const samplePath = fileURLToPath(
  new URL('../../../samples/access/jackcess/testV2007.accdb', import.meta.url),
);

/** Recording FsAccess. readDir throws, so any sidecar search fails the test. */
function createRecordingFs(files: Record<string, Uint8Array>): {
  fs: FsAccess;
  reads: string[];
  readDirs: string[];
} {
  const reads: string[] = [];
  const readDirs: string[] = [];
  const fs: FsAccess = {
    readFile(path) {
      reads.push(path);
      const data = files[path];
      return data === undefined ? { error: `not found: ${path}` } : data;
    },
    readDir(path) {
      readDirs.push(path);
      throw new Error(`readDir called for ${path}`);
    },
    exists: () => false,
    writeFile: () => undefined,
    mkdir: () => undefined,
  };
  return { fs, reads, readDirs };
}

describe('Access inputs skip memo sidecar lookup', () => {
  const accessBytes = new Uint8Array(readFileSync(samplePath));
  const memo = new Uint8Array(512).fill(7);

  beforeEach(() => {
    vi.mocked(exhumeAccess).mockClear();
  });

  it('locateInputs with skipMemo reads only the target and never lists the directory', () => {
    const { fs, reads, readDirs } = createRecordingFs({
      '/in/testV2007.accdb': accessBytes,
      '/in/testV2007.dbt': memo,
      '/in/testV2007.fpt': memo,
    });

    const outcome = locateInputs('/in/testV2007.accdb', fs, true);

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value.memoBytes).toBeUndefined();
    expect(outcome.value.notes).toEqual([]);
    expect(reads).toEqual(['/in/testV2007.accdb']);
    expect(readDirs).toEqual([]);
  });

  it('dispatchExhumation calls exhumeAccess with the bytes alone, ignoring memo bytes', () => {
    const result = dispatchExhumation(accessBytes, memo);

    expect(result.format).toBe('ACCESS');
    expect(exhumeAccess).toHaveBeenCalledTimes(1);
    const args = vi.mocked(exhumeAccess).mock.calls[0];
    expect(args).toHaveLength(1);
    expect(args?.[0]).toEqual(accessBytes);
  });
});
