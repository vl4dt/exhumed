import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { renderAccessFileReportOutput, renderAccessFileReportText } from '@exhumed/core';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { notAnAccessFileError, tableNotFoundError } from '../src/errors.js';
import { ExhumeAccessOutputSchema } from '../src/schemas.js';
import type { ExhumeAccessOutput } from '../src/schemas.js';
import { createServer } from '../src/server.js';
import { buildDbf, SMALL_SPEC } from './dbf-fixtures.js';
import { createFakeDeps } from './fake-deps.js';

// Requirements 6.1, 6.2, 9.1, 9.2: exhume_access and the widened render_report, called through
// the server over an in-memory transport. Core's exhumeAccess is called once per exhume call.

const core = vi.hoisted(() => ({ access: 0, dbf: 0 }));

vi.mock('@exhumed/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@exhumed/core')>();
  return {
    ...actual,
    exhumeAccess: (
      ...args: Parameters<typeof actual.exhumeAccess>
    ): ReturnType<typeof actual.exhumeAccess> => {
      core.access++;
      return actual.exhumeAccess(...args);
    },
    exhumeDbf: (
      ...args: Parameters<typeof actual.exhumeDbf>
    ): ReturnType<typeof actual.exhumeDbf> => {
      core.dbf++;
      return actual.exhumeDbf(...args);
    },
  };
});

const ROOT = '/root';
const MDB = `${ROOT}/testV2007.accdb`;
const DBF = `${ROOT}/t.dbf`;

function sample(relative: string): Uint8Array {
  const url = new URL(`../../../samples/${relative}`, import.meta.url);
  return new Uint8Array(readFileSync(fileURLToPath(url)));
}

const small = buildDbf(SMALL_SPEC);

