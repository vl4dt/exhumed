import { readFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import type { FsAccess } from '../src/fs-access.js';

const samplePath = fileURLToPath(
  new URL('../../../samples/access/jackcess/testV2007.accdb', import.meta.url),
);
const TABLE_COUNT = 4;

function createMemoryFs(initial: Record<string, Uint8Array>): {
  fs: FsAccess;
  files: Map<string, Uint8Array | string>;
  readDirs: string[];
} {
  const files = new Map<string, Uint8Array | string>(Object.entries(initial));
  const readDirs: string[] = [];
  const fs: FsAccess = {
    readFile(path) {
      const data = files.get(path);
      if (data === undefined) return { error: `not found: ${path}` };
      return typeof data === 'string' ? new TextEncoder().encode(data) : data;
    },
    readDir(path) {
      readDirs.push(path);
      return [...files.keys()].filter((p) => dirname(p) === path).map((p) => basename(p));
    },
    exists: (path) => files.has(path),
    writeFile(path, data) {
      files.set(path, data);
      return undefined;
    },
    mkdir: () => undefined,
  };
  return { fs, files, readDirs };
}

function capture(): {
  out: string[];
  err: string[];
  io: { stdout: (t: string) => void; stderr: (t: string) => void };
} {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, io: { stdout: (t) => out.push(t), stderr: (t) => err.push(t) } };
}

describe('run on Access input', () => {
  const accessBytes = new Uint8Array(readFileSync(samplePath));

  it('writes 2 + 3N files, prints one summary line, and never lists the directory', () => {
    const { fs, files, readDirs } = createMemoryFs({ '/in/db.accdb': accessBytes });
    const { out, err, io } = capture();

    const code = run(['/in/db.accdb'], { ...io, fs });

    expect([0, 1]).toContain(code);
    expect(files.size - 1).toBe(2 + 3 * TABLE_COUNT);
    expect(out).toHaveLength(1);
    expect(out[0]?.endsWith('\n')).toBe(true);
    expect(out[0]?.trimEnd()).not.toMatch(/\n/u);
    expect(err).toEqual([]);
    expect(readDirs).toEqual([]);
  });

  it('writes only the file-level pair and exits 2 for an unreadable Access buffer', () => {
    const bytes = new Uint8Array(64);
    bytes.set(new TextEncoder().encode('Standard Jet DB'), 4);
    const { fs, files } = createMemoryFs({ '/in/bad.mdb': bytes });
    const { out, io } = capture();

    const code = run(['/in/bad.mdb'], { ...io, fs });

    expect(code).toBe(2);
    expect([...files.keys()].sort()).toEqual([
      '/in/bad.mdb',
      '/in/bad.report.json',
      '/in/bad.report.txt',
    ]);
    expect(out).toHaveLength(1);
  });

  it('refuses and writes nothing when an output exists without --force', () => {
    const { fs, files } = createMemoryFs({
      '/in/db.accdb': accessBytes,
      '/in/db.report.json': new Uint8Array([1]),
    });
    const { out, err, io } = capture();

    const code = run(['/in/db.accdb'], { ...io, fs });

    expect(code).toBe(64);
    expect(files.size).toBe(2);
    expect(out).toEqual([]);
    expect(err.length).toBeGreaterThan(0);
  });
});
