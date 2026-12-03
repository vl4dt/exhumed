/**
 * Shared test helper: an in-memory `ServerDeps` (src/deps.ts).
 *
 * STABLE API. Sibling test files depend on it; extend it, do not change it.
 *
 *   const fake = createFakeDeps({ '/root/a.dbf': bytes }, { allowedRoot: '/root' });
 *   await handleExhume(fake.deps, { dbfPath: '/root/a.dbf' });
 *   fake.writes   // [{ path, data }] in call order
 *   fake.calls    // { readFile, writeFile, stat, lstat, realpath, readdir } counts
 *   fake.files    // live Map<absolute path, Uint8Array>; reflects writes
 *
 * Model:
 * - `files`: a Map or plain object of absolute path to bytes. Parent
 *   directories of every file are created implicitly. Paths are POSIX style
 *   and normalised with `node:path` `resolve`.
 * - `options.directories`: extra (possibly empty) directories. The
 *   allowed root is always a directory.
 * - `options.symlinks`: link path to target path (absolute, or relative to
 *   the link's directory). Links may dangle. Parent directories of a link are
 *   created implicitly.
 * - `options.allowedRoot`: defaults to `/root`.
 * - `options.failRead` / `failWrite` / `failReaddir`: predicates on the
 *   resolved path; when true the call rejects with an `EACCES` error.
 * - `writeFile` rejects with `ENOENT` when the parent directory does not
 *   exist, never creates directories, and stores a copy of the bytes.
 * - Every error carries a `code` property like node's fs errors.
 * - `stat`, `lstat`: `null` when nothing exists. `stat` follows links
 *   (dangling link gives `null`). `lstat` does not follow the final link.
 * - `realpath`: resolves every link in the path; rejects with `ENOENT` when
 *   the final target is missing.
 * - `readdir`: names (not paths) of direct children, files, directories and
 *   links, sorted. Rejects with `ENOENT` / `ENOTDIR` otherwise.
 */
import { dirname, isAbsolute, join, resolve } from 'node:path';

import type { ServerDeps } from '../src/deps.js';

export interface FakeDepsOptions {
  readonly allowedRoot?: string;
  readonly directories?: readonly string[];
  readonly symlinks?: Readonly<Record<string, string>>;
  readonly failRead?: (path: string) => boolean;
  readonly failWrite?: (path: string) => boolean;
  readonly failReaddir?: (path: string) => boolean;
}

export interface FakeWrite {
  readonly path: string;
  readonly data: Uint8Array;
}

export interface FakeCallCounts {
  readFile: number;
  writeFile: number;
  stat: number;
  lstat: number;
  realpath: number;
  readdir: number;
}

export interface FakeDeps {
  readonly deps: ServerDeps;
  /** Live file store. Successful writes land here. */
  readonly files: Map<string, Uint8Array>;
  readonly directories: Set<string>;
  readonly symlinks: Map<string, string>;
  /** Successful writes only, in call order. */
  readonly writes: FakeWrite[];
  readonly calls: FakeCallCounts;
}

function fsError(code: string, path: string): Error {
  return Object.assign(new Error(`${code}: ${path}`), { code });
}

const MAX_LINK_DEPTH = 40;

