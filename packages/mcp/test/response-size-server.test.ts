import type {
  AccessExhumation,
  AccessFileReport,
  AccessTable,
  DbfTable,
  DbfValue,
  Exhumation,
  Report,
} from '@exhumed/core';
import { exhumeDbf } from '@exhumed/core';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { responseTooLargeError } from '../src/errors.js';
import { DEFAULT_PREVIEW_BYTE_LIMIT } from '../src/preview.js';
import { responseBytes } from '../src/response-size.js';
import { createServer } from '../src/server.js';
import { handleExhume } from '../src/tools/exhume.js';
import { handleExhumeAccess } from '../src/tools/exhume-access.js';
import { accessBytes, exhumationOf, FILE, ROOT } from './access-preview-scenario.js';
import {
  ACCESS_MINIMAL_CASES,
  DBF_MINIMAL_CASES,
  type TableSpec,
} from './corpus/preview-size-bound.js';
import { buildDbf, SMALL_SPEC } from './dbf-fixtures.js';
import { createFakeDeps, type FakeDeps } from './fake-deps.js';

// Feature: mcp-preview-size-bound, integration through the server transport.
// **Validates: Requirements 2.1, 2.2, 2.4, 2.5, 2.7**
//
// Core is replaced through the vi.mock seam of the other exhume tests. The JSON-RPC response is
// captured on the client side of the in-memory transport, before the client parses it.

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
const TIMEOUT = 60_000;
const DBF_FILE = `${ROOT}/t.dbf`;
const OUT_DIR = `${ROOT}/out`;
const OUT_FILE = `${OUT_DIR}/table.csv`;

const smallDbfBytes = buildDbf(SMALL_SPEC).dbf;
const baseReport: Report = exhumeDbf(smallDbfBytes).report;

beforeEach(() => {
  core.access = undefined;
  core.dbf = undefined;
});

// ---------------------------------------------------------------------------------------------
// Fixtures from corpus descriptors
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

function oversizedAccessExhumation(): AccessExhumation {
  const table = accessTableOfSpec({ columnTypes: ['string'], rows: 3, cells: [] }, 'Ledger');
  const readable = exhumationOf([table]);
  if (!readable.ok) throw new Error('fixture is not readable');
  const fileReport: AccessFileReport = {
    ...readable.fileReport,
    diagnostics: manyDiagnostics(2_000, 400),
  };
  return { ok: true, database: readable.database, fileReport, tableReports: [baseReport] };
}

// ---------------------------------------------------------------------------------------------
// Transport with raw capture
// ---------------------------------------------------------------------------------------------

interface Connection {
  readonly client: Client;
  /** `message.result` of every JSON-RPC response the client side received, in order. */
  readonly results: unknown[];
  readonly close: () => Promise<void>;
}

