import { exhumeDbf } from '@exhumed/core';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { ExhumeOutput } from '../src/schemas.js';
import { handleExhume } from '../src/tools/exhume.js';
import { arbDbfFixture, damage } from './dbf-fixtures.js';
import { createFakeDeps } from './fake-deps.js';

// Feature: mcp, Property 2: Table field presence follows a fixed decision table
// **Validates: Requirements 2.6, 2.7, 2.8, 2.9**

const ROOT = '/root';
const DBF = `${ROOT}/t.dbf`;
const DBT = `${ROOT}/t.dbt`;
const OUT = `${ROOT}/out.csv`;

interface Scenario {
  readonly dbf: Uint8Array;
  readonly memo: Uint8Array | undefined;
}

/** Valid, truncated, and arbitrary inputs, so both `ok` values occur. */
const arbScenario: fc.Arbitrary<Scenario> = fc.oneof(
  arbDbfFixture.map((fx): Scenario => ({ dbf: fx.dbf, memo: fx.memo })),
  fc.tuple(arbDbfFixture, fc.nat()).map(([fx, n]): Scenario => ({
    dbf: damage(fx.dbf, n % (fx.dbf.length + 1)),
    memo: fx.memo,
  })),
  fc.uint8Array({ maxLength: 300 }).map((bytes): Scenario => ({ dbf: bytes, memo: undefined })),
);

const arbOverwrite = fc.constantFrom<boolean | undefined>(undefined, false, true);

async function run(
  scenario: Scenario,
  withOutput: boolean,
  overwrite: boolean | undefined,
  preexisting: boolean,
): Promise<{ output: ExhumeOutput; writes: number }> {
  const files: Record<string, Uint8Array> = { [DBF]: scenario.dbf };
  if (scenario.memo !== undefined) files[DBT] = scenario.memo;
  if (preexisting) files[OUT] = new Uint8Array([1, 2, 3]);
  const fake = createFakeDeps(files, { allowedRoot: ROOT });
  const result = await handleExhume(fake.deps, {
    dbfPath: DBF,
    ...(withOutput ? { outputPath: OUT } : {}),
    ...(overwrite !== undefined ? { overwrite } : {}),
  });
  expect(result.isError).not.toBe(true);
  return {
    output: result.structuredContent as unknown as ExhumeOutput,
    writes: fake.writes.length,
  };
}

describe('Property 2: table field presence follows a fixed decision table', () => {
  it('gives preview and no writtenFile when ok and no outputPath', async () => {
    await fc.assert(
      fc.asyncProperty(arbScenario, arbOverwrite, async (scenario, overwrite) => {
        const ok = exhumeDbf(scenario.dbf, scenario.memo).ok;
        const { output, writes } = await run(scenario, false, overwrite, false);
        expect(writes).toBe(0);
        expect(output.writtenFile).toBeNull();
        if (ok) expect(output.preview).not.toBeNull();
        else expect(output.preview).toBeNull();
      }),
    );
  });

  it('gives writtenFile and no preview when ok and outputPath is accepted', async () => {
    await fc.assert(
      fc.asyncProperty(arbScenario, fc.boolean(), async (scenario, preexisting) => {
        // An existing file without overwrite is rejected (Requirement 4.2); use overwrite then.
        const overwrite = preexisting ? true : undefined;
        const ok = exhumeDbf(scenario.dbf, scenario.memo).ok;
        const { output, writes } = await run(scenario, true, overwrite, preexisting);
        expect(output.preview).toBeNull();
        if (ok) {
          expect(output.writtenFile).not.toBeNull();
          expect(output.writtenFile?.path).toBe(OUT);
          expect(writes).toBe(1);
        } else {
          expect(output.writtenFile).toBeNull();
          expect(writes).toBe(0);
        }
      }),
    );
  });

  it('gives neither field when the Exhumation is not ok, whatever the inputs', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uint8Array({ maxLength: 31 }),
        fc.boolean(),
        arbOverwrite,
        async (bytes, withOutput, overwrite) => {
          fc.pre(!exhumeDbf(bytes, undefined).ok);
          const { output, writes } = await run(
            { dbf: bytes, memo: undefined },
            withOutput,
            overwrite,
            false,
          );
          expect(output.outcome).toBe('unreadable');
          expect(output.preview).toBeNull();
          expect(output.writtenFile).toBeNull();
          expect(writes).toBe(0);
        },
      ),
    );
  });
});
