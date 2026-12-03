import { exhumeDbf } from '@exhumed/core';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { tableToCsv } from '../src/csv.js';
import type { ExhumeOutput } from '../src/schemas.js';
import { handleExhume } from '../src/tools/exhume.js';
import { arbDbfFixture, damage, SMALL_SPEC, buildFixture } from './dbf-fixtures.js';
import { createFakeDeps } from './fake-deps.js';

// Feature: mcp, Property 11: overwrite: true replaces the file with the freshly written table
// **Validates: Requirements 4.3, 4.5**

const ROOT = '/root';
const DBF = `${ROOT}/t.dbf`;
const DBT = `${ROOT}/t.dbt`;
const OUT = `${ROOT}/out/table.csv`;
const utf8 = new TextEncoder();

function setup(dbf: Uint8Array, memo: Uint8Array | undefined, previous: Uint8Array) {
  const files: Record<string, Uint8Array> = { [DBF]: dbf, [OUT]: previous };
  if (memo !== undefined) files[DBT] = memo;
  return createFakeDeps(files, { allowedRoot: ROOT });
}

describe('Property 11: overwrite replaces the file with the fresh table', () => {
  it('leaves exactly tableToCsv(table) and reports its UTF-8 byte length', async () => {
    await fc.assert(
      fc.asyncProperty(arbDbfFixture, fc.uint8Array({ maxLength: 300 }), async (fx, previous) => {
        const exhumation = exhumeDbf(fx.dbf, fx.memo);
        fc.pre(exhumation.ok);
        if (!exhumation.ok) return;
        const expected = utf8.encode(tableToCsv(exhumation.table));

        const fake = setup(fx.dbf, fx.memo, previous);
        const result = await handleExhume(fake.deps, {
          dbfPath: DBF,
          outputPath: OUT,
          overwrite: true,
        });

        expect(result.isError).not.toBe(true);
        const output = result.structuredContent as unknown as ExhumeOutput;
        expect(fake.files.get(OUT)).toStrictEqual(expected);
        expect(output.writtenFile).toStrictEqual({ path: OUT, bytes: expected.length });
        expect(fake.writes).toHaveLength(1);
        expect(output.preview).toBeNull();
      }),
    );
  });

  it('replaces the file for truncated inputs that still yield a table', async () => {
    await fc.assert(
      fc.asyncProperty(
        arbDbfFixture,
        fc.nat(),
        fc.uint8Array({ maxLength: 100 }),
        async (fx, n, previous) => {
          const cut = damage(fx.dbf, n % (fx.dbf.length + 1));
          const exhumation = exhumeDbf(cut, fx.memo);
          fc.pre(exhumation.ok);
          if (!exhumation.ok) return;
          const expected = utf8.encode(tableToCsv(exhumation.table));

          const fake = setup(cut, fx.memo, previous);
          const result = await handleExhume(fake.deps, {
            dbfPath: DBF,
            outputPath: OUT,
            overwrite: true,
          });

          expect(result.isError).not.toBe(true);
          const output = result.structuredContent as unknown as ExhumeOutput;
          expect(fake.files.get(OUT)).toStrictEqual(expected);
          expect(output.writtenFile?.bytes).toBe(expected.length);
        },
      ),
    );
  });

  it('leaves the file unchanged when no table is recovered', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uint8Array({ maxLength: 20 }),
        fc.uint8Array({ maxLength: 100 }),
        async (bytes, previous) => {
          fc.pre(!exhumeDbf(bytes, undefined).ok);
          const fake = setup(bytes, undefined, previous);
          const result = await handleExhume(fake.deps, {
            dbfPath: DBF,
            outputPath: OUT,
            overwrite: true,
          });
          const output = result.structuredContent as unknown as ExhumeOutput;
          expect(output.writtenFile).toBeNull();
          expect(fake.files.get(OUT)).toStrictEqual(previous);
          expect(fake.writes).toHaveLength(0);
        },
      ),
    );
  });

  it('writes the same bytes with overwrite true whether or not a file existed', async () => {
    const fx = buildFixture(SMALL_SPEC);
    const fresh = createFakeDeps(
      { [DBF]: fx.dbf },
      { allowedRoot: ROOT, directories: [`${ROOT}/out`] },
    );
    const stale = setup(fx.dbf, undefined, utf8.encode('old content that is much longer than new'));
    const input = { dbfPath: DBF, outputPath: OUT, overwrite: true };
    await handleExhume(fresh.deps, input);
    await handleExhume(stale.deps, input);
    expect(stale.files.get(OUT)).toStrictEqual(fresh.files.get(OUT));
  });
});
