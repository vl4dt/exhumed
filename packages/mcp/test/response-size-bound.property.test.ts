import type {
  AccessExhumation,
  AccessFileReport,
  AccessTable,
  DbfTable,
  DbfValue,
  Exhumation,
  Report,
} from '@exhumed/core';
import { exhumeDbf, slugifyTableNames } from '@exhumed/core';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import * as fc from 'fast-check';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as errors from '../src/errors.js';
import { DEFAULT_PREVIEW_BYTE_LIMIT, encodePreviewValue } from '../src/preview.js';
import { ExhumeAccessOutputSchema, ExhumeOutputSchema } from '../src/schemas.js';
import { handleExhume, NOTE_TEXTS } from '../src/tools/exhume.js';
import { ACCESS_NOTE_TEXTS, handleExhumeAccess } from '../src/tools/exhume-access.js';
import {
  accessBytes,
  arbScenario,
  exhumationOf,
  FILE,
  ROOT,
  type Scenario,
} from './access-preview-scenario.js';
import {
  ACCESS_MINIMAL_CASES,
  DBF_MINIMAL_CASES,
  RECORDED_SEEDS,
  type TableSpec,
} from './corpus/preview-size-bound.js';
import { buildDbf, SMALL_SPEC } from './dbf-fixtures.js';
import { createFakeDeps } from './fake-deps.js';

// Feature: mcp-preview-size-bound, Property 1: Bug Condition - exhume responses fit the 1 MiB cap
// **Validates: Requirements 1.1, 1.2, 1.3, 1.4, 1.5, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7**
//
// Core is replaced through the vi.mock seam the other exhume tests use. The assertion is
// Property 1 from design.md: Response_Size, the UTF-8 length of JSON.stringify of the whole
// CallToolResult, is at most 1,048,576 bytes; or the result is the responseTooLarge Tool_Error,
// which is accepted only when the report content alone exceeds the cap and nothing was written.
// Until responseTooLargeError exists, no Tool_Error is accepted and the response must fit.
//
// Generative cases use endOnFailure: shrinking on unfixed code serializes about 1 MiB per step.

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
const TIMEOUT = 300_000;
const GENERATIVE_RUNS = 50;
const DBF_FILE = `${ROOT}/t.dbf`;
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
// Property 1 checker
// ---------------------------------------------------------------------------------------------

interface PreviewExpectation {
  readonly rows: readonly (readonly DbfValue[])[];
  /** The requested row count: min(50, maxRows). */
  readonly requested: number;
  readonly reducedNote: (included: number) => string;
  readonly omittedNote: (included: number, total: number) => string;
  readonly schema: 'access' | 'dbf';
}

interface Expectation {
  /** The supplied path the Tool_Error carries. */
  readonly path: string;
  /** Report content alone, as the response would carry it; used to justify a Tool_Error. */
  readonly reportContent: unknown;
  readonly writes: number;
  readonly preview: PreviewExpectation | null;
}

/** responseTooLargeError(path) once it exists; undefined before the fix. */
function tooLargeError(path: string): CallToolResult | undefined {
  const builder = (errors as Record<string, unknown>)['responseTooLargeError'];
  return typeof builder === 'function' ? (builder(path) as CallToolResult) : undefined;
}

function reportOnlyResponse(reportContent: unknown): CallToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(reportContent) }],
    structuredContent: { reportContent },
  };
}

function halvingSequence(first: number): number[] {
  const out = [first];
  for (let n = Math.floor(first / 2); n > 0; n = Math.floor(n / 2)) out.push(n);
  if (first > 0) out.push(0);
  return out;
}

