import type {
  AccessExhumation,
  AccessTable,
  DbfTable,
  DbfValue,
  Exhumation,
  Report,
} from '@exhumed/core';
import {
  exhumeDbf,
  renderAccessFileReportOutput,
  renderReportText,
  slugifyTableNames,
} from '@exhumed/core';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import * as fc from 'fast-check';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { tableToCsv } from '../src/csv.js';
import {
  buildTablePreview,
  DEFAULT_PREVIEW_BYTE_LIMIT,
  encodePreviewValue,
} from '../src/preview.js';
import type { PreviewSource } from '../src/preview.js';
import { ExhumeAccessOutputSchema, ExhumeOutputSchema } from '../src/schemas.js';
import type { ExhumeAccessOutput, ExhumeOutput } from '../src/schemas.js';
import { handleExhume, NOTE_TEXTS } from '../src/tools/exhume.js';
import { ACCESS_NOTE_TEXTS, handleExhumeAccess } from '../src/tools/exhume-access.js';
import { accessBytes, exhumationOf, FILE, ROOT, type Scenario } from './access-preview-scenario.js';
import { arbDbfFixture, buildDbf, damage, SMALL_SPEC } from './dbf-fixtures.js';
import { createFakeDeps } from './fake-deps.js';
import {
  halvingSequence,
  legacyAccessBase,
  legacyDbfBase,
  legacyRowCount,
  requestedRows,
} from './preview-budget-legacy.js';

// Feature: mcp-preview-size-bound, Property 2: Preservation - responses within the cap are unchanged
// **Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8**
//
// Written against the unfixed handlers and expected to pass there. The inputs are restricted to
// those where the bug condition is false: a case is discarded when the response rebuilt from the
// legacy row count (preview-budget-legacy.ts) is itself above the cap. Core is replaced through
// the same vi.mock seam as response-size-bound.property.test.ts.
//
// Text sizes stay small: ordinary text, plus plain (unescaped) long text of at most a few
// megabytes per preview, so a run of 100 cases stays well under a minute.

const core = vi.hoisted(() => ({
  access: undefined as unknown,
  dbf: undefined as unknown,
}));

vi.mock('@exhumed/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@exhumed/core')>();
  return {
    ...actual,
    exhumeAccess: (): unknown => core.access,
    exhumeDbf: (...args: Parameters<typeof actual.exhumeDbf>): unknown =>
      core.dbf ?? actual.exhumeDbf(...args),
  };
});

const LIMIT = DEFAULT_PREVIEW_BYTE_LIMIT;
const HALF = Math.floor(LIMIT / 2);
const TIMEOUT = 120_000;
const NUM_RUNS = 100;
const DBF_FILE = `${ROOT}/t.dbf`;
const SIDECAR = `${ROOT}/t.dbt`;
const EXPLICIT_MEMO = `${ROOT}/m.dbt`;
const OUT_DIR = `${ROOT}/out`;
const OUT_FILE = `${OUT_DIR}/table.csv`;

const utf8 = new TextEncoder();
const responseBytes = (value: unknown): number => utf8.encode(JSON.stringify(value)).length;

const baseReport: Report = exhumeDbf(buildDbf(SMALL_SPEC).dbf).report;
const smallDbfBytes = buildDbf(SMALL_SPEC).dbf;

beforeEach(() => {
  core.access = undefined;
  core.dbf = undefined;
});

// ---------------------------------------------------------------------------------------------
// Result helpers
// ---------------------------------------------------------------------------------------------

function toResult(output: ExhumeOutput | ExhumeAccessOutput): CallToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(output) }],
    structuredContent: output,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function previewOf(result: CallToolResult): { includedRows: number; rows: unknown } {
  const preview = isRecord(result.structuredContent) ? result.structuredContent['preview'] : null;
  if (!isRecord(preview) || typeof preview['includedRows'] !== 'number') {
    throw new Error('the response holds no preview');
  }
  return { includedRows: preview['includedRows'], rows: preview['rows'] };
}

// ---------------------------------------------------------------------------------------------
// Generators: ordinary values, and plain long text
// ---------------------------------------------------------------------------------------------

