/**
 * Filesystem and root dependencies injected into tool handlers. `createServer`
 * (src/server.ts) supplies the real `node:fs` implementations; tests supply
 * fakes or real temporary-directory implementations.
 */
export interface ServerDeps {
  /** Absolute directory every supplied path must stay within. */
  readonly allowedRoot: string;
  readonly readFile: (path: string) => Promise<Uint8Array>;
  readonly writeFile: (path: string, data: Uint8Array) => Promise<void>;
  /** Resolves to `null` when nothing exists at `path`. Follows symlinks. */
  readonly stat: (path: string) => Promise<{ isFile(): boolean; isDirectory(): boolean } | null>;
  /** Like `stat` but does not follow a final symlink. `null` when nothing exists at `path`; a dangling link is not `null`. */
  readonly lstat: (path: string) => Promise<{ isSymbolicLink(): boolean } | null>;
  readonly realpath: (path: string) => Promise<string>;
  readonly readdir: (dir: string) => Promise<string[]>;
}
