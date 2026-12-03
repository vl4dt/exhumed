import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import type { FsAccess, FsError } from '../src/fs-access.js';
import { formatUsageError } from '../src/messages.js';

interface Captured {
  code: number;
  stdout: string;
  stderr: string;
}

/** In-memory FsAccess: `files` maps path to bytes; the directory listing is derived from it. */
function createFs(files: Record<string, Uint8Array>): FsAccess {
  return {
    readFile: (path): Uint8Array | FsError => files[path] ?? { error: `not found: ${path}` },
    readDir: (): string[] => Object.keys(files).map((p) => p.slice(p.lastIndexOf('/') + 1)),
    exists: (path) => path in files,
    writeFile: () => undefined,
    mkdir: () => undefined,
  };
}

function runCaptured(argv: string[], files: Record<string, Uint8Array> = {}): Captured {
  let stdout = '';
  let stderr = '';
  const code = run(argv, {
    stdout: (t) => (stdout += t),
    stderr: (t) => (stderr += t),
    version: '0.0.0',
    fs: createFs(files),
  });
  return { code, stdout, stderr };
}

function expectFramed(result: Captured): void {
  expect(result.code).toBe(64);
  expect(result.stdout).toBe('');
  expect(result.stderr).toContain('Expected:');
  expect(result.stderr).toContain('Found:');
  expect(result.stderr).not.toContain('    at ');
  expect(result.stderr).not.toMatch(/[.!?]\s*[.!?]/u);
}

describe('formatUsageError terminal punctuation', () => {
  it('never produces doubled terminal punctuation, whatever the input ends with', () => {
    const arbText = fc.stringMatching(/^[A-Za-z0-9][A-Za-z0-9 ]{0,19}$/u);
    const arbEnding = fc.constantFrom('', '.', '..', '...', ' ', '. ', '?', '!', '.?');
    fc.assert(
      fc.property(arbText, arbEnding, arbText, arbEnding, (e, ee, f, fe) => {
        const message = formatUsageError(e + ee, f + fe);
        const [first] = message.split('\n');
        expect(first?.endsWith('.')).toBe(true);
        expect(first).not.toMatch(/[.!?]{2}/u);
        expect(first).not.toMatch(/\s[.!?]/u);
        expect(message.endsWith('\nRun with --help for usage.')).toBe(true);
      }),
      { numRuns: 100 },
    );
  });

  it('keeps a reason that already ends in a period to a single period', () => {
    expect(formatUsageError('one input file', 'none.')).toBe(
      'Usage error. Expected: one input file. Found: none.\nRun with --help for usage.',
    );
  });
});

describe('run() usage-error framing', () => {
  it('missing Target_File states expected and found', () => {
    const result = runCaptured(['/in/missing.dbf']);
    expectFramed(result);
    expect(result.stderr).toContain('/in/missing.dbf');
  });

  it('zero arguments states expected and found, with one period', () => {
    const result = runCaptured([]);
    expectFramed(result);
    expect(result.stderr).toContain('Found 0.');
    expect(result.stderr).not.toContain('Found 0..');
  });

  it('two positionals states expected and found, with one period', () => {
    const result = runCaptured(['a.dbf', 'b.dbf']);
    expectFramed(result);
    expect(result.stderr).toContain('Found 2.');
    expect(result.stderr).not.toContain('..');
  });

  it('pre-existing output without --force states expected and found, with one period', () => {
    const result = runCaptured(['/in/client.dbf'], {
      '/in/client.dbf': new Uint8Array(0),
      '/in/client.csv': new Uint8Array(0),
    });
    expectFramed(result);
    expect(result.stderr).toContain('/in/client.csv');
    expect(result.stderr).toContain('Use --force to replace it.');
    expect(result.stderr).not.toContain('..');
  });
});
