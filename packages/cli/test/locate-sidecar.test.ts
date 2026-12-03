import { describe, expect, it } from 'vitest';
import type { FsAccess, FsError } from '../src/fs-access.js';
import { locateInputs } from '../src/locate.js';

/** Test double: one directory, two files; reading the sidecar fails. */
function createUnreadableSidecarFs(
  dbf: Uint8Array,
  dbfPath: string,
  sidecarPath: string,
  sidecarName: string,
): FsAccess {
  return {
    readFile(path: string): Uint8Array | FsError {
      if (path === dbfPath) {
        return dbf;
      }
      if (path === sidecarPath) {
        return { error: 'EACCES: permission denied' };
      }
      return { error: `ENOENT: no such file: ${path}` };
    },
    readDir(): string[] {
      return ['clients.dbf', sidecarName];
    },
    exists: () => true,
    writeFile: () => undefined,
    mkdir: () => undefined,
  };
}

describe('locateInputs unreadable sidecar', () => {
  it('omits the memo bytes and records a note when the matched sidecar cannot be read', () => {
    const dbf = new Uint8Array([1, 2, 3]);
    const fs = createUnreadableSidecarFs(
      dbf,
      '/data/clients.dbf',
      '/data/clients.dbt',
      'clients.dbt',
    );

    const result = locateInputs('/data/clients.dbf', fs);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.value.dbfBytes).toEqual(dbf);
    expect(result.value.memoBytes).toBeUndefined();
    expect(result.value.notes).toHaveLength(1);
    expect(result.value.notes[0]).toContain('/data/clients.dbt');
    expect(result.value.notes[0]).toContain('EACCES: permission denied');
  });
});
