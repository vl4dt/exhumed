import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveRealPathWithinRoot } from '../src/paths.js';

// Validates: Requirements 6.4

let base: string;
let root: string;
let outside: string;

beforeAll(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), 'exhumed-mcp-symlink-')));
  root = join(base, 'root');
  outside = join(base, 'outside');
  await mkdir(join(root, 'data'), { recursive: true });
  await mkdir(outside, { recursive: true });
  await writeFile(join(root, 'data', 'real.dbf'), 'x');
  await writeFile(join(outside, 'secret.dbf'), 'x');
  await symlink(join(root, 'data', 'real.dbf'), join(root, 'inside-link.dbf'));
  await symlink(join(outside, 'secret.dbf'), join(root, 'escape-link.dbf'));
  await symlink(outside, join(root, 'escape-dir'));
  await symlink(join(root, 'nowhere.dbf'), join(root, 'dangling.dbf'));
  await symlink(root, join(base, 'root-alias'));
});

afterAll(async () => {
  await rm(base, { recursive: true, force: true });
});

describe('resolveRealPathWithinRoot symlink handling', () => {
  it('accepts a symlink inside the root that targets a file inside the root', async () => {
    const result = await resolveRealPathWithinRoot(root, 'inside-link.dbf', realpath);
    expect(result).toEqual({ ok: true, realPath: join(root, 'data', 'real.dbf') });
  });

  it('rejects a symlink inside the root that targets a file outside the root', async () => {
    const result = await resolveRealPathWithinRoot(root, 'escape-link.dbf', realpath);
    expect(result).toEqual({
      ok: false,
      reason: 'outside_root',
      suppliedPath: 'escape-link.dbf',
    });
  });

  it('rejects a path traversing a symlinked directory that points outside the root', async () => {
    const result = await resolveRealPathWithinRoot(root, 'escape-dir/secret.dbf', realpath);
    expect(result).toMatchObject({ ok: false, reason: 'outside_root' });
  });

  it('accepts files when the allowed root is itself reached through a symlink', async () => {
    const result = await resolveRealPathWithinRoot(
      join(base, 'root-alias'),
      'data/real.dbf',
      realpath,
    );
    expect(result).toEqual({ ok: true, realPath: join(root, 'data', 'real.dbf') });
  });

  it('reports not_found for a dangling symlink', async () => {
    const result = await resolveRealPathWithinRoot(root, 'dangling.dbf', realpath);
    expect(result).toMatchObject({ ok: false, reason: 'not_found' });
  });

  it('maps an injected EACCES from realpath to unreadable', async () => {
    const denied = async (): Promise<string> => {
      throw Object.assign(new Error('denied'), { code: 'EACCES' });
    };
    const result = await resolveRealPathWithinRoot(root, 'data/real.dbf', denied);
    expect(result).toMatchObject({ ok: false, reason: 'unreadable' });
  });
});