export function createFakeDeps(
  files: ReadonlyMap<string, Uint8Array> | Readonly<Record<string, Uint8Array>> = {},
  options: FakeDepsOptions = {},
): FakeDeps {
  const allowedRoot = resolve(options.allowedRoot ?? '/root');
  const fileMap = new Map<string, Uint8Array>();
  const entries = files instanceof Map ? [...files.entries()] : Object.entries(files);
  for (const [path, bytes] of entries) fileMap.set(resolve(path), bytes);

  const symlinks = new Map<string, string>();
  for (const [link, target] of Object.entries(options.symlinks ?? {})) {
    symlinks.set(resolve(link), target);
  }

  const directories = new Set<string>([
    allowedRoot,
    ...(options.directories ?? []).map((d) => resolve(d)),
  ]);
  const addParents = (path: string): void => {
    let dir = dirname(path);
    while (!directories.has(dir)) {
      directories.add(dir);
      const up = dirname(dir);
      if (up === dir) break;
      dir = up;
    }
  };
  for (const dir of [...directories]) addParents(dir);
  for (const path of fileMap.keys()) addParents(path);
  for (const path of symlinks.keys()) addParents(path);

  const writes: FakeWrite[] = [];
  const calls: FakeCallCounts = {
    readFile: 0,
    writeFile: 0,
    stat: 0,
    lstat: 0,
    realpath: 0,
    readdir: 0,
  };

  /** Resolves links in every component. `null` when a link target loops. */
  const resolveLinks = (path: string, followFinal: boolean): string | null => {
    let current = resolve(path);
    for (let round = 0; round < MAX_LINK_DEPTH; round++) {
      const parts = current.split('/').filter((p) => p !== '');
      let prefix = '/';
      let replaced = false;
      for (let i = 0; i < parts.length; i++) {
        prefix = join(prefix, parts[i] ?? '');
        const target = symlinks.get(prefix);
        const isFinal = i === parts.length - 1;
        if (target !== undefined && (!isFinal || followFinal)) {
          const base = isAbsolute(target) ? target : join(dirname(prefix), target);
          current = resolve(base, ...parts.slice(i + 1));
          replaced = true;
          break;
        }
      }
      if (!replaced) return current;
    }
    return null;
  };

  const exists = (path: string): boolean =>
    fileMap.has(path) || directories.has(path) || symlinks.has(path);

  const deps: ServerDeps = {
    allowedRoot,

    readFile: (path) => {
      calls.readFile++;
      const real = resolveLinks(path, true);
      if (real === null) return Promise.reject(fsError('ELOOP', path));
      if (options.failRead?.(real) === true) return Promise.reject(fsError('EACCES', path));
      const bytes = fileMap.get(real);
      if (bytes === undefined) {
        return Promise.reject(fsError(directories.has(real) ? 'EISDIR' : 'ENOENT', path));
      }
      return Promise.resolve(bytes.slice());
    },

    writeFile: (path, data) => {
      calls.writeFile++;
      const real = resolveLinks(path, true);
      if (real === null) return Promise.reject(fsError('ELOOP', path));
      if (options.failWrite?.(real) === true) return Promise.reject(fsError('EACCES', path));
      if (!directories.has(dirname(real))) return Promise.reject(fsError('ENOENT', path));
      if (directories.has(real)) return Promise.reject(fsError('EISDIR', path));
      const copy = data.slice();
      fileMap.set(real, copy);
      writes.push({ path: real, data: copy });
      return Promise.resolve();
    },

    stat: (path) => {
      calls.stat++;
      const real = resolveLinks(path, true);
      if (real === null) return Promise.reject(fsError('ELOOP', path));
      const isFile = fileMap.has(real);
      const isDirectory = directories.has(real);
      if (!isFile && !isDirectory) return Promise.resolve(null);
      return Promise.resolve({ isFile: () => isFile, isDirectory: () => isDirectory });
    },

    lstat: (path) => {
      calls.lstat++;
      const real = resolveLinks(path, false);
      if (real === null) return Promise.reject(fsError('ELOOP', path));
      if (!exists(real)) return Promise.resolve(null);
      const isLink = symlinks.has(real);
      return Promise.resolve({ isSymbolicLink: () => isLink });
    },

    realpath: (path) => {
      calls.realpath++;
      const real = resolveLinks(path, true);
      if (real === null) return Promise.reject(fsError('ELOOP', path));
      if (!exists(real)) return Promise.reject(fsError('ENOENT', path));
      return Promise.resolve(real);
    },

    readdir: (dir) => {
      calls.readdir++;
      const real = resolveLinks(dir, true);
      if (real === null) return Promise.reject(fsError('ELOOP', dir));
      if (options.failReaddir?.(real) === true) return Promise.reject(fsError('EACCES', dir));
      if (!directories.has(real)) {
        return Promise.reject(fsError(exists(real) ? 'ENOTDIR' : 'ENOENT', dir));
      }
      const names = new Set<string>();
      for (const path of [...fileMap.keys(), ...directories, ...symlinks.keys()]) {
        if (path !== real && dirname(path) === real)
          names.add(path.slice(real.length).replace(/^\//, ''));
      }
      return Promise.resolve([...names].sort());
    },
  };

  return { deps, files: fileMap, directories, symlinks, writes, calls };
}
