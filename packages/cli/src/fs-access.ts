import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';

export interface FsError {
  error: string;
}

/**
 * The single seam for file-system access. No method throws; a failure is
 * returned as `{ error }` carrying the underlying reason.
 */
export interface FsAccess {
  readFile(path: string): Uint8Array | FsError;
  readDir(path: string): string[] | FsError;
  exists(path: string): boolean;
  writeFile(path: string, data: Uint8Array | string): FsError | undefined;
  /** Creates the directory and any missing parents. */
  mkdir(path: string): FsError | undefined;
}

function describeError(cause: unknown): string {
  if (cause instanceof Error) {
    return cause.message;
  }
  return String(cause);
}

export function createNodeFsAccess(): FsAccess {
  return {
    readFile(path) {
      try {
        const buffer = readFileSync(path);
        const bytes = new Uint8Array(buffer.length);
        bytes.set(buffer);
        return bytes;
      } catch (cause) {
        return { error: describeError(cause) };
      }
    },
    readDir(path) {
      try {
        return readdirSync(path);
      } catch (cause) {
        return { error: describeError(cause) };
      }
    },
    exists(path) {
      try {
        return existsSync(path);
      } catch {
        return false;
      }
    },
    writeFile(path, data) {
      try {
        writeFileSync(path, data);
        return undefined;
      } catch (cause) {
        return { error: describeError(cause) };
      }
    },
    mkdir(path) {
      try {
        mkdirSync(path, { recursive: true });
        return undefined;
      } catch (cause) {
        return { error: describeError(cause) };
      }
    },
  };
}
