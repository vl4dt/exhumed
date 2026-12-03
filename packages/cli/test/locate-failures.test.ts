import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createNodeFsAccess } from '../src/fs-access.js';
import { locateInputs } from '../src/locate.js';

describe('locateInputs: Target_File read failures', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'exhumed-locate-'));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  // Validates: Requirements 1.2
  it('reports a missing path, naming the path and a reason', () => {
    const target = join(dir, 'absent.dbf');
    const outcome = locateInputs(target, createNodeFsAccess());
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.reason).toContain(target);
      expect(outcome.reason).toMatch(/ENOENT/);
    }
  });

  // Validates: Requirements 1.2
  it('reports a path that is a directory, naming the path and a reason', () => {
    const target = join(dir, 'folder.dbf');
    mkdirSync(target);
    const outcome = locateInputs(target, createNodeFsAccess());
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.reason).toContain(target);
      expect(outcome.reason).toMatch(/EISDIR/);
    }
  });
});
