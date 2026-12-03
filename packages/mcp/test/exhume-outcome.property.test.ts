import { exhumeDbf } from '@exhumed/core';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { ExhumeOutput } from '../src/schemas.js';
import { handleExhume } from '../src/tools/exhume.js';
import { arbDbfFixture, buildFixture, damage, SMALL_SPEC } from './dbf-fixtures.js';
import { createFakeDeps } from './fake-deps.js';

// Feature: mcp, Property 3: Outcome classification matches warning count and ok
// **Validates: Requirements 2.10**

const ROOT = '/root';
const DBF = `${ROOT}/t.dbf`;
const DBT = `${ROOT}/t.dbt`;

type Outcome = ExhumeOutput['outcome'];

async function runHandler(dbf: Uint8Array, memo: Uint8Array | undefined): Promise<ExhumeOutput> {
  const files: Record<string, Uint8Array> = { [DBF]: dbf };
  if (memo !== undefined) files[DBT] = memo;
  const fake = createFakeDeps(files, { allowedRoot: ROOT });
  const result = await handleExhume(fake.deps, { dbfPath: DBF });
  expect(result.isError).not.toBe(true);
  return result.structuredContent as unknown as ExhumeOutput;
}

function expectedOutcome(dbf: Uint8Array, memo: Uint8Array | undefined): Outcome {
  const exhumation = exhumeDbf(dbf, memo);
  if (!exhumation.ok) return 'unreadable';
  return exhumation.report.summary.warningCount === 0
    ? 'recovered_clean'
    : 'recovered_with_warnings';
}

async function checkOutcome(dbf: Uint8Array, memo: Uint8Array | undefined): Promise<void> {
  const output = await runHandler(dbf, memo);
  const expected = expectedOutcome(dbf, memo);
  expect(output.outcome).toBe(expected);
  // The invariant restated against the returned report itself.
  if (output.outcome === 'recovered_clean') expect(output.report.summary.warningCount).toBe(0);
  if (output.outcome === 'recovered_with_warnings') {
    expect(output.report.summary.warningCount).toBeGreaterThan(0);
  }
}

describe('Property 3: outcome classification', () => {
  it('classifies valid tables, with or without memo', async () => {
    await fc.assert(fc.asyncProperty(arbDbfFixture, (fx) => checkOutcome(fx.dbf, fx.memo)));
  });

  it('classifies truncated files at any cut point', async () => {
    await fc.assert(
      fc.asyncProperty(arbDbfFixture, fc.nat(), (fx, n) =>
        checkOutcome(damage(fx.dbf, n % (fx.dbf.length + 1)), fx.memo),
      ),
    );
  });

  it('classifies a memo sidecar cut short', async () => {
    await fc.assert(
      fc.asyncProperty(arbDbfFixture, fc.nat(), (fx, n) =>
        checkOutcome(
          fx.dbf,
          fx.memo === undefined ? undefined : damage(fx.memo, n % (fx.memo.length + 1)),
        ),
      ),
    );
  });

  it('classifies arbitrary bytes', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uint8Array({ maxLength: 300 }),
        fc.option(fc.uint8Array({ maxLength: 600 }), { nil: undefined }),
        (bytes, memo) => checkOutcome(bytes, memo),
      ),
    );
  });

  it('classifies a valid header followed by random body bytes', async () => {
    await fc.assert(
      fc.asyncProperty(arbDbfFixture, fc.uint8Array({ maxLength: 200 }), (fx, body) => {
        const headerLength = 32 + 32 * fx.spec.columns.length + 1;
        const bytes = Uint8Array.from([...fx.dbf.subarray(0, headerLength), ...body]);
        return checkOutcome(bytes, fx.memo);
      }),
    );
  });

  it('reaches all three outcomes', async () => {
    const fx = buildFixture(SMALL_SPEC);
    const cases: [Uint8Array, Outcome][] = [
      [fx.dbf, 'recovered_clean'],
      [damage(fx.dbf, fx.dbf.length - 3), 'recovered_with_warnings'],
      [new Uint8Array(0), 'unreadable'],
    ];
    for (const [bytes, outcome] of cases) {
      expect((await runHandler(bytes, undefined)).outcome).toBe(outcome);
      await checkOutcome(bytes, undefined);
    }
  });
});
