import type { DbfValue } from '@exhumed/core';
import { slugifyTableNames } from '@exhumed/core';
import * as fc from 'fast-check';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  encodePreviewValue,
  MAX_PREVIEW_ROWS,
  DEFAULT_PREVIEW_BYTE_LIMIT,
} from '../src/preview.js';
import { ExhumeAccessOutputSchema } from '../src/schemas.js';
import { handleExhumeAccess } from '../src/tools/exhume-access.js';
import { accessBytes, arbScenario, exhumationOf, FILE, ROOT } from './access-preview-scenario.js';
import { createFakeDeps } from './fake-deps.js';

// Feature: access-surfaces, Property 14: `exhume_access` previews exactly one table, bounded in size
// **Validates: Requirements 6.2, 6.3, 6.4**
//
// Core's exhumeAccess is replaced through the same seam exhume-single-call.test.ts uses for
// exhumeDbf, so no Jet file has to be built. classifyInput stays real and sees a Jet signature.
// The generator lives in access-preview-scenario.ts. P14_NUM_RUNS raises the run count.

const core = vi.hoisted(() => ({ next: undefined as unknown }));

vi.mock('@exhumed/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@exhumed/core')>();
  return {
    ...actual,
    exhumeAccess: (): unknown => core.next,
  };
});

const DEFAULT_NUM_RUNS = 100;

function numRuns(): number {
  const requested = Number.parseInt(process.env['P14_NUM_RUNS'] ?? '', 10);
  return Number.isSafeInteger(requested) && requested > 0 ? requested : DEFAULT_NUM_RUNS;
}

const utf8 = new TextEncoder();
const byteLength = (value: unknown): number => utf8.encode(JSON.stringify(value)).length;

/** The serialized form a preview row takes: encodePreviewValue, then a JSON round trip. */
function serializedRow(values: readonly DbfValue[]): unknown {
  return JSON.parse(JSON.stringify(values.map(encodePreviewValue)));
}

beforeEach(() => {
  core.next = undefined;
});

describe('Property 14: exhume_access previews exactly one table, bounded in size', () => {
  it(
    'previews the selected table only, within 50 rows and 1 MiB',
    { timeout: 600_000 },
    async () => {
      // Executed-run counter and explicit seed, so a passing run reports both.
      const runs = numRuns();
      const seed = Math.floor(Math.random() * 0x1_0000_0000);
      let executed = 0;
      const started = performance.now();
      try {
        await fc.assert(
          fc.asyncProperty(arbScenario, async (scenario) => {
            executed += 1;
            core.next = exhumationOf(scenario.tables);
            const fake = createFakeDeps(
              { [FILE]: accessBytes(scenario.engineName) },
              { allowedRoot: ROOT },
            );

            const result = await handleExhumeAccess(fake.deps, {
              path: FILE,
              ...(scenario.selector !== undefined ? { table: scenario.selector } : {}),
            });

            expect(result.isError).not.toBe(true);
            // Compare what a Client receives: JSON turns -0 into 0, as serializedRow does for the expected rows.
            const parsed = ExhumeAccessOutputSchema.parse(
              JSON.parse(JSON.stringify(result.structuredContent)),
            );
            expect(parsed.writtenFiles).toBeNull();

            // Naming covers every table; the preview covers one.
            expect(parsed.naming).toStrictEqual(
              slugifyTableNames(scenario.tables.map((t) => t.name)),
            );

            const selected = scenario.tables[scenario.selectedIndex];
            if (selected === undefined) throw new Error('scenario selects no table');
            const preview = parsed.preview;
            expect(preview).not.toBeNull();
            if (preview === null) return;

            expect(preview.columns.map((c) => c.name)).toStrictEqual(
              selected.columns.map((c) => c.name),
            );
            expect(preview.totalRows).toBe(selected.rows.length);

            // At most 50 rows; rows are a prefix of the selected table's rows.
            expect(preview.rows.length).toBeLessThanOrEqual(MAX_PREVIEW_ROWS);
            expect(preview.includedRows).toBe(preview.rows.length);
            expect(preview.rowsOmitted).toBe(preview.rows.length < selected.rows.length);
            expect(preview.rows).toStrictEqual(
              selected.rows.slice(0, preview.rows.length).map((r) => serializedRow(r.values)),
            );

            // The whole response stays within the 1 MiB bound.
            expect(byteLength(result.structuredContent)).toBeLessThanOrEqual(
              DEFAULT_PREVIEW_BYTE_LIMIT,
            );
            expect(byteLength(result)).toBeLessThanOrEqual(DEFAULT_PREVIEW_BYTE_LIMIT);
          }),
          { numRuns: runs, seed, verbose: 1 },
        );
      } finally {
        const ms = Math.round(performance.now() - started);
        console.log(`P14 executed=${executed} requested=${runs} seed=${seed} duration_ms=${ms}`);
      }
    },
  );
});