type ColumnType = AccessTable['columns'][number]['type'];

interface Shape {
  readonly types: readonly ColumnType[];
  readonly rows: DbfValue[][];
}

const arbColumnType = fc.constantFrom<ColumnType>(
  'string',
  'number',
  'boolean',
  'date',
  'memo',
  'integer',
  'binary',
  'unknown',
);

const arbShortText: fc.Arbitrary<string> = fc.oneof(
  { weight: 12, arbitrary: fc.string({ maxLength: 24 }) },
  {
    weight: 2,
    arbitrary: fc.constantFrom('', '\u0000', '"quoted"', 'caf\u00e9', 'a\\b', '\u202e'),
  },
);

/** Plain text with no characters that need a JSON escape: 200 to 1,500 characters. */
const arbPlainCell: fc.Arbitrary<string> = fc
  .tuple(fc.constantFrom('x', '\u00e9', '\u20ac'), fc.integer({ min: 200, max: 1_500 }))
  .map(([unit, count]) => unit.repeat(count));

const arbOrdinaryValue: fc.Arbitrary<DbfValue> = fc.oneof(
  { weight: 1, arbitrary: fc.constant(null) },
  { weight: 4, arbitrary: arbShortText },
  { weight: 1, arbitrary: arbPlainCell },
  { weight: 1, arbitrary: fc.double({ noNaN: true, noDefaultInfinity: true }) },
  { weight: 1, arbitrary: fc.integer() },
  { weight: 1, arbitrary: fc.boolean() },
  { weight: 1, arbitrary: fc.uint8Array({ maxLength: 16 }) },
);

const arbRowCount: fc.Arbitrary<number> = fc.oneof(
  fc.integer({ min: 0, max: 6 }),
  fc.integer({ min: 45, max: 55 }),
  fc.integer({ min: 56, max: 130 }),
);

/** Ordinary tables: short text, numbers, booleans, bytes, a few plain cells of moderate length. */
const arbOrdinaryShape: fc.Arbitrary<Shape> = fc
  .tuple(fc.array(arbColumnType, { minLength: 1, maxLength: 4 }), arbRowCount)
  .chain(([types, rowCount]) =>
    fc
      .array(fc.array(arbOrdinaryValue, { minLength: types.length, maxLength: types.length }), {
        minLength: rowCount,
        maxLength: rowCount,
      })
      .map((rows): Shape => ({ types, rows })),
  );

/**
 * Tables whose requested rows hold plain long text sized to 1.05 to 3.5 times half of the cap, so
 * the legacy budget reduces the preview. At least 6 rows, so the halving sequence has steps.
 */
const arbLongShape: fc.Arbitrary<Shape> = fc
  .tuple(
    fc.integer({ min: 1, max: 3 }),
    fc.integer({ min: 6, max: 80 }),
    fc.integer({ min: 105, max: 350 }),
    fc.constantFrom(
      { unit: 'x', bytes: 1 },
      { unit: '\u00e9', bytes: 2 },
      { unit: '\u20ac', bytes: 3 },
    ),
  )
  .map(([columnCount, rowCount, percent, text]): Shape => {
    const requested = Math.min(50, rowCount);
    const perCell = Math.ceil((HALF * percent) / 100 / (requested * columnCount * text.bytes));
    const cell = text.unit.repeat(perCell);
    return {
      types: Array.from({ length: columnCount }, () => 'string' as const),
      rows: Array.from({ length: rowCount }, () =>
        Array.from({ length: columnCount }, (): DbfValue => cell),
      ),
    };
  });

const arbTableName: fc.Arbitrary<string> = fc.oneof(
  fc.stringMatching(/^[A-Za-z][A-Za-z0-9 _]{0,15}$/),
  fc.string({ minLength: 1, maxLength: 12 }),
);

const arbMaxRows: fc.Arbitrary<number | undefined> = fc.oneof(
  fc.constant(undefined),
  fc.integer({ min: 0, max: 80 }),
  fc.constantFrom(0, 1, 2, 50, 51),
);

