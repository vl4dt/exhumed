import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { notAnAccessFileError } from '../src/errors.js';
import { handleExhumeAccess } from '../src/tools/exhume-access.js';
import { createFakeDeps } from './fake-deps.js';

// Requirements 6.1: a file that classifies as DBF is rejected with notAnAccessFile.
// Classification is by content, not extension. Core is never asked to parse it,
// and nothing is written.

const core = vi.hoisted(() => ({ access: 0, dbf: 0 }));

vi.mock('@exhumed/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@exhumed/core')>();
  return {
    ...actual,
    exhumeAccess: (
      ...args: Parameters<typeof actual.exhumeAccess>
    ): ReturnType<typeof actual.exhumeAccess> => {
      core.access++;
      return actual.exhumeAccess(...args);
    },
    exhumeDbf: (
      ...args: Parameters<typeof actual.exhumeDbf>
    ): ReturnType<typeof actual.exhumeDbf> => {
      core.dbf++;
      return actual.exhumeDbf(...args);
    },
  };
});

const ROOT = '/root';

function sample(relative: string): Uint8Array {
  const url = new URL(`../../../samples/${relative}`, import.meta.url);
  return new Uint8Array(readFileSync(fileURLToPath(url)));
}

/** Smallest buffer the classifier accepts as Access: engine name at 0x04. */
function accessSignature(name: string): Uint8Array {
  const bytes = new Uint8Array(0x100);
  for (let i = 0; i < name.length; i++) bytes[4 + i] = name.charCodeAt(i);
  return bytes;
}

function pseudoRandomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  let state = 0x2f6e2b1;
  for (let i = 0; i < length; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    bytes[i] = state >>> 24;
  }
  return bytes;
}

beforeEach(() => {
  core.access = 0;
  core.dbf = 0;
});

describe('exhume_access notAnAccessFile rejection', () => {
  const cases: ReadonlyArray<readonly [string, string, () => Uint8Array]> = [
    ['a real .dbf sample', `${ROOT}/SAMPLE.DBF`, () => sample('dbf/standalone/SAMPLE.DBF')],
    ['a dBase file named .mdb', `${ROOT}/renamed.mdb`, () => sample('dbf/standalone/SAMPLE.DBF')],
    ['an empty file', `${ROOT}/empty.mdb`, () => new Uint8Array(0)],
    [
      'a file shorter than the Access header field',
      `${ROOT}/short.accdb`,
      () => new Uint8Array(10),
    ],
    ['random non-Access bytes', `${ROOT}/random.accdb`, () => pseudoRandomBytes(4096)],
  ];

  for (const [label, path, bytes] of cases) {
    it(`rejects ${label}, with no parse call and no write`, async () => {
      const fake = createFakeDeps({ [path]: bytes() }, { allowedRoot: ROOT });

      const result = await handleExhumeAccess(fake.deps, { path });

      expect(result).toStrictEqual(notAnAccessFileError(path));
      expect(result.isError).toBe(true);
      expect(core.access).toBe(0);
      expect(core.dbf).toBe(0);
      expect(fake.writes).toHaveLength(0);
      expect(fake.calls.writeFile).toBe(0);
    });
  }

  it('rejects with outputDir supplied, without writing', async () => {
    const path = `${ROOT}/SAMPLE.DBF`;
    const fake = createFakeDeps(
      { [path]: sample('dbf/standalone/SAMPLE.DBF') },
      { allowedRoot: ROOT, directories: [`${ROOT}/out`] },
    );

    const result = await handleExhumeAccess(fake.deps, { path, outputDir: `${ROOT}/out` });

    expect(result).toStrictEqual(notAnAccessFileError(path));
    expect(core.access).toBe(0);
    expect(core.dbf).toBe(0);
    expect(fake.writes).toHaveLength(0);
  });

  it('does not mutate the input file bytes', async () => {
    const path = `${ROOT}/SAMPLE.DBF`;
    const original = sample('dbf/standalone/SAMPLE.DBF');
    const fake = createFakeDeps({ [path]: original.slice() }, { allowedRoot: ROOT });

    await handleExhumeAccess(fake.deps, { path });

    expect(fake.files.get(path)).toStrictEqual(original);
  });

  it.each(['Standard Jet DB', 'Standard ACE DB'])(
    'positive control: bytes with the "%s" signature do not produce notAnAccessFile',
    async (engine) => {
      const path = `${ROOT}/real.mdb`;
      const fake = createFakeDeps({ [path]: accessSignature(engine) }, { allowedRoot: ROOT });

      const result = await handleExhumeAccess(fake.deps, { path });

      expect(result).not.toStrictEqual(notAnAccessFileError(path));
      expect(core.access).toBe(1);
      expect(core.dbf).toBe(0);
    },
  );
});
