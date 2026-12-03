import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCliArgs } from '../src/args.js';
import { USAGE_TEXT } from '../src/messages.js';

const OTHER_ARGS: readonly (readonly string[])[] = [
  [],
  ['client.dbf'],
  ['a.dbf', 'b.dbf'],
  ['--force'],
  ['--out-dir', 'somewhere'],
  ['client.dbf', '--force', '--out-dir', 'somewhere'],
];

describe('parseCliArgs: --help', () => {
  // Validates: Requirements 6.2
  it('returns help mode when given alone', () => {
    const result = parseCliArgs(['--help']);
    expect(result).toEqual({
      ok: true,
      mode: 'help',
      options: { outDir: undefined, force: false, help: true, version: false },
    });
  });

  // Validates: Requirements 6.2
  it.each(OTHER_ARGS)('returns help mode with other arguments %j (before and after)', (...rest) => {
    for (const argv of [
      ['--help', ...rest],
      [...rest, '--help'],
    ]) {
      const result = parseCliArgs(argv);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect('mode' in result && result.mode).toBe('help');
        expect(result.options.help).toBe(true);
      }
    }
  });
});

describe('parseCliArgs: --version', () => {
  // Validates: Requirements 6.3
  it('returns version mode when given alone', () => {
    const result = parseCliArgs(['--version']);
    expect(result).toEqual({
      ok: true,
      mode: 'version',
      options: { outDir: undefined, force: false, help: false, version: true },
    });
  });

  // Validates: Requirements 6.3
  it.each(OTHER_ARGS)(
    'returns version mode with other arguments %j (before and after)',
    (...rest) => {
      for (const argv of [
        ['--version', ...rest],
        [...rest, '--version'],
      ]) {
        const result = parseCliArgs(argv);
        expect(result.ok).toBe(true);
        if (result.ok) {
          expect('mode' in result && result.mode).toBe('version');
          expect(result.options.version).toBe(true);
        }
      }
    },
  );

  // Validates: Requirements 6.2, 6.3
  it('returns help mode when both --help and --version are given', () => {
    const result = parseCliArgs(['--version', '--help']);
    expect(result.ok && 'mode' in result && result.mode).toBe('help');
  });
});

/**
 * run()-level assertions. `run` is implemented by task 22.1 in src/cli.ts.
 * Until then the dynamic import fails and these tests are expected to fail.
 */
type RunFn = (
  argv: readonly string[],
  io: { stdout: (text: string) => void; stderr: (text: string) => void },
) => Promise<number> | number;

async function loadRun(): Promise<RunFn> {
  const specifier = new URL('../src/cli.ts', import.meta.url).href;
  const mod: unknown = await import(/* @vite-ignore */ specifier);
  const candidate =
    typeof mod === 'object' && mod !== null ? (mod as Record<string, unknown>)['run'] : undefined;
  if (typeof candidate !== 'function') {
    throw new Error('src/cli.ts does not export run (task 22.1 not implemented).');
  }
  return candidate as RunFn;
}

describe('run: --help and --version', () => {
  async function invoke(argv: readonly string[]) {
    const run = await loadRun();
    const dir = await mkdtemp(join(tmpdir(), 'exhumed-help-'));
    try {
      let stdout = '';
      let stderr = '';
      const code = await run([...argv, '--out-dir', dir], {
        stdout: (t) => {
          stdout += t;
        },
        stderr: (t) => {
          stderr += t;
        },
      });
      const written = await readdir(dir);
      return { code, stdout, stderr, written };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  // Validates: Requirements 6.2
  it('prints usage text to stdout, exits 0, and writes no files', async () => {
    const r = await invoke(['--help', 'does-not-exist.dbf']);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain(USAGE_TEXT.trimEnd());
    expect(r.stderr).toBe('');
    expect(r.written).toEqual([]);
  });

  // Validates: Requirements 6.3
  it('prints the package version to stdout, exits 0, and writes no files', async () => {
    const pkg: unknown = JSON.parse(
      await readFile(new URL('../package.json', import.meta.url), 'utf8'),
    );
    const version =
      typeof pkg === 'object' && pkg !== null
        ? (pkg as Record<string, unknown>)['version']
        : undefined;
    const r = await invoke(['--version', 'does-not-exist.dbf']);
    expect(r.code).toBe(0);
    expect(r.stdout.trim()).toBe(version);
    expect(r.stderr).toBe('');
    expect(r.written).toEqual([]);
  });
});