// ---------------------------------------------------------------------------------------------
// Access
// ---------------------------------------------------------------------------------------------

function accessTableOf(name: string, shape: Shape): AccessTable {
  return {
    name,
    tableDefPage: 2,
    columns: shape.types.map((type, index) => ({
      index,
      name: `${name}.c${String(index)}`,
      sourceType: 0x0a,
      type,
      length: 0,
      decimals: 0,
      nullable: true,
    })),
    rows: shape.rows.map((values) => ({ deleted: false, values })),
    header: {
      declared: { recordCount: shape.rows.length },
      computed: { recordCount: shape.rows.length },
    },
    diagnostics: [],
  };
}

/** One to four tables; the selected one takes its shape from `arbSelected`, the rest are ordinary. */
function arbAccessScenario(arbSelected: fc.Arbitrary<Shape>): fc.Arbitrary<Scenario> {
  return fc
    .tuple(
      fc.uniqueArray(arbTableName, { minLength: 1, maxLength: 4 }),
      fc.constantFrom('Standard Jet DB', 'Standard ACE DB'),
      fc.constantFrom<'name' | 'index' | 'omitted'>('name', 'index', 'omitted'),
      fc.nat(),
    )
    .chain(([names, engineName, kind, n]) =>
      fc
        .tuple(
          arbSelected,
          fc.array(arbOrdinaryShape, { minLength: names.length, maxLength: names.length }),
        )
        .map(([selectedShape, others]): Scenario => {
          const selectedIndex = kind === 'omitted' ? 0 : n % names.length;
          const tables = names.map((name, i) =>
            accessTableOf(name, i === selectedIndex ? selectedShape : (others[i] ?? selectedShape)),
          );
          const selector =
            kind === 'omitted'
              ? undefined
              : kind === 'index'
                ? selectedIndex
                : names[selectedIndex];
          return { engineName, tables, selector, selectedIndex };
        }),
    );
}

function rebuildAccess(
  exhumation: AccessExhumation,
  table: AccessTable,
  rows: number,
): CallToolResult {
  const base = legacyAccessBase(exhumation);
  const preview = buildTablePreview(table, rows, Number.POSITIVE_INFINITY);
  const notes: string[] = [];
  if (preview.includedRows < Math.min(50, preview.totalRows)) {
    notes.push(ACCESS_NOTE_TEXTS.previewReduced(preview.includedRows));
  }
  if (preview.rowsOmitted) {
    notes.push(ACCESS_NOTE_TEXTS.rowsOmitted(preview.includedRows, preview.totalRows));
  }
  return toResult({ ...base, notes, preview });
}

interface PreviewRun {
  readonly result: CallToolResult;
  readonly legacy: number;
  readonly first: number;
  readonly rebuild: (rows: number) => CallToolResult;
  readonly source: PreviewSource;
  readonly writes: number;
}

async function runAccessPreview(scenario: Scenario): Promise<PreviewRun> {
  const exhumation = exhumationOf(scenario.tables);
  core.access = exhumation;
  const table = scenario.tables[scenario.selectedIndex];
  if (table === undefined) throw new Error('scenario selects no table');
  const legacy = legacyRowCount(table, 50, legacyAccessBase(exhumation));
  const rebuild = (rows: number): CallToolResult => rebuildAccess(exhumation, table, rows);
  // Outside the bug condition: the unfixed response is within the cap.
  fc.pre(responseBytes(rebuild(legacy)) <= LIMIT);

  const fake = createFakeDeps({ [FILE]: accessBytes(scenario.engineName) }, { allowedRoot: ROOT });
  const result = await handleExhumeAccess(fake.deps, {
    path: FILE,
    ...(scenario.selector !== undefined ? { table: scenario.selector } : {}),
  });
  return {
    result,
    legacy,
    first: Math.min(50, table.rows.length),
    rebuild,
    source: table,
    writes: fake.writes.length,
  };
}

// ---------------------------------------------------------------------------------------------
// DBF
// ---------------------------------------------------------------------------------------------

type Sidecar = 'none' | 'lookup' | 'explicit' | 'unreadable';

