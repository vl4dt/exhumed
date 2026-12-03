import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import type { FsAccess, FsError } from '../src/fs-access.js';
import { locateInputs } from '../src/locate.js';
import { arbSafeFileNameSegment } from './arbitraries.js';

/** In-memory FsAccess over a flat map of absolute POSIX paths to file contents. */
function createMemoryFs(files: ReadonlyMap<string, Uint8Array>): FsAccess {
  const notFound = (path: string): FsError => ({ error: `ENOENT: no such file: ${path}` });
  return {
    readFile(path) {
      const bytes = files.get(path);
      return bytes === undefined ? notFound(path) : bytes.slice();
    },
    readDir(path) {
      const prefix = path.endsWith('/') ? path : `${path}/`;
      const names: string[] = [];
      for (const key of files.keys()) {
        if (key.startsWith(prefix) && !key.slice(prefix.length).includes('/')) {
          names.push(key.slice(prefix.length));
        }
      }
      return names;
    },
    exists: (path) => files.has(path),
    writeFile: () => ({ error: 'read-only fake' }),
    mkdir: () => ({ error: 'read-only fake' }),
  };
}

const arbBytes = fc.oneof(fc.constant(new Uint8Array(0)), fc.uint8Array({ maxLength: 512 }));

const arbMemoExt = fc.constantFrom('.dbt', '.DBT', '.fpt', '.FPT', '.Dbt');

describe('locateInputs byte pass-through', () => {
  // Feature: cli, Property 1: File bytes pass through unchanged
  // **Validates: Requirements 1.3**
  it('returns the exact bytes of Target_File when no sidecar exists', () => {
    fc.assert(
      fc.property(arbSafeFileNameSegment, arbBytes, ({ base }, dbfBytes) => {
        const target = `/data/${base}.dbf`;
        const original = dbfBytes.slice();
        const fs = createMemoryFs(new Map([[target, dbfBytes]]));

        const result = locateInputs(target, fs);

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.value.dbfBytes).toBeInstanceOf(Uint8Array);
        expect(Array.from(result.value.dbfBytes)).toEqual(Array.from(original));
        expect(result.value.memoBytes).toBeUndefined();
      }),
    );
  });

  // Feature: cli, Property 1: File bytes pass through unchanged
  // **Validates: Requirements 1.3, 1.4**
  it('returns the exact bytes of Target_File and of the matched sidecar', () => {
    fc.assert(
      fc.property(
        arbSafeFileNameSegment,
        arbMemoExt,
        arbBytes,
        arbBytes,
        ({ base }, memoExt, dbfBytes, memoBytes) => {
          const target = `/data/${base}.dbf`;
          const files = new Map<string, Uint8Array>([
            [target, dbfBytes],
            [`/data/${base}${memoExt}`, memoBytes],
          ]);
          const fs = createMemoryFs(files);

          const result = locateInputs(target, fs);

          expect(result.ok).toBe(true);
          if (!result.ok) return;
          expect(Array.from(result.value.dbfBytes)).toEqual(Array.from(dbfBytes));
          expect(result.value.memoBytes).toBeInstanceOf(Uint8Array);
          expect(Array.from(result.value.memoBytes ?? [])).toEqual(Array.from(memoBytes));
        },
      ),
    );
  });
});
