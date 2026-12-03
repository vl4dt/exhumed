import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FsAccess } from '../src/fs-access.js';

vi.mock('@exhumed/core', async (importOriginal) => {
  const original = await importOriginal<typeof import('@exhumed/core')>();
  return {
    ...original,
    exhumeDbf: vi.fn(original.exhumeDbf),
    exhumeAccess: vi.fn(original.exhumeAccess),
    classifyInput: vi.fn(original.classifyInput),
  };
});

vi.mock('../src/dispatch.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/dispatch.js')>();
  return { ...original, dispatchExhumation: vi.fn(original.dispatchExhumation) };
});

const { exhumeDbf, exhumeAccess, classifyInput } = await import('@exhumed/core');
const { dispatchExhumation } = await import('../src/dispatch.js');
const { run } = await import('../src/cli.js');

interface Seams {
  fs: FsAccess;
  reads: string[];
  writes: string[];
  mkdirs: string[];
}

/** Recording FsAccess holding Access-named files; any read, write or mkdir is logged. */
function createRecordingFs(paths: readonly string[]): Seams {
  const reads: string[] = [];
  const writes: string[] = [];
  const mkdirs: string[] = [];
  const fs: FsAccess = {
    readFile(path) {
      reads.push(path);
      return paths.includes(path) ? new Uint8Array(4096) : { error: `not found: ${path}` };
    },
    readDir(path) {
      reads.push(path);
      return [];
    },
    exists: (path) => paths.includes(path),
    writeFile(path) {
      writes.push(path);
      return undefined;
    },
    mkdir(path) {
      mkdirs.push(path);
      return undefined;
    },
  };
  return { fs, reads, writes, mkdirs };
}

const USAGE_ERROR_EXIT = 64;

function expectShortCircuit(
  argv: string[],
  files: readonly string[] = ['/in/ledger.mdb', '/in/ledger.accdb'],
): void {
  const seams = createRecordingFs(files);
  let stdout = '';
  let stderr = '';
  const code = run(argv, {
    stdout: (t) => (stdout += t),
    stderr: (t) => (stderr += t),
    version: '0.0.0',
    fs: seams.fs,
  });

  expect(code).toBe(USAGE_ERROR_EXIT);
  expect(stdout).toBe('');
  expect(stderr).toContain('Expected:');
  expect(exhumeAccess).not.toHaveBeenCalled();
  expect(exhumeDbf).not.toHaveBeenCalled();
  expect(classifyInput).not.toHaveBeenCalled();
  expect(dispatchExhumation).not.toHaveBeenCalled();
  expect(seams.reads).toEqual([]);
  expect(seams.writes).toEqual([]);
  expect(seams.mkdirs).toEqual([]);
}

describe('usage errors on Access input short-circuit before any exhumation', () => {
  beforeEach(() => {
    vi.mocked(exhumeDbf).mockClear();
    vi.mocked(exhumeAccess).mockClear();
    vi.mocked(classifyInput).mockClear();
    vi.mocked(dispatchExhumation).mockClear();
  });

  it('unknown flag with an .mdb target', () => {
    expectShortCircuit(['/in/ledger.mdb', '--bogus']);
  });

  it('unknown flag with an .accdb target', () => {
    expectShortCircuit(['--bogus', '/in/ledger.accdb']);
  });

  it('--out-dir with no value after an .mdb target', () => {
    expectShortCircuit(['/in/ledger.mdb', '--out-dir']);
  });

  it('--out-dir with no value after an .accdb target', () => {
    expectShortCircuit(['/in/ledger.accdb', '--out-dir']);
  });

  it('extra positional alongside an .mdb target', () => {
    expectShortCircuit(['/in/ledger.mdb', '/in/other.mdb']);
  });

  it('an .mdb and an .accdb target given together', () => {
    expectShortCircuit(['/in/ledger.mdb', '/in/ledger.accdb']);
  });

  it('no arguments', () => {
    expectShortCircuit([]);
  });
});
