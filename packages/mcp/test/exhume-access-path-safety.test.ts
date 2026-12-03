import fc from 'fast-check';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { notFoundError, outsideRootError, unreadableError } from '../src/errors.js';
import { handleExhumeAccess } from '../src/tools/exhume-access.js';
import { createFakeDeps } from './fake-deps.js';

// Validates: Requirements 6.1
// Path-safety check of exhume_access: the same refusals as exhume_dbf, and
// Core's exhumeAccess is never reached when the path is refused.

const core = vi.hoisted(() => ({ calls: [] as unknown[][] }));

vi.mock('@exhumed/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@exhumed/core')>();
  return {
    ...actual,
    exhumeAccess: (
      ...args: Parameters<typeof actual.exhumeAccess>
    ): ReturnType<typeof actual.exhumeAccess> => {
      core.calls.push(args);
      return actual.exhumeAccess(...args);
    },
  };
});

const ROOT = '/root';
const MDB = `${ROOT}/t.mdb`;

/** Jet 4 signature: "Standard Jet DB" at offset 4, then zero padding. */
function accessSignatureBytes(): Uint8Array {
  const bytes = new Uint8Array(4096);
  bytes.set([0x00, 0x01, 0x00, 0x00], 0);
  bytes.set(new TextEncoder().encode('Standard Jet DB'), 4);
  return bytes;
}

const ACCESS = accessSignatureBytes();

beforeEach(() => {
  core.calls = [];
});

describe('exhume_access path safety', () => {
  it('refuses an absolute path outside the allowed root', async () => {
    const fake = createFakeDeps({ '/elsewhere/t.mdb': ACCESS }, { allowedRoot: ROOT });

    const result = await handleExhumeAccess(fake.deps, { path: '/elsewhere/t.mdb' });

    expect(result).toEqual(outsideRootError('/elsewhere/t.mdb'));
    expect(core.calls).toHaveLength(0);
    expect(fake.calls.readFile).toBe(0);
  });

  it('refuses a relative path that traverses above the root with ..', async () => {
    const fake = createFakeDeps({ '/t.mdb': ACCESS }, { allowedRoot: ROOT });

    const result = await handleExhumeAccess(fake.deps, { path: '../t.mdb' });

    expect(result).toEqual(outsideRootError('../t.mdb'));
    expect(core.calls).toHaveLength(0);
    expect(fake.calls.readFile).toBe(0);
  });

  it('refuses an absolute path inside the root that climbs out with ..', async () => {
    const supplied = `${ROOT}/../elsewhere/t.mdb`;
    const fake = createFakeDeps({ '/elsewhere/t.mdb': ACCESS }, { allowedRoot: ROOT });

    const result = await handleExhumeAccess(fake.deps, { path: supplied });

    expect(result).toEqual(outsideRootError(supplied));
    expect(core.calls).toHaveLength(0);
    expect(fake.calls.readFile).toBe(0);
  });

  it('refuses a symlink inside the root whose target is outside the root', async () => {
    const link = `${ROOT}/link.mdb`;
    const fake = createFakeDeps(
      { '/elsewhere/secret.mdb': ACCESS },
      { allowedRoot: ROOT, symlinks: { [link]: '/elsewhere/secret.mdb' } },
    );

    const result = await handleExhumeAccess(fake.deps, { path: link });

    expect(result).toEqual(outsideRootError(link));
    expect(core.calls).toHaveLength(0);
    expect(fake.calls.readFile).toBe(0);
  });

  it('refuses a path through a symlinked directory that points outside the root', async () => {
    const supplied = `${ROOT}/escape/secret.mdb`;
    const fake = createFakeDeps(
      { '/elsewhere/secret.mdb': ACCESS },
      { allowedRoot: ROOT, symlinks: { [`${ROOT}/escape`]: '/elsewhere' } },
    );

    const result = await handleExhumeAccess(fake.deps, { path: supplied });

    expect(result).toEqual(outsideRootError(supplied));
    expect(core.calls).toHaveLength(0);
    expect(fake.calls.readFile).toBe(0);
  });

  it('refuses a path that does not exist', async () => {
    const fake = createFakeDeps({}, { allowedRoot: ROOT });

    const result = await handleExhumeAccess(fake.deps, { path: MDB });

    expect(result).toEqual(notFoundError(MDB));
    expect(core.calls).toHaveLength(0);
    expect(fake.calls.readFile).toBe(0);
  });

  it('refuses a dangling symlink inside the root as not found', async () => {
    const link = `${ROOT}/dangling.mdb`;
    const fake = createFakeDeps(
      {},
      { allowedRoot: ROOT, symlinks: { [link]: `${ROOT}/nowhere.mdb` } },
    );

    const result = await handleExhumeAccess(fake.deps, { path: link });

    expect(result).toEqual(notFoundError(link));
    expect(core.calls).toHaveLength(0);
    expect(fake.calls.readFile).toBe(0);
  });

  it('refuses a directory supplied instead of a file as unreadable', async () => {
    const dir = `${ROOT}/folder.mdb`;
    const fake = createFakeDeps({}, { allowedRoot: ROOT, directories: [dir] });

    const result = await handleExhumeAccess(fake.deps, { path: dir });

    expect(result).toEqual(unreadableError(dir));
    expect(core.calls).toHaveLength(0);
  });

  it('refuses a file that exists but cannot be read as unreadable', async () => {
    const fake = createFakeDeps(
      { [MDB]: ACCESS },
      { allowedRoot: ROOT, failRead: (path) => path === MDB },
    );

    const result = await handleExhumeAccess(fake.deps, { path: MDB });

    expect(result).toEqual(unreadableError(MDB));
    expect(core.calls).toHaveLength(0);
  });

  it('reaches Core for an Access file inside the root', async () => {
    const fake = createFakeDeps({ [MDB]: ACCESS }, { allowedRoot: ROOT });

    await handleExhumeAccess(fake.deps, { path: MDB });

    expect(fake.calls.readFile).toBe(1);
    expect(core.calls.length).toBeLessThanOrEqual(1);
  });
});

describe('exhume_access path safety (property)', () => {
  const arbSegment = fc.stringMatching(/^[a-z0-9]{1,8}$/);
  const arbOutside = fc.oneof(
    arbSegment.map((s) => `/elsewhere/${s}.mdb`),
    arbSegment.map((s) => `../${s}.mdb`),
    fc.tuple(arbSegment, arbSegment).map(([a, b]) => `${ROOT}/${a}/../../${b}.mdb`),
  );

  it('refuses any path outside the root without reading or calling Core', async () => {
    await fc.assert(
      fc.asyncProperty(arbOutside, async (supplied) => {
        core.calls = [];
        const fake = createFakeDeps({}, { allowedRoot: ROOT });

        const result = await handleExhumeAccess(fake.deps, { path: supplied });

        expect(result.isError).toBe(true);
        expect(result).toEqual(outsideRootError(supplied));
        expect(core.calls).toHaveLength(0);
        expect(fake.calls.readFile).toBe(0);
        expect(fake.calls.writeFile).toBe(0);
      }),
    );
  });
});
