import type { AccessDatabase, AccessExhumation, AccessTable, DbfValue } from '@exhumed/core';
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
import { createFakeDeps } from './fake-deps.js';

// Feature: access-surfaces, Property 14: `exhume_access` previews exactly one table, bounded in size
// **Validates: Requirements 6.2, 6.3, 6.4**
//
// Core's exhumeAccess is replaced through the same seam exhume-single-call.test.ts uses for
// exhumeDbf, so no Jet file has to be built. classifyInput stays real and sees a Jet signature.

const core = vi.hoisted(() => ({ next: undefined as unknown }));

vi.mock('@exhumed/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@exhumed/core')>();
  return {
    ...actual,
    exhumeAccess: (): unknown => core.next,
  };
});

const ROOT = '/root';
const FILE = `${ROOT}/client.mdb`;
const ENGINE_NAME_OFFSET = 4;

/** Access-shaped bytes: "Standard Jet DB" or "Standard ACE DB" at bytes 4 to 18. */
function accessBytes(engineName: string): Uint8Array {
  const bytes = new Uint8Array(64);
  for (let i = 0; i < engineName.length; i++) {
    bytes[ENGINE_NAME_OFFSET + i] = engineName.charCodeAt(i);
  }
  return bytes;
}

interface Scenario {
  readonly engineName: string;
  readonly tables: readonly AccessTable[];
  readonly selector: string | number | undefined;
  readonly selectedIndex: number;
}

const arbColumnType = fc.constantFrom<AccessTable['columns'][number]['type']>(
  'string',
  'number',
  'boolean',
  'date',
  'memo',
  'integer',
  'binary',
  'unknown',
);

/** Text of mixed width. Rarely long enough that 50 rows cannot fit in 1 MiB. */
const arbText: fc.Arbitrary<string> = fc.oneof(
  { weight: 12, arbitrary: fc.string({ maxLength: 24 }) },
  { weight: 2, arbitrary: fc.constantFrom('', '\u0000', '"quoted"', 'caf\u00e9', '\u202e') },
  {
    weight: 1,
    arbitrary: fc
      .tuple(
        fc.constantFrom('x', '\u00e9', '\u20ac', '\u0000', '"'),
        fc.integer({ min: 2_000, max: 40_000 }),
      )
      .map(([unit, count]) => unit.repeat(count)),
  },
);

const arbValue: fc.Arbitrary<DbfValue> = fc.oneof(
  fc.constant(null),
  arbText,
  fc.double({ noNaN: true, noDefaultInfinity: true }),
  fc.integer(),
  fc.boolean(),
  fc.uint8Array({ maxLength: 16 }),
);

const arbRowCount: fc.Arbitrary<number> = fc.oneof(
  fc.integer({ min: 0, max: 6 }),
  fc.integer({ min: 45, max: 55 }),
  fc.integer({ min: 56, max: 130 }),
);

const arbTableName: fc.Arbitrary<string> = fc.oneof(
  fc.stringMatching(/^[A-Za-z][A-Za-z0-9 _]{0,15}$/),
  fc.string({ minLength: 1, maxLength: 12 }),
);

/** One table: names are made distinct by the caller; column names carry the table name. */
function arbTable(name: string): fc.Arbitrary<AccessTable> {
  return fc
    .tuple(fc.array(arbColumnType, { minLength: 1, maxLength: 4 }), arbRowCount)
    .chain(([types, rowCount]) =>
      fc
        .array(fc.array(arbValue, { minLength: types.length, maxLength: types.length }), {
          minLength: rowCount,
          maxLength: rowCount,
        })
        .map((rows): AccessTable => ({
          name,
          tableDefPage: 2,
          columns: types.map((type, index) => ({
            index,
            name: `${name}.c${String(index)}`,
            sourceType: 0x0a,
            type,
            length: 0,
            decimals: 0,
            nullable: true,
          })),
          rows: rows.map((values) => ({ deleted: false, values })),
          header: {
            declared: { recordCount: rows.length },
            computed: { recordCount: rows.length },
          },
          diagnostics: [],
        })),
    );
}

const arbScenario: fc.Arbitrary<Scenario> = fc
  .tuple(
    fc.uniqueArray(arbTableName, { minLength: 1, maxLength: 4 }),
    fc.constantFrom('Standard Jet DB', 'Standard ACE DB'),
  )
  .chain(([names, engineName]) =>
    fc.tuple(...names.map(arbTable)).chain((tables) =>
      fc
        .tuple(fc.constantFrom<'name' | 'index' | 'omitted'>('name', 'index', 'omitted'), fc.nat())
        .map(([kind, n]): Scenario => {
          const selectedIndex = kind === 'omitted' ? 0 : n % tables.length;
          const selector =
            kind === 'omitted'
              ? undefined
              : kind === 'index'
                ? selectedIndex
                : (tables[selectedIndex]?.name ?? '');
          return { engineName, tables, selector, selectedIndex };
        }),
    ),
  );

function exhumationOf(tables: readonly AccessTable[]): AccessExhumation {
  const database: AccessDatabase = {
    version: { formatByte: 0x01, subVersionByte: 0, engine: 'JET4' },
    pageSize: 4096,
    encoding: { codepage: null, textEncoding: 'UCS2' },
    encrypted: false,
    tables: [...tables],
    skippedObjects: [],
  };
  return {
    ok: true,
    database,
    fileReport: {
      schemaVersion: 2,
      statement: 'Fixture statement.',
      outcome: 'RECOVERED',
      source: {
        format: 'ACCESS',
        engine: 'JET4',
        formatByte: '01',
        pageSize: 4096,
        encrypted: false,
        input: { byteLength: 64, sha256: null },
      },
      encoding: { codepage: null, textEncoding: 'UCS2' },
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
        errorCount: 0,
        warningCount: 0,
      },
    },
    // The preview path does not read per-table reports.
    tableReports: [],
  };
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
  it('previews the selected table only, within 50 rows and 1 MiB', async () => {
    await fc.assert(
      fc.asyncProperty(arbScenario, async (scenario) => {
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
        expect(parsed.naming).toStrictEqual(slugifyTableNames(scenario.tables.map((t) => t.name)));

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
      { numRuns: 100 },
    );
  });
});
