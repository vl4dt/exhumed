import type { AccessDatabase, AccessExhumation, AccessTable, Report } from '@exhumed/core';
import { exhumeDbf, slugifyTableNames } from '@exhumed/core';
import * as fc from 'fast-check';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ExhumeAccessOutputSchema } from '../src/schemas.js';
import { handleExhumeAccess } from '../src/tools/exhume-access.js';
import { buildDbf, SMALL_SPEC } from './dbf-fixtures.js';
import { createFakeDeps } from './fake-deps.js';

// Feature: access-surfaces, Property 18: A successful outputDir exhumation reports counts, not a preview
// **Validates: Requirements 7.5**
//
// Requirements 7.5 and 6.x do not say whether a `table` selector is ignored or validated when
// `outputDir` is present (6.2 and 6.5 describe the preview path only). This test therefore never
// supplies `table` in the outputDir case; that behavior is left to the requirements owner.
//
// Core's exhumeAccess is replaced through the seam exhume-access-preview.property.test.ts uses.
// classifyInput stays real and sees a Jet signature. Per-table reports are built from a real
// exhumeDbf report with only `summary.warningCount` overridden, so they are valid Report values.

const core = vi.hoisted(() => ({ next: undefined as unknown }));

vi.mock('@exhumed/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@exhumed/core')>();
  return {
    ...actual,
    exhumeAccess: (): unknown => core.next,
  };
});

const ROOT = '/root';
const OUT_DIR = `${ROOT}/out`;
const FILE = `${ROOT}/client.mdb`;
const ENGINE_NAME_OFFSET = 4;

function accessBytes(engineName: string): Uint8Array {
  const bytes = new Uint8Array(64);
  for (let i = 0; i < engineName.length; i++) {
    bytes[ENGINE_NAME_OFFSET + i] = engineName.charCodeAt(i);
  }
  return bytes;
}

const baseReport: Report = (() => {
  const result = exhumeDbf(buildDbf(SMALL_SPEC).dbf);
  return result.report;
})();

interface TableSpec {
  readonly name: string;
  readonly warnings: number;
  readonly rows: readonly (readonly (string | number | boolean | null)[])[];
}

interface Scenario {
  readonly engineName: string;
  readonly readable: boolean;
  readonly fileWarnings: number;
  readonly tables: readonly TableSpec[];
  readonly overwrite: boolean | undefined;
}

const arbName: fc.Arbitrary<string> = fc.oneof(
  fc.stringMatching(/^[A-Za-z][A-Za-z0-9 _]{0,15}$/),
  fc.string({ minLength: 1, maxLength: 12 }),
  fc.constantFrom('CON', 'nul', 'a/b', '..', 'Caf\u00e9', 'x'),
);

const arbCell = fc.oneof(
  fc.constant(null),
  fc.string({ maxLength: 12 }),
  fc.integer(),
  fc.boolean(),
);

const arbTableSpec: fc.Arbitrary<TableSpec> = fc.record({
  name: arbName,
  warnings: fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 3 })),
  rows: fc.array(fc.array(arbCell, { minLength: 2, maxLength: 2 }), { maxLength: 6 }),
});

const arbScenario: fc.Arbitrary<Scenario> = fc.record({
  engineName: fc.constantFrom('Standard Jet DB', 'Standard ACE DB'),
  readable: fc.boolean(),
  fileWarnings: fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 3 })),
  // Zero tables is a valid readable file; unreadable files carry none.
  tables: fc.array(arbTableSpec, { maxLength: 4 }),
  overwrite: fc.constantFrom<boolean | undefined>(undefined, false, true),
});

function toAccessTable(spec: TableSpec): AccessTable {
  return {
    name: spec.name,
    tableDefPage: 2,
    columns: [0, 1].map((index) => ({
      index,
      name: `c${String(index)}`,
      sourceType: 0x0a,
      type: 'string' as const,
      length: 0,
      decimals: 0,
      nullable: true,
    })),
    rows: spec.rows.map((values) => ({ deleted: false, values: [...values] })),
    header: {
      declared: { recordCount: spec.rows.length },
      computed: { recordCount: spec.rows.length },
    },
    diagnostics: [],
  };
}

