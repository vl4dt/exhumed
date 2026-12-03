import { isAbsolute, relative, resolve, sep } from 'node:path';

export type PathResolution =
  | { ok: true; realPath: string }
  | {
      ok: false;
      reason: 'outside_root' | 'not_found' | 'unreadable';
      suppliedPath: string;
    };

/** Filesystem `realpath`, injected so callers can substitute a fake. */
export type RealpathFn = (path: string) => Promise<string>;

function isWithin(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  if (rel === '') return true;
  if (isAbsolute(rel)) return false;
  return rel !== '..' && !rel.startsWith(`..${sep}`);
}

/**
 * Resolves `suppliedPath` against `allowedRoot`. Accepts only the root itself
 * or a descendant of it. Does not touch the filesystem.
 */
export function resolveWithinRoot(allowedRoot: string, suppliedPath: string): PathResolution {
  const root = resolve(allowedRoot);
  const resolved = resolve(root, suppliedPath);
  if (!isWithin(root, resolved)) {
    return { ok: false, reason: 'outside_root', suppliedPath };
  }
  return { ok: true, realPath: resolved };
}

function errorCode(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}

/**
 * Resolves `suppliedPath` with `resolveWithinRoot`, follows symlinks with
 * `realpath`, and re-checks the real path against the allowed root. The
 * real path of the root is also accepted, so a root that is itself reached
 * through a symlink does not reject its own files.
 */
export async function resolveRealPathWithinRoot(
  allowedRoot: string,
  suppliedPath: string,
  realpath: RealpathFn,
): Promise<PathResolution> {
  const first = resolveWithinRoot(allowedRoot, suppliedPath);
  if (!first.ok) return first;

  let real: string;
  try {
    real = await realpath(first.realPath);
  } catch (error) {
    const code = errorCode(error);
    const reason = code === 'ENOENT' || code === 'ENOTDIR' ? 'not_found' : 'unreadable';
    return { ok: false, reason, suppliedPath };
  }

  const root = resolve(allowedRoot);
  let realRoot = root;
  try {
    realRoot = await realpath(root);
  } catch {
    // Root unresolvable: compare against the lexical root only.
  }

  if (isWithin(root, real) || isWithin(realRoot, real)) {
    return { ok: true, realPath: real };
  }
  return { ok: false, reason: 'outside_root', suppliedPath };
}
