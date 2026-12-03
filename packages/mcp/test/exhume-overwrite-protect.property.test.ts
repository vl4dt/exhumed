import * as fc from 'fast-check';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ERROR_SUMMARIES } from '../src/errors.js';
import { handleExhume } from '../src/tools/exhume.js';
import { arbDbfFixture, damage } from './dbf-fixtures.js';
import { createFakeDeps } from './fake-deps.js';

// Feature: mcp, Property 10: An existing output file is never touched without overwrite: true
// **Validates: Requirements 4.2**

const core = vi.hoisted(() => ({ calls: 0 }));

vi.mock('@exhumed/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@exhumed/core')>();
  return {
    ...actual,
    exhumeDbf: (
      ...args: Parameters<typeof actual.exhumeDbf>
    ): ReturnType<typeof actual.exhumeDbf> => {
      core.calls++;
      return actual.exhumeDbf(...args);
    },
  };
});

const ROOT = '/root';
const DBF = `${ROOT}/t.dbf`;
const DBT = `${ROOT}/t.dbt`;
const OUT = `${ROOT}/out/table.csv`;
const OUTSIDE = '/elsewhere/secret.csv';

beforeEach(() => {
  core.calls = 0;
});

const arbExisting = fc.uint8Array({ maxLength: 64 });
const arbOverwriteOff = fc.constantFrom<boolean | undefined>(undefined, false);
const arbInput = fc
  .tuple(arbDbfFixture, fc.option(fc.nat(), { nil: undefined }))
  .map(([fx, n]) => ({
    dbf: n === undefined ? fx.dbf : damage(fx.dbf, n % (fx.dbf.length + 1)),
    memo: fx.memo,
  }));

function text(result: { content: readonly { type: string }[] }): string {
  const first = result.content[0] as { type: string; text?: string } | undefined;
  return first?.text ?? '';
}

function snapshot(files: ReadonlyMap<string, Uint8Array>): Map<string, number[]> {
  return new Map([...files].map(([k, v]) => [k, [...v]]));
}

describe('Property 10: existing output is never touched without overwrite', () => {
  it('refuses, names outputPath, leaves bytes unchanged, and does not call Core', async () => {
    await fc.assert(
      fc.asyncProperty(arbInput, arbExisting, arbOverwriteOff, async (input, existing, ow) => {
        core.calls = 0;
        const files: Record<string, Uint8Array> = { [DBF]: input.dbf, [OUT]: existing };
        if (input.memo !== undefined) files[DBT] = input.memo;
        const fake = createFakeDeps(files, { allowedRoot: ROOT });
        const before = snapshot(fake.files);

        const result = await handleExhume(fake.deps, {
          dbfPath: DBF,
          outputPath: OUT,
          ...(ow === undefined ? {} : { overwrite: ow }),
        });

        expect(result.isError).toBe(true);
        expect(text(result)).toContain(ERROR_SUMMARIES.outputExists);
        expect(text(result)).toContain(OUT);
        expect(core.calls).toBe(0);
        expect(fake.calls.writeFile).toBe(0);
        expect(fake.writes).toHaveLength(0);
        expect(snapshot(fake.files)).toStrictEqual(before);
      }),
    );
  });

  describe('symlink at the final component (outputIsSymlink)', () => {
    const arbTarget = fc.constantFrom(
      { kind: 'inside', target: `${ROOT}/real.csv`, present: true },
      { kind: 'dangling', target: `${ROOT}/missing.csv`, present: false },
      { kind: 'outside', target: OUTSIDE, present: true },
      { kind: 'outside-dangling', target: '/elsewhere/missing.csv', present: false },
    );
    const arbOverwrite = fc.constantFrom<boolean | undefined>(undefined, false, true);

    it('refuses regardless of overwrite, writes nothing, and does not call Core', async () => {
      await fc.assert(
        fc.asyncProperty(
          arbInput,
          arbExisting,
          arbTarget,
          arbOverwrite,
          async (input, existing, link, ow) => {
            core.calls = 0;
            const files: Record<string, Uint8Array> = { [DBF]: input.dbf };
            if (input.memo !== undefined) files[DBT] = input.memo;
            if (link.present) files[link.target] = existing;
            const fake = createFakeDeps(files, {
              allowedRoot: ROOT,
              directories: [`${ROOT}/out`],
              symlinks: { [OUT]: link.target },
            });
            const before = snapshot(fake.files);

            const result = await handleExhume(fake.deps, {
              dbfPath: DBF,
              outputPath: OUT,
              ...(ow === undefined ? {} : { overwrite: ow }),
            });

            expect(result.isError).toBe(true);
            expect(text(result)).toContain(ERROR_SUMMARIES.outputIsSymlink);
            expect(text(result)).toContain(OUT);
            expect(core.calls).toBe(0);
            expect(fake.calls.writeFile).toBe(0);
            expect(fake.writes).toHaveLength(0);
            expect(snapshot(fake.files)).toStrictEqual(before);
          },
        ),
      );
    });
  });
});
