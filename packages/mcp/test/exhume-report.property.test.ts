import { exhumeDbf } from '@exhumed/core';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { handleExhume } from '../src/tools/exhume.js';
import type { ExhumeOutput } from '../src/schemas.js';
import { arbDbfFixture, damage, SMALL_MEMO_SPEC, buildFixture } from './dbf-fixtures.js';
import { createFakeDeps } from './fake-deps.js';

// Feature: mcp, Property 1: Report passthrough is exact
// **Validates: Requirements 2.5, 8.1, 8.2**

const ROOT = '/root';
const DBF = `${ROOT}/t.dbf`;
const DBT = `${ROOT}/t.dbt`;

async function runHandler(
  dbf: Uint8Array,
  memo: Uint8Array | undefined,
): Promise<{ output: ExhumeOutput; text: string }> {
  const files: Record<string, Uint8Array> = { [DBF]: dbf };
  if (memo !== undefined) files[DBT] = memo;
  const fake = createFakeDeps(files, { allowedRoot: ROOT });
  const result = await handleExhume(fake.deps, { dbfPath: DBF });
  expect(result.isError).not.toBe(true);
  const output = result.structuredContent as unknown as ExhumeOutput;
  const first = result.content[0];
  return { output, text: first !== undefined && first.type === 'text' ? first.text : '' };
}

describe('Property 1: report passthrough is exact', () => {
  it('equals the Core report for valid tables, with or without memo', async () => {
    await fc.assert(
      fc.asyncProperty(arbDbfFixture, async (fx) => {
        const expected = exhumeDbf(fx.dbf, fx.memo).report;
        const { output, text } = await runHandler(fx.dbf, fx.memo);
        expect(output.report).toStrictEqual(expected);
        expect((JSON.parse(text) as ExhumeOutput).report).toStrictEqual(expected);
      }),
    );
  });

  it('equals the Core report for truncated files at any cut point', async () => {
    await fc.assert(
      fc.asyncProperty(arbDbfFixture, fc.nat(), async (fx, n) => {
        const cut = damage(fx.dbf, n % (fx.dbf.length + 1));
        const expected = exhumeDbf(cut, fx.memo).report;
        const { output } = await runHandler(cut, fx.memo);
        expect(output.report).toStrictEqual(expected);
      }),
    );
  });

  it('equals the Core report for a memo sidecar cut short', async () => {
    const fx = buildFixture(SMALL_MEMO_SPEC);
    const memo = fx.memo ?? new Uint8Array();
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 0, max: memo.length }), async (n) => {
        const cutMemo = damage(memo, n);
        const expected = exhumeDbf(fx.dbf, cutMemo).report;
        const { output } = await runHandler(fx.dbf, cutMemo);
        expect(output.report).toStrictEqual(expected);
      }),
    );
  });

  it('equals the Core report for arbitrary bytes, including unreadable input', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.uint8Array({ maxLength: 300 }),
        fc.option(fc.uint8Array({ maxLength: 600 }), { nil: undefined }),
        async (bytes, memo) => {
          const expected = exhumeDbf(bytes, memo).report;
          const { output } = await runHandler(bytes, memo);
          expect(output.report).toStrictEqual(expected);
        },
      ),
    );
  });

  it('equals the Core report for a valid header followed by random body bytes', async () => {
    await fc.assert(
      fc.asyncProperty(arbDbfFixture, fc.uint8Array({ maxLength: 200 }), async (fx, body) => {
        const headerLength = 32 + 32 * fx.spec.columns.length + 1;
        const bytes = Uint8Array.from([...fx.dbf.subarray(0, headerLength), ...body]);
        const expected = exhumeDbf(bytes, fx.memo).report;
        const { output } = await runHandler(bytes, fx.memo);
        expect(output.report).toStrictEqual(expected);
      }),
    );
  });

  it('keeps the report present when the table is unreadable', async () => {
    const { output } = await runHandler(new Uint8Array(0), undefined);
    expect(output.outcome).toBe('unreadable');
    expect(output.report).toStrictEqual(exhumeDbf(new Uint8Array(0), undefined).report);
  });
});
