import { describe, expect, it } from 'vitest';

import { ERROR_SUMMARIES } from '../src/errors.js';
import { handleExhume } from '../src/tools/exhume.js';
import { buildDbf, SMALL_SPEC } from './dbf-fixtures.js';
import { createFakeDeps } from './fake-deps.js';

// Unit tests for output-path rejection before any write.
// **Validates: Requirements 4.4**

const ROOT = '/root';
const DBF = `${ROOT}/t.dbf`;

function setup(options: Parameters<typeof createFakeDeps>[1] = {}) {
  return createFakeDeps({ [DBF]: buildDbf(SMALL_SPEC).dbf }, { allowedRoot: ROOT, ...options });
}

function textOf(result: Awaited<ReturnType<typeof handleExhume>>): string {
  const first = result.content[0];
  return first !== undefined && first.type === 'text' ? first.text : '';
}

describe('missing output directory', () => {
  it('returns a Tool_Error and does not create the directory', async () => {
    const fake = setup();
    const before = new Set(fake.directories);
    const outputPath = `${ROOT}/missing/out.csv`;

    const result = await handleExhume(fake.deps, { dbfPath: DBF, outputPath });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain(ERROR_SUMMARIES.outputDirectoryMissing);
    expect(textOf(result)).toContain(`${ROOT}/missing`);
    expect(fake.directories.has(`${ROOT}/missing`)).toBe(false);
    expect(fake.directories).toStrictEqual(before);
    expect(fake.files.has(outputPath)).toBe(false);
    expect(fake.writes).toHaveLength(0);
    expect(fake.calls.writeFile).toBe(0);
  });

  it('refuses with overwrite true and with several missing levels', async () => {
    const fake = setup();
    const result = await handleExhume(fake.deps, {
      dbfPath: DBF,
      outputPath: `${ROOT}/a/b/c/out.csv`,
      overwrite: true,
    });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain(ERROR_SUMMARIES.outputDirectoryMissing);
    expect(fake.directories.has(`${ROOT}/a`)).toBe(false);
    expect(fake.calls.writeFile).toBe(0);
  });

  it('refuses when the parent is a file, not a directory', async () => {
    const fake = setup();
    const result = await handleExhume(fake.deps, {
      dbfPath: DBF,
      outputPath: `${DBF}/out.csv`,
    });

    expect(result.isError).toBe(true);
    expect(fake.calls.writeFile).toBe(0);
  });
});

describe('dangling symlink at the output path', () => {
  it.each([false, true])('is refused with overwrite %s and writes nothing', async (overwrite) => {
    const link = `${ROOT}/out.csv`;
    const target = `${ROOT}/not-yet.csv`;
    const fake = setup({ symlinks: { [link]: target } });

    const result = await handleExhume(fake.deps, { dbfPath: DBF, outputPath: link, overwrite });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain(ERROR_SUMMARIES.outputIsSymlink);
    expect(fake.calls.writeFile).toBe(0);
    expect(fake.files.has(target)).toBe(false);
    expect(fake.files.has(link)).toBe(false);
  });
});

describe('output path outside the allowed root', () => {
  it.each(['/elsewhere/out.csv', '../out.csv', `${ROOT}/../out.csv`])(
    'refuses %s',
    async (outputPath) => {
      const fake = setup({ directories: ['/elsewhere'] });

      const result = await handleExhume(fake.deps, { dbfPath: DBF, outputPath });

      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain(ERROR_SUMMARIES.outsideRoot);
      expect(fake.calls.writeFile).toBe(0);
      expect(fake.files.has('/elsewhere/out.csv')).toBe(false);
    },
  );

  it('refuses a parent directory that is a symlink to outside the root', async () => {
    const fake = setup({
      directories: ['/elsewhere'],
      symlinks: { [`${ROOT}/out`]: '/elsewhere' },
    });

    const result = await handleExhume(fake.deps, {
      dbfPath: DBF,
      outputPath: `${ROOT}/out/out.csv`,
    });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain(ERROR_SUMMARIES.outsideRoot);
    expect(fake.calls.writeFile).toBe(0);
    expect(fake.files.has('/elsewhere/out.csv')).toBe(false);
  });
});