interface DbfCase {
  readonly bytes: Uint8Array;
  readonly memo: Uint8Array | undefined;
  readonly sidecar: Sidecar;
  readonly maxRows: number | undefined;
  /** A table handed to the handler in place of what Core would parse. */
  readonly override: Exhumation | undefined;
  readonly outputPath: boolean;
}

function dbfTableOf(shape: Shape): DbfTable {
  return {
    version: { byte: 0x03, family: 'DBASE_III' },
    header: {
      declared: { recordCount: shape.rows.length, headerLength: 0, recordLength: 0 },
      computed: { recordCount: shape.rows.length, headerLength: 0, recordLength: 0 },
      languageDriver: 0,
      codepage: 'CP1252',
    },
    columns: shape.types.map((_, index) => ({
      index,
      name: `C${String(index)}`,
      sourceType: 'C',
      type: 'string' as const,
      length: 0,
      decimals: 0,
      nullable: false,
    })),
    rows: shape.rows.map((values) => ({ deleted: false, values: [...values] })),
  };
}

const arbSidecar = fc.constantFrom<Sidecar>('none', 'lookup', 'explicit', 'unreadable');

const arbSyntheticDbf = (arbShape: fc.Arbitrary<Shape>): fc.Arbitrary<DbfCase> =>
  fc.tuple(arbShape, arbMaxRows, arbSidecar).map(([shape, maxRows, sidecar]): DbfCase => ({
    bytes: smallDbfBytes,
    memo: undefined,
    sidecar,
    maxRows,
    override: { ok: true, table: dbfTableOf(shape), report: baseReport },
    outputPath: false,
  }));

const arbFixtureDbf: fc.Arbitrary<DbfCase> = fc
  .tuple(arbDbfFixture, arbMaxRows, arbSidecar)
  .map(([fx, maxRows, sidecar]): DbfCase => ({
    bytes: fx.dbf,
    memo: fx.memo,
    sidecar,
    maxRows,
    override: undefined,
    outputPath: false,
  }));

/** Valid, truncated and damaged fixtures, so both `ok` values occur. */
const arbAnyFixtureDbf: fc.Arbitrary<DbfCase> = fc
  .tuple(arbDbfFixture, fc.option(fc.nat(), { nil: undefined }), arbSidecar, fc.boolean())
  .map(([fx, cut, sidecar, outputPath]): DbfCase => ({
    bytes: cut === undefined ? fx.dbf : damage(fx.dbf, cut % (fx.dbf.length + 1)),
    memo: fx.memo,
    sidecar,
    maxRows: undefined,
    override: undefined,
    outputPath,
  }));

interface DbfRun {
  readonly result: CallToolResult;
  readonly exhumation: Exhumation;
  readonly memoNotes: string[];
  readonly writes: { path: string; data: Uint8Array }[];
}

async function runDbf(c: DbfCase): Promise<DbfRun> {
  core.dbf = c.override;
  const stray = c.memo ?? new Uint8Array(512);
  const files: Record<string, Uint8Array> = { [DBF_FILE]: c.bytes };
  if (c.sidecar === 'lookup' || c.sidecar === 'unreadable') files[SIDECAR] = stray;
  if (c.sidecar === 'explicit') files[EXPLICIT_MEMO] = stray;
  const fake = createFakeDeps(files, {
    allowedRoot: ROOT,
    directories: [OUT_DIR],
    failRead: (path) => c.sidecar === 'unreadable' && path === SIDECAR,
  });
  const memoBytes = c.sidecar === 'lookup' || c.sidecar === 'explicit' ? stray : undefined;
  const exhumation = c.override ?? exhumeDbf(c.bytes, memoBytes);
  const memoNotes = c.sidecar === 'unreadable' ? [NOTE_TEXTS.sidecarUnreadable(SIDECAR)] : [];

  const result = await handleExhume(fake.deps, {
    dbfPath: DBF_FILE,
    ...(c.maxRows !== undefined ? { maxRows: c.maxRows } : {}),
    ...(c.sidecar === 'explicit' ? { memoPath: EXPLICIT_MEMO } : {}),
    ...(c.outputPath ? { outputPath: OUT_FILE } : {}),
  });
  return { result, exhumation, memoNotes, writes: [...fake.writes] };
}

