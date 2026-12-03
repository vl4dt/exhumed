import { basename, dirname } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FsAccess } from '../src/fs-access.js';

vi.mock('@exhumed/core', async (importOriginal) => {
  const original = await importOriginal<typeof import('@exhumed/core')>();
  return { ...original, exhumeDbf: vi.fn(original.exhumeDbf) };
});

const { exhumeDbf } = await import('@exhumed/core');
const { run } = await import('../src/cli.js');

/** In-memory FsAccess. Local to this file so parallel test files cannot collide on it. */
function createMemoryFs(initial: Record<string, Uint8Array>): FsAccess {
  const files = new Map<string, Uint8Array | string>(Object.entries(initial));
  return {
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
}

/** One field NAME C(5), one record "ALICE", EOF marker. */
function minimalDbf(): Uint8Array {
  const headerLength = 32 + 32 + 1;
  const recordLength = 1 + 5;
  const bytes = new Uint8Array(headerLength + recordLength + 1);
  const view = new DataView(bytes.buffer);
  bytes[0] = 0x03;
  bytes[1] = 24;
  bytes[2] = 1;
  bytes[3] = 1;
  view.setUint32(4, 1, true);
  view.setUint16(8, headerLength, true);
  view.setUint16(10, recordLength, true);
  bytes[29] = 0x01;
  bytes.set(new TextEncoder().encode('NAME'), 32);
  bytes[32 + 11] = 0x43; // 'C'
  bytes[32 + 16] = 5;
  bytes[64] = 0x0d;
  bytes[headerLength] = 0x20;
  bytes.set(new TextEncoder().encode('ALICE'), headerLength + 1);
  bytes[headerLength + recordLength] = 0x1a;
  return bytes;
}

describe('run calls exhumeDbf exactly once', () => {
  beforeEach(() => {
    vi.mocked(exhumeDbf).mockClear();
  });

  it('passes dbfBytes alone when no memo sidecar exists', () => {
    const dbf = minimalDbf();
    const fs = createMemoryFs({ '/in/people.dbf': dbf });

    const code = run(['/in/people.dbf'], { stdout: () => undefined, stderr: () => undefined, fs });

    expect(code).toBeTypeOf('number');
    expect(exhumeDbf).toHaveBeenCalledTimes(1);
    const args = vi.mocked(exhumeDbf).mock.calls[0];
    expect(args).toHaveLength(1);
    expect(args?.[0]).toEqual(dbf);
  });

  it('passes dbfBytes and memoBytes when a memo sidecar exists', () => {
    const dbf = minimalDbf();
    const memo = new Uint8Array(512);
    const fs = createMemoryFs({ '/in/people.dbf': dbf, '/in/people.dbt': memo });

    run(['/in/people.dbf'], { stdout: () => undefined, stderr: () => undefined, fs });

    expect(exhumeDbf).toHaveBeenCalledTimes(1);
    const args = vi.mocked(exhumeDbf).mock.calls[0];
    expect(args?.[0]).toEqual(dbf);
    expect(args?.[1]).toEqual(memo);
  });
});