async function connect(fake: FakeDeps): Promise<Connection> {
  const server = createServer(fake.deps);
  const client = new Client({ name: 'test-client', version: '0.0.0' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);

  const results: unknown[] = [];
  const forward = clientSide.onmessage?.bind(clientSide);
  clientSide.onmessage = (message: JSONRPCMessage, extra): void => {
    if ('result' in message) results.push(message.result);
    forward?.(message, extra);
  };
  return {
    client,
    results,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

function utf8Length(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}

// ---------------------------------------------------------------------------------------------
// Previews
// ---------------------------------------------------------------------------------------------

describe('JSON-RPC response size through the server transport', () => {
  const escapeHeavy = ACCESS_MINIMAL_CASES[0];
  const dbfCase = DBF_MINIMAL_CASES[0];
  if (escapeHeavy === undefined || dbfCase === undefined) throw new Error('corpus is empty');

  it(
    'exhume_access: the escape-heavy preview is at most 1 MiB and matches responseBytes',
    { timeout: TIMEOUT },
    async () => {
      core.access = exhumationOf([accessTableOfSpec(escapeHeavy.table, 'Ledger')]);
      const files = { [FILE]: accessBytes('Standard Jet DB') };
      const expected = await handleExhumeAccess(createFakeDeps(files, { allowedRoot: ROOT }).deps, {
        path: FILE,
      });
      expect(expected.isError).not.toBe(true);

      const { client, results, close } = await connect(
        createFakeDeps(files, { allowedRoot: ROOT }),
      );
      try {
        const received = await client.callTool({
          name: 'exhume_access',
          arguments: { path: FILE },
        });
        expect(received.isError).not.toBe(true);
        expect(results).toHaveLength(1);
        expect(utf8Length(results[0])).toBe(responseBytes(expected));
        expect(utf8Length(results[0])).toBeLessThanOrEqual(LIMIT);
      } finally {
        await close();
      }
    },
  );

  it(
    'exhume_dbf: the escape-heavy preview is at most 1 MiB and matches responseBytes',
    { timeout: TIMEOUT },
    async () => {
      const rows = rowsOfSpec(dbfCase.table);
      const exhumation: Exhumation = {
        ok: true,
        table: dbfTableOf(rows, dbfCase.table.columnTypes.length),
        report: baseReport,
      };
      core.dbf = exhumation;
      const files = { [DBF_FILE]: smallDbfBytes };
      const expected = await handleExhume(createFakeDeps(files, { allowedRoot: ROOT }).deps, {
        dbfPath: DBF_FILE,
      });
      expect(expected.isError).not.toBe(true);

      const { client, results, close } = await connect(
        createFakeDeps(files, { allowedRoot: ROOT }),
      );
      try {
        const received = await client.callTool({
          name: 'exhume_dbf',
          arguments: { dbfPath: DBF_FILE },
        });
        expect(received.isError).not.toBe(true);
        expect(results).toHaveLength(1);
        expect(utf8Length(results[0])).toBe(responseBytes(expected));
        expect(utf8Length(results[0])).toBeLessThanOrEqual(LIMIT);
      } finally {
        await close();
      }
    },
  );
});

// ---------------------------------------------------------------------------------------------
// Oversized reports
// ---------------------------------------------------------------------------------------------

describe('oversized file report through the server transport', () => {
  it(
    'exhume_access with outputDir: responseTooLarge reaches the client and nothing is written',
    { timeout: TIMEOUT },
    async () => {
      core.access = oversizedAccessExhumation();
      const fake = createFakeDeps(
        { [FILE]: accessBytes('Standard Jet DB') },
        { allowedRoot: ROOT, directories: [OUT_DIR] },
      );
      const { client, close } = await connect(fake);
      try {
        const received = await client.callTool({
          name: 'exhume_access',
          arguments: { path: FILE, outputDir: OUT_DIR },
        });
        expect(received.isError).toBe(true);
        expect(received).toEqual(responseTooLargeError(FILE));
        expect(fake.writes).toHaveLength(0);
        expect(fake.calls.writeFile).toBe(0);
      } finally {
        await close();
      }
    },
  );

  it(
    'exhume_dbf with outputPath: responseTooLarge reaches the client and nothing is written',
    { timeout: TIMEOUT },
    async () => {
      const report: Report = { ...baseReport, diagnostics: manyDiagnostics(2_000, 400) };
      core.dbf = { ok: true, table: dbfTableOf([['a'], ['b']], 1), report } satisfies Exhumation;
      const fake = createFakeDeps(
        { [DBF_FILE]: smallDbfBytes },
        { allowedRoot: ROOT, directories: [OUT_DIR] },
      );
      const { client, close } = await connect(fake);
      try {
        const received = await client.callTool({
          name: 'exhume_dbf',
          arguments: { dbfPath: DBF_FILE, outputPath: OUT_FILE },
        });
        expect(received.isError).toBe(true);
        expect(received).toEqual(responseTooLargeError(DBF_FILE));
        expect(fake.writes).toHaveLength(0);
        expect(fake.calls.writeFile).toBe(0);
      } finally {
        await close();
      }
    },
  );
});
