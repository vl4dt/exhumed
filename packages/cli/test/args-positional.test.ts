import { describe, expect, it } from 'vitest';
import { parseCliArgs } from '../src/args.js';

const DEFAULT_OPTIONS = { outDir: undefined, force: false, help: false, version: false };

describe('parseCliArgs: positional-argument counts', () => {
  // Validates: Requirements 1.1, 5.4
  it('rejects zero positionals with a reason', () => {
    const result = parseCliArgs([]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason.length).toBeGreaterThan(0);
    }
  });

  // Validates: Requirements 1.1
  it('accepts exactly one positional as the Target_File', () => {
    const result = parseCliArgs(['client.dbf']);
    expect(result).toEqual({ ok: true, targetFile: 'client.dbf', options: DEFAULT_OPTIONS });
  });

  // Validates: Requirements 5.4
  it('rejects two positionals with a reason', () => {
    const result = parseCliArgs(['a.dbf', 'b.dbf']);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason.length).toBeGreaterThan(0);
    }
  });

  // Validates: Requirements 5.4
  it('rejects an unknown flag-like string in positional position', () => {
    const result = parseCliArgs(['--bogus']);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason.length).toBeGreaterThan(0);
    }
  });

  // Validates: Requirements 1.1
  it('treats a flag-like string after `--` as the single positional', () => {
    const result = parseCliArgs(['--', '--force']);
    expect(result).toEqual({ ok: true, targetFile: '--force', options: DEFAULT_OPTIONS });
  });

  // Validates: Requirements 1.1
  it('accepts one positional alongside known options', () => {
    const result = parseCliArgs(['--force', '--out-dir', 'out', 'client.dbf']);
    expect(result).toEqual({
      ok: true,
      targetFile: 'client.dbf',
      options: { outDir: 'out', force: true, help: false, version: false },
    });
  });
});