function exhumationOf(scenario: Scenario): AccessExhumation {
  const tables = scenario.readable ? scenario.tables.map(toAccessTable) : [];
  const fileReport = {
    schemaVersion: 2 as const,
    statement: 'Fixture statement.',
    outcome: scenario.readable ? ('RECOVERED' as const) : ('UNREADABLE' as const),
    source: {
      format: 'ACCESS' as const,
      engine: 'JET4' as const,
      formatByte: scenario.readable ? '01' : null,
      pageSize: scenario.readable ? (4096 as const) : null,
      encrypted: scenario.readable ? false : null,
      input: { byteLength: 64, sha256: null },
    },
    encoding: scenario.readable ? { codepage: null, textEncoding: 'UCS2' } : null,
    tables: tables.map((t, index) => ({
      index,
      name: t.name,
      tableDefPage: t.tableDefPage,
      rowCount: t.rows.length,
      diagnosticCount: 0,
    })),
    skippedObjects: [],
    diagnostics: [],
    summary: {
      tableCount: tables.length,
      skippedObjectCount: 0,
      errorCount: scenario.readable ? 0 : 1,
      warningCount: scenario.fileWarnings,
    },
  };
  if (!scenario.readable) {
    return { ok: false, database: null, fileReport, tableReports: [] };
  }
  const database: AccessDatabase = {
    version: { formatByte: 0x01, subVersionByte: 0, engine: 'JET4' },
    pageSize: 4096,
    encoding: { codepage: null, textEncoding: 'UCS2' },
    encrypted: false,
    tables,
    skippedObjects: [],
  };
  const tableReports = scenario.tables.map((spec): Report => ({
    ...baseReport,
    summary: { ...baseReport.summary, warningCount: spec.warnings },
  }));
  return { ok: true, database, fileReport, tableReports };
}

/** Same worst-outcome rule as packages/cli/src/access-outcome.ts, in the MCP spelling. */
function expectedOutcome(
  scenario: Scenario,
): 'recovered_clean' | 'recovered_with_warnings' | 'unreadable' {
  if (!scenario.readable) return 'unreadable';
  if (scenario.fileWarnings > 0 || scenario.tables.some((t) => t.warnings > 0)) {
    return 'recovered_with_warnings';
  }
  return 'recovered_clean';
}

beforeEach(() => {
  core.next = undefined;
});

describe('Property 18: a successful outputDir exhumation reports counts, not a preview', () => {
  it('returns counts, naming, the file report and a null preview', async () => {
    await fc.assert(
      fc.asyncProperty(arbScenario, async (scenario) => {
        const exhumation = exhumationOf(scenario);
        core.next = exhumation;
        const fake = createFakeDeps(
          { [FILE]: accessBytes(scenario.engineName) },
          { allowedRoot: ROOT, directories: [OUT_DIR] },
        );

        const result = await handleExhumeAccess(fake.deps, {
          path: FILE,
          outputDir: OUT_DIR,
          ...(scenario.overwrite !== undefined ? { overwrite: scenario.overwrite } : {}),
        });

        expect(result.isError).not.toBe(true);
        const parsed = ExhumeAccessOutputSchema.parse(
          JSON.parse(JSON.stringify(result.structuredContent)),
        );

        // No preview, and no table-level content inline.
        expect(parsed.preview).toBeNull();

        // Counts: 2 file-level files, plus 3 per table when readable.
        const tableCount = scenario.readable ? scenario.tables.length : 0;
        const expectedCount = 2 + 3 * tableCount;
        expect(fake.calls.writeFile).toBe(fake.writes.length);
        expect(fake.writes).toHaveLength(expectedCount);
        expect(parsed.writtenFiles).not.toBeNull();
        expect(parsed.writtenFiles?.count).toBe(fake.calls.writeFile);
        expect(parsed.writtenFiles?.count).toBe(expectedCount);
        expect(parsed.writtenFiles?.bytes).toBe(
          fake.writes.reduce((sum, write) => sum + write.data.length, 0),
        );

        // Every written file lands directly inside outputDir; nothing is written elsewhere.
        for (const write of fake.writes) {
          expect(write.path.startsWith(`${OUT_DIR}/`)).toBe(true);
          expect(write.path.slice(OUT_DIR.length + 1)).not.toContain('/');
        }

        // Naming covers every table; the file report is the plain AccessFileReport.
        expect(parsed.naming).toStrictEqual(
          slugifyTableNames(exhumation.fileReport.tables.map((t) => t.name)),
        );
        expect(parsed.fileReport).toStrictEqual(exhumation.fileReport);
        expect(parsed.outcome).toBe(expectedOutcome(scenario));
      }),
      { numRuns: 100 },
    );
  });
});
