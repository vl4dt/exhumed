import { beforeEach, describe, expect, it, vi } from 'vitest';

import { handleExhume } from '../src/tools/exhume.js';
import { buildDbf, damage, SMALL_MEMO_SPEC, SMALL_SPEC } from './dbf-fixtures.js';
import { createFakeDeps } from './fake-deps.js';

// Requirements 2.4: Core's exhumeDbf is called exactly once per exhume call,
// and not at all when the call is refused before Core is reached.

const core = vi.hoisted(() => ({ calls: [] as unknown[][] }));

vi.mock('@exhumed/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@exhumed/core')>();
  return {
    ...actual,
    exhumeDbf: (
      ...args: Parameters<typeof actual.exhumeDbf>
    ): ReturnType<typeof actual.exhumeDbf> => {
      core.calls.push(args);
      return actual.exhumeDbf(...args);
    },
  };
});

const ROOT = '/root';
const DBF = `${ROOT}/t.dbf`;
const DBT = `${ROOT}/t.dbt`;
const OUT = `${ROOT}/out/table.csv`;

const small = buildDbf(SMALL_SPEC);
const withMemo = buildDbf(SMALL_MEMO_SPEC);

beforeEach(() => {
  core.calls = [];
});

describe('exhumeDbf call count', () => {
  it('is called once for a table without a memo, with no memo argument', async () => {
    const fake = createFakeDeps({ [DBF]: small.dbf }, { allowedRoot: ROOT });

    const result = await handleExhume(fake.deps, { dbfPath: DBF });

    expect(result.isError).not.toBe(true);
    expect(core.calls).toHaveLength(1);
    expect(core.calls[0]?.[0]).toStrictEqual(small.dbf);
    expect(core.calls[0]?.[1]).toBeUndefined();
  });

  it('is called once for a table with a memo sidecar, passing the sidecar bytes', async () => {
    const memo = withMemo.memo;
    if (memo === undefined) throw new Error('fixture has no memo');
    const fake = createFakeDeps({ [DBF]: withMemo.dbf, [DBT]: memo }, { allowedRoot: ROOT });

    const result = await handleExhume(fake.deps, { dbfPath: DBF });

    expect(result.isError).not.toBe(true);
    expect(core.calls).toHaveLength(1);
    expect(core.calls[0]?.[1]).toStrictEqual(memo);
  });

  it('is called once when outputPath is supplied and the file is written', async () => {
    const fake = createFakeDeps(
      { [DBF]: small.dbf },
      { allowedRoot: ROOT, directories: [`${ROOT}/out`] },
    );

    const result = await handleExhume(fake.deps, { dbfPath: DBF, outputPath: OUT });

    expect(result.isError).not.toBe(true);
    expect(core.calls).toHaveLength(1);
    expect(fake.writes).toHaveLength(1);
  });

  it('is called once for a truncated input', async () => {
    const cut = damage(small.dbf, small.dbf.length - 5);
    const fake = createFakeDeps({ [DBF]: cut }, { allowedRoot: ROOT });

    const result = await handleExhume(fake.deps, { dbfPath: DBF });

    expect(result.isError).not.toBe(true);
    expect(core.calls).toHaveLength(1);
  });

  it('is called once for an unreadable header', async () => {
    const fake = createFakeDeps(
      { [DBF]: damage(small.dbf, 4) },
      { allowedRoot: ROOT, directories: [`${ROOT}/out`] },
    );

    const result = await handleExhume(fake.deps, { dbfPath: DBF, outputPath: OUT });

    expect(core.calls).toHaveLength(1);
    expect(fake.writes).toHaveLength(0);
    expect(result.isError).not.toBe(true);
  });
});

describe('exhumeDbf is not called when the call is refused', () => {
  it('refuses a dbfPath outside the allowed root', async () => {
    const fake = createFakeDeps({ '/elsewhere/t.dbf': small.dbf }, { allowedRoot: ROOT });

    const result = await handleExhume(fake.deps, { dbfPath: '/elsewhere/t.dbf' });

    expect(result.isError).toBe(true);
    expect(core.calls).toHaveLength(0);
  });

  it('refuses a missing dbfPath', async () => {
    const fake = createFakeDeps({}, { allowedRoot: ROOT });

    const result = await handleExhume(fake.deps, { dbfPath: DBF });

    expect(result.isError).toBe(true);
    expect(core.calls).toHaveLength(0);
  });

  it('refuses an existing outputPath without overwrite', async () => {
    const fake = createFakeDeps(
      { [DBF]: small.dbf, [OUT]: new Uint8Array([1]) },
      { allowedRoot: ROOT },
    );

    const result = await handleExhume(fake.deps, { dbfPath: DBF, outputPath: OUT });

    expect(result.isError).toBe(true);
    expect(core.calls).toHaveLength(0);
  });

  it('refuses an outputPath whose directory is missing', async () => {
    const fake = createFakeDeps({ [DBF]: small.dbf }, { allowedRoot: ROOT });

    const result = await handleExhume(fake.deps, { dbfPath: DBF, outputPath: OUT });

    expect(result.isError).toBe(true);
    expect(core.calls).toHaveLength(0);
  });

  it('refuses an explicit memoPath outside the allowed root', async () => {
    const fake = createFakeDeps(
      { [DBF]: withMemo.dbf, '/elsewhere/t.dbt': new Uint8Array(512) },
      { allowedRoot: ROOT },
    );

    const result = await handleExhume(fake.deps, { dbfPath: DBF, memoPath: '/elsewhere/t.dbt' });

    expect(result.isError).toBe(true);
    expect(core.calls).toHaveLength(0);
  });
});