function rebuildDbf(
  exhumation: Exhumation & { ok: true },
  memoNotes: readonly string[],
  maxRows: number | undefined,
  rows: number,
): CallToolResult {
  const base = legacyDbfBase(exhumation, memoNotes);
  const preview = buildTablePreview(exhumation.table, rows, Number.POSITIVE_INFINITY);
  const notes = [...memoNotes];
  if (preview.includedRows < Math.min(requestedRows(maxRows), preview.totalRows)) {
    notes.push(NOTE_TEXTS.previewReduced(preview.includedRows));
  }
  if (preview.rowsOmitted) {
    notes.push(NOTE_TEXTS.rowsOmitted(preview.includedRows, preview.totalRows));
  }
  return toResult({ ...base, notes, preview });
}

async function runDbfPreview(c: DbfCase): Promise<PreviewRun> {
  const run = await runDbf(c);
  const { exhumation } = run;
  if (!exhumation.ok) throw new Error('a preview case must parse');
  const legacy = legacyRowCount(
    exhumation.table,
    c.maxRows,
    legacyDbfBase(exhumation, run.memoNotes),
  );
  const rebuild = (rows: number): CallToolResult =>
    rebuildDbf(exhumation, run.memoNotes, c.maxRows, rows);
  fc.pre(responseBytes(rebuild(legacy)) <= LIMIT);
  return {
    result: run.result,
    legacy,
    first: Math.min(requestedRows(c.maxRows), exhumation.table.rows.length),
    rebuild,
    source: exhumation.table,
    writes: run.writes.length,
  };
}

// ---------------------------------------------------------------------------------------------
// Assertions
// ---------------------------------------------------------------------------------------------

/** Property 2, first branch: the legacy count is what was requested, so nothing changes. */
function assertUnchanged(run: PreviewRun, schema: 'access' | 'dbf'): void {
  expect(run.legacy).toBe(run.first);
  expect(run.result).toStrictEqual(run.rebuild(run.legacy));
  expect(run.writes).toBe(0);
  validate(run.result, schema);
}

/** Property 2, second branch: the legacy count is smaller, so the count may only grow. */
function assertNotFewerRows(run: PreviewRun, schema: 'access' | 'dbf'): void {
  expect(run.legacy).toBeLessThan(run.first);
  const { includedRows, rows } = previewOf(run.result);
  expect(includedRows).toBeGreaterThanOrEqual(run.legacy);
  expect(halvingSequence(run.first)).toContain(includedRows);
  expect(rows).toStrictEqual(
    run.source.rows.slice(0, includedRows).map((row) => row.values.map(encodePreviewValue)),
  );
  expect(responseBytes(run.result)).toBeLessThanOrEqual(LIMIT);
  // Notes, counts and text block as the current code states them for the count it holds.
  expect(run.result).toStrictEqual(run.rebuild(includedRows));
  validate(run.result, schema);
}

function validate(result: CallToolResult, schema: 'access' | 'dbf'): void {
  const received: unknown = JSON.parse(JSON.stringify(result.structuredContent));
  const parsed =
    schema === 'dbf'
      ? ExhumeOutputSchema.safeParse(received)
      : ExhumeAccessOutputSchema.safeParse(received);
  expect(parsed.success).toBe(true);
}

// ---------------------------------------------------------------------------------------------
// Property: legacy count equals the requested count, nothing changes
// ---------------------------------------------------------------------------------------------