function assertProperty1(result: CallToolResult, expected: Expectation): void {
  if (result.isError === true) {
    const error = tooLargeError(expected.path);
    expect(error, 'a Tool_Error is accepted only as responseTooLargeError').toBeDefined();
    expect(result).toStrictEqual(error);
    expect(responseBytes(reportOnlyResponse(expected.reportContent))).toBeGreaterThan(LIMIT);
    expect(expected.writes).toBe(0);
    return;
  }

  expect(
    responseBytes(result),
    `Response_Size; structuredContent ${String(responseBytes(result.structuredContent))} bytes, text block ${String(responseBytes(result.content))} bytes`,
  ).toBeLessThanOrEqual(LIMIT);

  const content = result.content[0];
  expect(result.content).toHaveLength(1);
  expect(content?.type).toBe('text');
  expect(content !== undefined && 'text' in content ? content.text : undefined).toBe(
    JSON.stringify(result.structuredContent),
  );

  const received: unknown = JSON.parse(JSON.stringify(result.structuredContent));
  const parsed =
    expected.preview?.schema === 'dbf'
      ? ExhumeOutputSchema.parse(received)
      : ExhumeAccessOutputSchema.parse(received);
  const spec = expected.preview;
  if (spec === null) return;

  const preview = parsed.preview;
  expect(preview).not.toBeNull();
  if (preview === null) return;

  const total = spec.rows.length;
  const first = Math.min(spec.requested, total);
  expect(halvingSequence(first)).toContain(preview.includedRows);
  expect(preview.totalRows).toBe(total);
  expect(preview.includedRows).toBe(preview.rows.length);
  expect(preview.rowsOmitted).toBe(preview.rows.length < total);
  expect(preview.rows).toStrictEqual(
    spec.rows
      .slice(0, preview.rows.length)
      .map((values) => JSON.parse(JSON.stringify(values.map(encodePreviewValue))) as unknown),
  );
  if (preview.includedRows < first) {
    expect(parsed.notes).toContain(spec.reducedNote(preview.includedRows));
  }
  if (preview.rowsOmitted) {
    expect(parsed.notes).toContain(spec.omittedNote(preview.includedRows, total));
  }
}

// ---------------------------------------------------------------------------------------------
// Drivers
// ---------------------------------------------------------------------------------------------

const accessPreviewExpectation = (rows: AccessTable['rows']): PreviewExpectation => ({
  rows: rows.map((r) => r.values),
  requested: 50,
  reducedNote: ACCESS_NOTE_TEXTS.previewReduced,
  omittedNote: ACCESS_NOTE_TEXTS.rowsOmitted,
  schema: 'access',
});

async function runAccessPreview(scenario: Scenario): Promise<void> {
  const exhumation = exhumationOf(scenario.tables);
  core.access = exhumation;
  const fake = createFakeDeps({ [FILE]: accessBytes(scenario.engineName) }, { allowedRoot: ROOT });
  const result = await handleExhumeAccess(fake.deps, {
    path: FILE,
    ...(scenario.selector !== undefined ? { table: scenario.selector } : {}),
  });
  const selected = scenario.tables[scenario.selectedIndex];
  if (selected === undefined) throw new Error('scenario selects no table');
  assertProperty1(result, {
    path: FILE,
    reportContent: {
      fileReport: exhumation.fileReport,
      naming: slugifyTableNames(scenario.tables.map((t) => t.name)),
    },
    writes: fake.writes.length,
    preview: accessPreviewExpectation(selected.rows),
  });
}

function dbfTableOf(rows: readonly (readonly DbfValue[])[], columnCount: number): DbfTable {
  return {
    version: { byte: 0x03, family: 'DBASE_III' },
    header: {
      declared: { recordCount: rows.length, headerLength: 0, recordLength: 0 },
      computed: { recordCount: rows.length, headerLength: 0, recordLength: 0 },
      languageDriver: 0,
      codepage: 'CP1252',
    },
    columns: Array.from({ length: columnCount }, (_, index) => ({
      index,
      name: `C${String(index)}`,
      sourceType: 'C',
      type: 'string' as const,
      length: 0,
      decimals: 0,
      nullable: false,
    })),
    rows: rows.map((values) => ({ deleted: false, values: [...values] })),
  };
}

async function runDbfPreview(
  rows: readonly (readonly DbfValue[])[],
  columnCount: number,
  maxRows: number | undefined,
): Promise<void> {
  const exhumation: Exhumation = {
    ok: true,
    table: dbfTableOf(rows, columnCount),
    report: baseReport,
  };
  core.dbf = exhumation;
  const fake = createFakeDeps({ [DBF_FILE]: smallDbfBytes }, { allowedRoot: ROOT });
  const result = await handleExhume(fake.deps, {
    dbfPath: DBF_FILE,
    ...(maxRows !== undefined ? { maxRows } : {}),
  });
  assertProperty1(result, {
    path: DBF_FILE,
    reportContent: { report: baseReport },
    writes: fake.writes.length,
    preview: {
      rows,
      requested: Math.min(50, maxRows ?? 50),
      reducedNote: NOTE_TEXTS.previewReduced,
      omittedNote: NOTE_TEXTS.rowsOmitted,
      schema: 'dbf',
    },
  });
}

// ---------------------------------------------------------------------------------------------
// Descriptors from the corpus
// ---------------------------------------------------------------------------------------------

function rowsOfSpec(spec: TableSpec): DbfValue[][] {
  const rows: DbfValue[][] = Array.from({ length: spec.rows }, () =>
    spec.columnTypes.map((): DbfValue => null),
  );
  for (const cell of spec.cells) {
    const row = rows[cell.row];
    if (row !== undefined) row[cell.col] = cell.unit.repeat(cell.repeat);
  }
  return rows;
}

