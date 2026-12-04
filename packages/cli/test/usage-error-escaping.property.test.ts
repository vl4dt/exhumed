import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { run } from '../src/cli.js';
import type { FsAccess, FsError } from '../src/fs-access.js';
import { formatUsageError } from '../src/messages.js';

const HELP_LINE = 'Run with --help for usage.';

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

function hasControlCharacter(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const unit = text.charCodeAt(i);
    if (unit <= 0x1f || (unit >= 0x7f && unit <= 0x9f)) return true;
  }
  return false;
}

/** The template as it stood before the change, for printable ASCII input. */
function previousTemplate(expected: string, found: string): string {
  const strip = (text: string): string => text.replace(/[\s.!?]+$/u, '');
  return `Usage error. Expected: ${strip(expected)}. Found: ${strip(found)}.\n${HELP_LINE}`;
}

// Fragments that must be escaped, mixed with binary units (which include lone surrogates).
const arbFragment = fc.oneof(
  fc.string({ unit: 'binary', maxLength: 12 }),
  fc.string({ unit: 'grapheme', maxLength: 12 }),
  fc.constantFrom(
    '\n',
    '\r',
    '\r\n',
    '\0',
    '\t',
    '\u001b',
    '\u007f',
    '\u0085',
    '\u009f',
    '\ud800',
    '\udfff',
  ),
);
const arbHostileText = fc.array(arbFragment, { maxLength: 6 }).map((parts) => parts.join(''));

const arbPrintableAscii = fc.string({
  unit: fc.integer({ min: 0x20, max: 0x7e }).map((code) => String.fromCharCode(code)),
  maxLength: 40,
});

// Feature: cli-fixes, Property 4: Usage error framing and escaping
// **Validates: Requirements 2.1, 2.3**
describe('formatUsageError escaping', () => {
  it('yields exactly two lines with no control character for arbitrary Unicode input', () => {
    fc.assert(
      fc.property(arbHostileText, arbHostileText, (expected, found) => {
        const lines = formatUsageError(expected, found).split('\n');
        expect(lines).toHaveLength(2);
        expect(lines[1]).toBe(HELP_LINE);
        expect(hasControlCharacter(lines[0] ?? '')).toBe(false);
        expect((lines[0] ?? '').startsWith('Usage error. Expected: ')).toBe(true);
      }),
      { numRuns: 200 },
    );
  });

  it('leaves no unpaired surrogate in the first line', () => {
    fc.assert(
      fc.property(arbHostileText, arbHostileText, (expected, found) => {
        const first = formatUsageError(expected, found).split('\n')[0] ?? '';
        expect(LONE_SURROGATE.test(first)).toBe(false);
      }),
      { numRuns: 200 },
    );
  });

  it('is unchanged for printable ASCII input', () => {
    fc.assert(
      fc.property(arbPrintableAscii, arbPrintableAscii, (expected, found) => {
        expect(formatUsageError(expected, found)).toBe(previousTemplate(expected, found));
      }),
      { numRuns: 200 },
    );
  });
});

interface Recorder {
  fs: FsAccess;
  reads: string[];
  writes: string[];
}

/** In-memory FsAccess. `unreadable` maps a path to the error its read returns. */
function createFs(
  files: Record<string, Uint8Array>,
  entries: string[],
  unreadable: Record<string, string> = {},
): Recorder {
  const reads: string[] = [];
  const writes: string[] = [];
  const fs: FsAccess = {
    readFile: (path): Uint8Array | FsError => {
      reads.push(path);
      const failure = unreadable[path];
      if (failure !== undefined) return { error: failure };
      return files[path] ?? { error: `not found: ${path}` };
    },
    readDir: (): string[] => entries,
    exists: (path) => path in files,
    writeFile: (path) => {
      writes.push(path);
      return undefined;
    },
    mkdir: () => undefined,
  };
  return { fs, reads, writes };
}

function runCaptured(
  argv: string[],
  fs: FsAccess,
): { code: number; stdout: string; stderr: string } {
  let stdout = '';
  let stderr = '';
  const code = run(argv, {
    stdout: (t) => (stdout += t),
    stderr: (t) => (stderr += t),
    version: '0.0.0',
    fs,
  });
  return { code, stdout, stderr };
}

const DBF_BYTES = new Uint8Array([1, 2, 3]);

describe('Memo_Note escaping', () => {
  it('writes a one-line note when a sidecar entry name contains a newline', () => {
    const target = '/data/a\nb.dbf';
    const sidecar = '/data/a\nb.dbt';
    const { fs } = createFs({ [target]: DBF_BYTES }, ['a\nb.dbt'], {
      [sidecar]: 'EACCES: permission denied',
    });

    const result = runCaptured([target], fs);

    expect(result.stderr.endsWith('\n')).toBe(true);
    const body = result.stderr.slice(0, -1);
    expect(body.split('\n')).toHaveLength(1);
    expect(hasControlCharacter(body)).toBe(false);
    expect(body).toContain('could not be read');
    expect(body).toContain('EACCES: permission denied');
  });

  it('writes a one-line note when an ambiguity note lists names with a newline', () => {
    const target = '/data/a\nb.dbf';
    const { fs } = createFs({ [target]: DBF_BYTES, '/data/a\nb.dbt': new Uint8Array(0) }, [
      'a\nb.dbt',
      'a\nb.fpt',
    ]);

    const result = runCaptured([target], fs);

    const body = result.stderr.slice(0, -1);
    expect(body.split('\n')).toHaveLength(1);
    expect(hasControlCharacter(body)).toBe(false);
    expect(body).toContain('Several memo sidecars match');
  });

  it('leaves an ASCII note unchanged', () => {
    const target = '/data/clients.dbf';
    const { fs } = createFs({ [target]: DBF_BYTES }, ['clients.dbt'], {
      '/data/clients.dbt': 'EACCES: permission denied',
    });

    const result = runCaptured([target], fs);

    expect(result.stderr).toBe(
      'Memo sidecar /data/clients.dbt could not be read: EACCES: permission denied. Memo values are unavailable.\n',
    );
  });
});

describe('FsAccess receives raw paths', () => {
  it('passes the unescaped target, sidecar and output paths to FsAccess', () => {
    const target = '/data/a\nb.dbf';
    const { fs, reads, writes } = createFs({ [target]: DBF_BYTES }, ['a\nb.dbt'], {
      '/data/a\nb.dbt': 'EACCES: permission denied',
    });

    runCaptured([target], fs);

    expect(reads).toContain(target);
    expect(reads).toContain('/data/a\nb.dbt');
    expect(writes).toContain('/data/a\nb.report.json');
  });

  it('keeps the raw target path in a usage error that names an unreadable file', () => {
    const target = '/data/a\nb.dbf';
    const { fs, reads } = createFs({}, []);

    const result = runCaptured([target], fs);

    expect(reads).toContain(target);
    expect(result.code).toBe(64);
    const lines = result.stderr.split('\n');
    expect(lines).toHaveLength(3);
    expect(lines[1]).toBe(HELP_LINE);
    expect(hasControlCharacter(lines[0] ?? '')).toBe(false);
  });
});
