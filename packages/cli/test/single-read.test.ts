import { readFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import type { FsAccess } from '../src/fs-access.js';

// Memo lookup behaviour (matching rules, notes, errors) is covered by the existing
// locate-sidecar, locate-failures, locate.property, locate-bytes.property and
// cli-access tests. This file only counts file-system calls and compares outputs.

function sample(relative: string): Uint8Array {
  return new Uint8Array(
    readFileSync(fileURLToPath(new URL(`../../../samples/${relative}`, import.meta.url))),
  );
}

type Files = Map<string, Uint8Array | string>;

function createMemoryFs(initial: Record<string, Uint8Array>): { fs: FsAccess; files: Files } {
  const files: Files = new Map(Object.entries(initial));
  const fs: FsAccess = {
    readFile(path) {
      const data = files.get(path);
      if (data === undefined) return { error: `not found: ${path}` };
      return typeof data === 'string' ? new TextEncoder().encode(data) : data;
    },
    readDir(path) {
      return [...files.keys()].filter((p) => dirname(p) === path).map((p) => basename(p));
    },
    exists: (path) => files.has(path),
    writeFile(path, data) {
      files.set(path, data);
      return undefined;
    },
    mkdir: () => undefined,
  };
  return { fs, files };
}

interface Counts {
  readFiles: string[];
  readDirs: string[];
}

function counting(inner: FsAccess): { fs: FsAccess; counts: Counts } {
  const counts: Counts = { readFiles: [], readDirs: [] };
  const fs: FsAccess = {
    ...inner,
    readFile(path) {
      counts.readFiles.push(path);
      return inner.readFile(path);
    },
    readDir(path) {
      counts.readDirs.push(path);
      return inner.readDir(path);
    },
  };
  return { fs, counts };
}

interface Observed {
  code: number;
  stdout: string[];
  stderr: string[];
  files: [string, string][];
}

function toHex(data: Uint8Array | string): string {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function execute(
  initial: Record<string, Uint8Array>,
  target: string,
  wrap: boolean,
): { observed: Observed; counts: Counts } {
  const memory = createMemoryFs(initial);
  const counted = counting(memory.fs);
  const stdout: string[] = [];
  const stderr: string[] = [];
  const code = run([target], {
    stdout: (t) => stdout.push(t),
    stderr: (t) => stderr.push(t),
    fs: wrap ? counted.fs : memory.fs,
  });
  const files = [...memory.files.entries()]
    .map(([path, data]): [string, string] => [path, toHex(data)])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return { observed: { code, stdout, stderr, files }, counts: counted.counts };
}

function expectSameAsUnwrapped(initial: Record<string, Uint8Array>, target: string): Counts {
  const wrapped = execute(initial, target, true);
  const plain = execute(initial, target, false);
  expect(wrapped.observed.code).toBe(plain.observed.code);
  expect(wrapped.observed.stdout).toEqual(plain.observed.stdout);
  expect(wrapped.observed.stderr).toEqual(plain.observed.stderr);
  expect(wrapped.observed.files).toEqual(plain.observed.files);
  return wrapped.counts;
}

describe('single read of the target', () => {
  it('reads a DBF target once when a memo sidecar is present (3.1, 3.4, 3.6)', () => {
    const initial = {
      '/in/PEOPLE.DBF': sample('dbf/codebase/PEOPLE.DBF'),
      '/in/PEOPLE.FPT': sample('dbf/codebase/PEOPLE.FPT'),
    };
    const counts = expectSameAsUnwrapped(initial, '/in/PEOPLE.DBF');
    expect(counts.readFiles.filter((p) => p === '/in/PEOPLE.DBF')).toHaveLength(1);
    expect(counts.readFiles).toContain('/in/PEOPLE.FPT');
  });

  it('reads a DBF target once when no memo sidecar exists (3.1, 3.4, 3.6)', () => {
    const initial = { '/in/SAMPLE.DBF': sample('dbf/standalone/SAMPLE.DBF') };
    const counts = expectSameAsUnwrapped(initial, '/in/SAMPLE.DBF');
    expect(counts.readFiles.filter((p) => p === '/in/SAMPLE.DBF')).toHaveLength(1);
  });

  it('reads an Access target once, with no readDir and no sidecar read (3.2, 3.3, 3.6)', () => {
    const initial = { '/in/db.accdb': sample('access/jackcess/testV2007.accdb') };
    const counts = expectSameAsUnwrapped(initial, '/in/db.accdb');
    expect(counts.readFiles).toEqual(['/in/db.accdb']);
    expect(counts.readDirs).toEqual([]);
  });
});