function accessTableOfSpec(spec: TableSpec, name: string): AccessTable {
  const rows = rowsOfSpec(spec);
  return {
    name,
    tableDefPage: 2,
    columns: spec.columnTypes.map((type, index) => ({
      index,
      name: `${name}.c${String(index)}`,
      sourceType: 0x0a,
      type,
      length: 0,
      decimals: 0,
      nullable: true,
    })),
    rows: rows.map((values) => ({ deleted: false, values })),
    header: { declared: { recordCount: rows.length }, computed: { recordCount: rows.length } },
    diagnostics: [],
  };
}

function scenarioOfCase(table: TableSpec): Scenario {
  return {
    engineName: 'Standard Jet DB',
    tables: [accessTableOfSpec(table, 'Ledger')],
    selector: 0,
    selectedIndex: 0,
  };
}

// ---------------------------------------------------------------------------------------------
// (a) recorded seeds
// ---------------------------------------------------------------------------------------------

describe('(a) recorded Property 14 seeds replay within the 1 MiB response cap', () => {
  for (const recorded of RECORDED_SEEDS) {
    it(
      `seed ${String(recorded.seed)}: ${recorded.observed.responseSize} bytes on unfixed code`,
      { timeout: TIMEOUT },
      async () => {
        await fc.assert(
          fc.asyncProperty(arbScenario, (scenario) => runAccessPreview(scenario)),
          { seed: recorded.seed, path: recorded.path, numRuns: 100, endOnFailure: true },
        );
      },
    );
  }
});

// ---------------------------------------------------------------------------------------------
// (b) minimal counterexamples, named after the quirk
// ---------------------------------------------------------------------------------------------

describe('(b) minimal counterexamples', () => {
  for (const minimal of ACCESS_MINIMAL_CASES) {
    it(`exhume_access: ${minimal.quirk}`, { timeout: TIMEOUT }, async () => {
      await runAccessPreview(scenarioOfCase(minimal.table));
    });
  }

  for (const minimal of DBF_MINIMAL_CASES) {
    it(`exhume_dbf: ${minimal.quirk}`, { timeout: TIMEOUT }, async () => {
      await runDbfPreview(rowsOfSpec(minimal.table), minimal.table.columnTypes.length, undefined);
    });
  }
});

// ---------------------------------------------------------------------------------------------
// (c), (d) escape-heavy previews sized to land near the preview budget
// ---------------------------------------------------------------------------------------------

/** Characters whose JSON form needs an escape, with the serialized bytes each one costs. */
const ESCAPE_UNITS: readonly { readonly unit: string; readonly cost: number }[] = [
  { unit: '\u0000', cost: 6 },
  { unit: '"', cost: 2 },
  { unit: '\\', cost: 2 },
  { unit: '\ud800', cost: 6 },
];

interface EscapeHeavyTable {
  readonly rows: DbfValue[][];
  readonly columnCount: number;
}

/**
 * A table whose first `visibleRows` rows hold one escape-heavy string per cell, sized so the
 * 50-row preview weighs between 80 and 100 percent of half of the response cap: the range in
 * which the unfixed budget accepts the preview and the re-escape overhead tips it over.
 */
const arbEscapeHeavyTable = (visibleRows: fc.Arbitrary<number>): fc.Arbitrary<EscapeHeavyTable> =>
  fc
    .tuple(
      fc.constantFrom(...ESCAPE_UNITS),
      visibleRows,
      fc.integer({ min: 0, max: 10 }),
      fc.integer({ min: 1, max: 2 }),
      fc.integer({ min: Math.floor(LIMIT * 0.4), max: Math.floor(LIMIT * 0.5) - 1_500 }),
    )
    .map(([escape, visible, extraRows, columnCount, target]) => {
      const perCell = Math.max(
        1,
        Math.floor(target / (Math.max(1, visible) * columnCount * escape.cost)),
      );
      const text = escape.unit.repeat(perCell);
      const rows = Array.from({ length: visible + extraRows }, (_, r) =>
        Array.from({ length: columnCount }, (): DbfValue => (r < visible ? text : null)),
      );
      return { rows, columnCount };
    });

describe('(c) exhume_access with escape-heavy preview cells', () => {
  it(
    'keeps the response within the cap, or returns responseTooLarge',
    { timeout: TIMEOUT },
    async () => {
      await fc.assert(
        fc.asyncProperty(arbEscapeHeavyTable(fc.integer({ min: 30, max: 50 })), async (table) => {
          const types = Array.from({ length: table.columnCount }, () => 'string' as const);
          const access = accessTableOfSpec({ columnTypes: types, rows: 0, cells: [] }, 'Ledger');
          const scenario: Scenario = {
            engineName: 'Standard ACE DB',
            tables: [
              {
                ...access,
                rows: table.rows.map((values) => ({ deleted: false, values })),
              },
            ],
            selector: undefined,
            selectedIndex: 0,
          };
          await runAccessPreview(scenario);
        }),
        { numRuns: GENERATIVE_RUNS, endOnFailure: true },
      );
    },
  );
});