describe('Preservation: previews the current budget keeps whole are unchanged', () => {
  it(
    'exhume_access returns the response rebuilt from the legacy row count',
    { timeout: TIMEOUT },
    async () => {
      await fc.assert(
        fc.asyncProperty(arbAccessScenario(arbOrdinaryShape), async (scenario) => {
          const run = await runAccessPreview(scenario);
          fc.pre(run.legacy === run.first);
          assertUnchanged(run, 'access');
        }),
        { numRuns: NUM_RUNS },
      );
    },
  );

  it(
    'exhume_dbf returns the response rebuilt from the legacy row count, for parsed tables and memo sidecars',
    { timeout: TIMEOUT },
    async () => {
      await fc.assert(
        fc.asyncProperty(fc.oneof(arbFixtureDbf, arbSyntheticDbf(arbOrdinaryShape)), async (c) => {
          const run = await runDbfPreview(c);
          fc.pre(run.legacy === run.first);
          assertUnchanged(run, 'dbf');
        }),
        { numRuns: NUM_RUNS },
      );
    },
  );
});

// ---------------------------------------------------------------------------------------------
// Property: legacy count is smaller, the count may only grow within the halving sequence
// ---------------------------------------------------------------------------------------------

describe('Preservation: previews the current budget reduces keep a prefix from the halving sequence', () => {
  it('exhume_access keeps at least the legacy row count', { timeout: TIMEOUT }, async () => {
    await fc.assert(
      fc.asyncProperty(arbAccessScenario(arbLongShape), async (scenario) => {
        const run = await runAccessPreview(scenario);
        fc.pre(run.legacy < run.first);
        assertNotFewerRows(run, 'access');
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('exhume_dbf keeps at least the legacy row count', { timeout: TIMEOUT }, async () => {
    await fc.assert(
      fc.asyncProperty(arbSyntheticDbf(arbLongShape), async (c) => {
        const run = await runDbfPreview(c);
        fc.pre(run.legacy < run.first);
        assertNotFewerRows(run, 'dbf');
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

// ---------------------------------------------------------------------------------------------
// Property: responses without a preview, within the cap, and their writes are unchanged
// ---------------------------------------------------------------------------------------------

/** A few diagnostics with short text: the report stays far below the cap. */
function diagnostics(count: number, messageLength: number): Report['diagnostics'] {
  return Array.from({ length: count }, (_, i) => ({
    code: 'DBF_FIXTURE_NOTICE',
    registered: false,
    severity: 'warning' as const,
    buffer: 'dbf' as const,
    offset: i,
    record: null,
    message: `Fixture diagnostic ${String(i)}: ${'x'.repeat(messageLength)}`,
    expected: 'A well-formed record.',
    found: 'A fixture record.',
  }));
}

const arbDiagnostics = fc
  .tuple(fc.integer({ min: 0, max: 20 }), fc.integer({ min: 0, max: 200 }))
  .map(([count, length]) => diagnostics(count, length));

type AccessPath = 'write' | 'unreadable' | 'noTable';

async function checkAccessUnpreviewed(
  path: AccessPath,
  scenario: Scenario,
  reportDiagnostics: Report['diagnostics'],
): Promise<void> {
  const tables = path === 'noTable' ? [] : scenario.tables;
  const readable = exhumationOf(tables);
  const fileReport = {
    ...readable.fileReport,
    diagnostics: reportDiagnostics,
    ...(path === 'unreadable' ? { outcome: 'UNREADABLE' as const } : {}),
  };
  const exhumation: AccessExhumation =
    path === 'unreadable'
      ? { ok: false, database: null, fileReport, tableReports: [] }
      : readable.ok
        ? {
            ok: true,
            database: readable.database,
            fileReport,
            tableReports: tables.map(() => baseReport),
          }
        : readable;
  core.access = exhumation;

  const fake = createFakeDeps(
    { [FILE]: accessBytes(scenario.engineName) },
    { allowedRoot: ROOT, directories: [OUT_DIR] },
  );
  const selectorGiven = path === 'write' && scenario.selector !== undefined;
  const result = await handleExhumeAccess(fake.deps, {
    path: FILE,
    ...(path === 'write' ? { outputDir: OUT_DIR } : {}),
    ...(selectorGiven && scenario.selector !== undefined ? { table: scenario.selector } : {}),
  });

  const base = legacyAccessBase(exhumation);
  if (path !== 'write') {
    expect(result).toStrictEqual(
      toResult({ ...base, notes: [ACCESS_NOTE_TEXTS.noTableRecovered] }),
    );
    expect(fake.writes).toStrictEqual([]);
    expect(
      ExhumeAccessOutputSchema.safeParse(JSON.parse(JSON.stringify(result.structuredContent)))
        .success,
    ).toBe(true);
    return;
  }

  const naming = base.naming;
  const output = renderAccessFileReportOutput(
    exhumation.fileReport,
    naming,
    naming.map((entry) => `client.${entry.slug}.csv`),
  );
  const planned: { path: string; data: Uint8Array }[] = [
    { path: `${OUT_DIR}/client.report.json`, data: utf8.encode(output.json) },
    { path: `${OUT_DIR}/client.report.txt`, data: utf8.encode(output.text) },
  ];
  tables.forEach((table, i) => {
    const entry = naming[i];
    if (entry === undefined) throw new Error('naming is shorter than the table list');
    planned.push(
      {
        path: `${OUT_DIR}/client.${entry.slug}.report.json`,
        data: utf8.encode(JSON.stringify(baseReport)),
      },
      {
        path: `${OUT_DIR}/client.${entry.slug}.report.txt`,
        data: utf8.encode(renderReportText(baseReport)),
      },
      { path: `${OUT_DIR}/client.${entry.slug}.csv`, data: utf8.encode(tableToCsv(table)) },
    );
  });
  expect(fake.writes).toStrictEqual(planned);
  expect(result).toStrictEqual(
    toResult({
      ...base,
      notes: selectorGiven ? [ACCESS_NOTE_TEXTS.tableSelectorIgnored] : [],
      writtenFiles: {
        count: planned.length,
        bytes: planned.reduce((sum, file) => sum + file.data.length, 0),
      },
    }),
  );
  expect(responseBytes(result)).toBeLessThanOrEqual(LIMIT);
}

describe('Preservation: responses without a preview, within the cap, are unchanged', () => {
  for (const path of ['write', 'unreadable', 'noTable'] as const) {
    it(
      `exhume_access, ${path} path, response and written files`,
      { timeout: TIMEOUT },
      async () => {
        await fc.assert(
          fc.asyncProperty(
            arbAccessScenario(arbOrdinaryShape),
            arbDiagnostics,
            (scenario, reportDiagnostics) =>
              checkAccessUnpreviewed(path, scenario, reportDiagnostics),
          ),
          { numRuns: NUM_RUNS },
        );
      },
    );
  }

  it(
    'exhume_dbf: outputPath write, unreadable file, and unreadable file with outputPath',
    { timeout: TIMEOUT },
    async () => {
      await fc.assert(
        fc.asyncProperty(arbAnyFixtureDbf, async (c) => {
          const { result, exhumation, memoNotes, writes } = await runDbf(c);
          const base = legacyDbfBase(exhumation, memoNotes);

          if (!exhumation.ok) {
            const notes = c.outputPath ? [...memoNotes, NOTE_TEXTS.noFileWritten] : memoNotes;
            expect(result).toStrictEqual(toResult({ ...base, notes }));
            expect(writes).toStrictEqual([]);
          } else if (c.outputPath) {
            const data = utf8.encode(tableToCsv(exhumation.table));
            expect(writes).toStrictEqual([{ path: OUT_FILE, data }]);
            expect(result).toStrictEqual(
              toResult({ ...base, writtenFile: { path: OUT_FILE, bytes: data.length } }),
            );
          } else {
            // A preview response: the table here is small, so every row is kept.
            const legacy = legacyRowCount(exhumation.table, undefined, base);
            const rebuilt = rebuildDbf(exhumation, memoNotes, undefined, legacy);
            fc.pre(responseBytes(rebuilt) <= LIMIT);
            expect(result).toStrictEqual(rebuilt);
            expect(writes).toStrictEqual([]);
          }
          expect(responseBytes(result)).toBeLessThanOrEqual(LIMIT);
          expect(
            ExhumeOutputSchema.safeParse(JSON.parse(JSON.stringify(result.structuredContent)))
              .success,
          ).toBe(true);
        }),
        { numRuns: NUM_RUNS },
      );
    },
  );
});