async function connect(): Promise<{ client: Client; close: () => Promise<void> }> {
  const fake = createFakeDeps(
    { [MDB]: sample('access/jackcess/testV2007.accdb'), [DBF]: small.dbf },
    { allowedRoot: ROOT },
  );
  const server = createServer(fake.deps);
  const client = new Client({ name: 'test-client', version: '0.0.0' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  return {
    client,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

function firstText(result: unknown): string {
  const content = (result as { content?: unknown }).content;
  if (!Array.isArray(content)) throw new Error('result has no content array');
  const text = (content[0] as { text?: unknown } | undefined)?.text;
  if (typeof text !== 'string') throw new Error('first content block is not text');
  return text;
}

function parseOutput(result: unknown): ExhumeAccessOutput {
  const structured = (result as { structuredContent?: unknown }).structuredContent;
  return ExhumeAccessOutputSchema.parse(JSON.parse(JSON.stringify(structured)));
}

beforeEach(() => {
  core.access = 0;
  core.dbf = 0;
});

describe('exhume_access over InMemoryTransport', () => {
  it('previews table 0 without outputDir, with naming and a schema-valid structuredContent', async () => {
    const { client, close } = await connect();
    try {
      const result = await client.callTool({ name: 'exhume_access', arguments: { path: MDB } });
      expect(result.isError).not.toBe(true);
      const out = parseOutput(result);
      expect(out.outcome).not.toBe('unreadable');
      expect(out.preview).not.toBeNull();
      expect(out.preview?.totalRows).toBe(out.fileReport.tables[0]?.rowCount);
      expect(out.writtenFiles).toBeNull();
      expect(out.naming).toHaveLength(out.fileReport.tables.length);
      expect(out.naming.length).toBeGreaterThan(0);
      expect(core.access).toBe(1);
    } finally {
      await close();
    }
  });

  it('selects the previewed table by name and by index', async () => {
    const { client, close } = await connect();
    try {
      const base = parseOutput(
        await client.callTool({ name: 'exhume_access', arguments: { path: MDB } }),
      );
      const tables = base.fileReport.tables;
      expect(tables.length).toBeGreaterThan(1);
      const other = tables[1];
      if (other === undefined) throw new Error('fixture has one table');

      const byName = parseOutput(
        await client.callTool({
          name: 'exhume_access',
          arguments: { path: MDB, table: other.name },
        }),
      );
      const byIndex = parseOutput(
        await client.callTool({
          name: 'exhume_access',
          arguments: { path: MDB, table: other.index },
        }),
      );

      expect(byName.preview?.totalRows).toBe(other.rowCount);
      expect(byIndex.preview).toStrictEqual(byName.preview);
      expect(core.access).toBe(3);
    } finally {
      await close();
    }
  });

  it.each([
    ['name', 'No such table'],
    ['index', 99],
  ])('returns tableNotFound for an unmatched %s', async (_label, selector) => {
    const { client, close } = await connect();
    try {
      const result = await client.callTool({
        name: 'exhume_access',
        arguments: { path: MDB, table: selector },
      });
      expect(result).toStrictEqual(tableNotFoundError(selector));
      expect(result.isError).toBe(true);
    } finally {
      await close();
    }
  });

  it('returns notAnAccessFile for a .dbf input, without a parse call', async () => {
    const { client, close } = await connect();
    try {
      const result = await client.callTool({ name: 'exhume_access', arguments: { path: DBF } });
      expect(result).toStrictEqual(notAnAccessFileError(DBF));
      expect(core.access).toBe(0);
      expect(core.dbf).toBe(0);
    } finally {
      await close();
    }
  });

  it.each([
    ['a negative table', -1],
    ['a non-integer table', 1.5],
  ])('rejects %s before the handler and stays usable', async (_label, table) => {
    const { client, close } = await connect();
    try {
      const outcome = await client
        .callTool({ name: 'exhume_access', arguments: { path: MDB, table } })
        .then(
          (r) => ({ rejected: false as const, isError: r.isError === true }),
          (e: unknown) => ({ rejected: true as const, error: e }),
        );
      if (outcome.rejected) expect(outcome.error).toBeInstanceOf(Error);
      else expect(outcome.isError).toBe(true);
      expect(core.access).toBe(0);

      const after = await client.callTool({ name: 'exhume_access', arguments: { path: MDB } });
      expect(after.isError).not.toBe(true);
      expect(core.access).toBe(1);
    } finally {
      await close();
    }
  });
});

describe('render_report with an Access file report', () => {
  it('renders the fileReport from exhume_access as renderAccessFileReportText does', async () => {
    const { client, close } = await connect();
    try {
      const out = parseOutput(
        await client.callTool({ name: 'exhume_access', arguments: { path: MDB } }),
      );
      const rendered = await client.callTool({
        name: 'render_report',
        arguments: { report: out.fileReport },
      });
      expect(rendered.isError).not.toBe(true);
      expect(firstText(rendered)).toBe(renderAccessFileReportText(out.fileReport));
    } finally {
      await close();
    }
  });

  it('renders the CLI-written file-level JSON to the same text', async () => {
    const { client, close } = await connect();
    try {
      const out = parseOutput(
        await client.callTool({ name: 'exhume_access', arguments: { path: MDB } }),
      );
      const { json } = renderAccessFileReportOutput(
        out.fileReport,
        out.naming,
        out.naming.map((entry) => `${entry.slug}.csv`),
      );
      const cliReport: unknown = JSON.parse(json);
      expect(JSON.stringify(cliReport)).toContain('"slug"');

      const rendered = await client.callTool({
        name: 'render_report',
        arguments: { report: cliReport },
      });
      expect(rendered.isError).not.toBe(true);
      expect(firstText(rendered)).toBe(renderAccessFileReportText(out.fileReport));
    } finally {
      await close();
    }
  });

  it('still renders a DBF report', async () => {
    const { client, close } = await connect();
    try {
      const exhumed = await client.callTool({ name: 'exhume_dbf', arguments: { dbfPath: DBF } });
      const report = (exhumed.structuredContent as { report?: unknown } | undefined)?.report;
      expect(report).toBeDefined();

      const rendered = await client.callTool({ name: 'render_report', arguments: { report } });
      expect(rendered.isError).not.toBe(true);
      expect(firstText(rendered).length).toBeGreaterThan(0);
      expect(core.dbf).toBe(1);
      expect(core.access).toBe(0);
    } finally {
      await close();
    }
  });
});