describe('(d) exhume_dbf with escape-heavy preview cells', () => {
  it(
    'keeps the response within the cap, or returns responseTooLarge',
    { timeout: TIMEOUT },
    async () => {
      await fc.assert(
        fc.asyncProperty(arbEscapeHeavyTable(fc.constant(50)), async (table) => {
          await runDbfPreview(table.rows, table.columnCount, undefined);
        }),
        { numRuns: GENERATIVE_RUNS, endOnFailure: true },
      );
    },
  );
});

// ---------------------------------------------------------------------------------------------
// (e) reports too large for any response
// ---------------------------------------------------------------------------------------------

/** Diagnostics with long text: a few thousand of them exceed half of the cap on their own. */
function manyDiagnostics(count: number, messageLength: number): Report['diagnostics'] {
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

const arbOversizeDiagnostics = fc
  .tuple(fc.integer({ min: 1_500, max: 2_500 }), fc.integer({ min: 300, max: 500 }))
  .map(([count, messageLength]) => manyDiagnostics(count, messageLength));

type Path = 'preview' | 'write' | 'unreadable' | 'noTable';

async function runAccessOversizeReport(
  path: Path,
  diagnostics: Report['diagnostics'],
): Promise<void> {
  const table = accessTableOfSpec({ columnTypes: ['string'], rows: 3, cells: [] }, 'Ledger');
  const readable = exhumationOf(path === 'noTable' ? [] : [table]);
  const fileReport: AccessFileReport = {
    ...readable.fileReport,
    diagnostics,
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
            tableReports: path === 'noTable' ? [] : [baseReport],
          }
        : readable;
  core.access = exhumation;
  const fake = createFakeDeps(
    { [FILE]: accessBytes('Standard Jet DB') },
    { allowedRoot: ROOT, directories: [OUT_DIR] },
  );
  const result = await handleExhumeAccess(fake.deps, {
    path: FILE,
    ...(path === 'write' ? { outputDir: OUT_DIR } : {}),
  });
  assertProperty1(result, {
    path: FILE,
    reportContent: {
      fileReport: exhumation.fileReport,
      naming: slugifyTableNames(exhumation.fileReport.tables.map((t) => t.name)),
    },
    writes: fake.writes.length,
    preview: null,
  });
}

async function runDbfOversizeReport(path: Path, diagnostics: Report['diagnostics']): Promise<void> {
  const report: Report = {
    ...baseReport,
    diagnostics,
    ...(path === 'unreadable' ? { outcome: 'UNREADABLE' as const } : {}),
  };
  const exhumation: Exhumation =
    path === 'unreadable'
      ? { ok: false, table: null, report }
      : { ok: true, table: dbfTableOf([['a'], ['b']], 1), report };
  core.dbf = exhumation;
  const fake = createFakeDeps(
    { [DBF_FILE]: smallDbfBytes },
    { allowedRoot: ROOT, directories: [OUT_DIR] },
  );
  const result = await handleExhume(fake.deps, {
    dbfPath: DBF_FILE,
    ...(path === 'write' ? { outputPath: OUT_FILE } : {}),
  });
  assertProperty1(result, {
    path: DBF_FILE,
    reportContent: { report },
    writes: fake.writes.length,
    preview: null,
  });
}

describe('(e) reports with thousands of diagnostics', () => {
  const accessPaths: readonly Path[] = ['preview', 'write', 'unreadable', 'noTable'];
  for (const path of accessPaths) {
    it(`exhume_access, ${path} path`, { timeout: TIMEOUT }, async () => {
      await fc.assert(
        fc.asyncProperty(arbOversizeDiagnostics, (diagnostics) =>
          runAccessOversizeReport(path, diagnostics),
        ),
        { numRuns: 5, endOnFailure: true },
      );
    });
  }

  const dbfPaths: readonly Path[] = ['preview', 'write', 'unreadable'];
  for (const path of dbfPaths) {
    it(`exhume_dbf, ${path} path`, { timeout: TIMEOUT }, async () => {
      await fc.assert(
        fc.asyncProperty(arbOversizeDiagnostics, (diagnostics) =>
          runDbfOversizeReport(path, diagnostics),
        ),
        { numRuns: 5, endOnFailure: true },
      );
    });
  }
});
