import type { AccessDatabase, AccessExhumation, AccessTable, DbfValue } from '@exhumed/core';
import * as fc from 'fast-check';

// Shared generator for the `exhume_access` preview tests: Property 14 and the response size
// bound tests. Moved out of exhume-access-preview.property.test.ts without changing how values
// are generated, so recorded fast-check seeds replay the same scenarios.

export const ROOT = '/root';
export const FILE = `${ROOT}/client.mdb`;
const ENGINE_NAME_OFFSET = 4;

/** Access-shaped bytes: "Standard Jet DB" or "Standard ACE DB" at bytes 4 to 18. */
export function accessBytes(engineName: string): Uint8Array {
  const bytes = new Uint8Array(64);
  for (let i = 0; i < engineName.length; i++) {
    bytes[ENGINE_NAME_OFFSET + i] = engineName.charCodeAt(i);
  }
  return bytes;
}

export interface Scenario {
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

export const arbScenario: fc.Arbitrary<Scenario> = fc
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

export function exhumationOf(tables: readonly AccessTable[]): AccessExhumation {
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
