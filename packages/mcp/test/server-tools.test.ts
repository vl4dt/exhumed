import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';

import { createServer } from '../src/server.js';
import { buildDbf, SMALL_SPEC } from './dbf-fixtures.js';
import { createFakeDeps } from './fake-deps.js';

// Requirements 1.2, 6.1, 9.1: the server advertises exactly exhume_access, exhume_dbf and
// render_report.

const ROOT = '/root';
const DBF = `${ROOT}/t.dbf`;

async function connect(): Promise<{ client: Client; close: () => Promise<void> }> {
  const fake = createFakeDeps({ [DBF]: buildDbf(SMALL_SPEC).dbf }, { allowedRoot: ROOT });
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

function propertyNames(schema: unknown): string[] {
  if (typeof schema !== 'object' || schema === null || !('properties' in schema)) return [];
  const props = (schema as { properties?: unknown }).properties;
  return typeof props === 'object' && props !== null ? Object.keys(props).sort() : [];
}

function required(schema: unknown): string[] {
  if (typeof schema !== 'object' || schema === null || !('required' in schema)) return [];
  const req = (schema as { required?: unknown }).required;
  return Array.isArray(req) ? req.map(String).sort() : [];
}

function firstText(result: unknown): string {
  const content = (result as { content?: unknown }).content;
  if (!Array.isArray(content)) throw new Error('result has no content array');
  const first: unknown = content[0];
  const text = (first as { type?: unknown; text?: unknown } | undefined)?.text;
  if (typeof text !== 'string') throw new Error('first content block is not text');
  return text;
}

describe('tools/list', () => {
  it('advertises exactly exhume_access, exhume_dbf and render_report with the documented input schemas', async () => {
    const { client, close } = await connect();
    try {
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name).sort()).toStrictEqual([
        'exhume_access',
        'exhume_dbf',
        'render_report',
      ]);

      const access = tools.find((t) => t.name === 'exhume_access');
      expect(propertyNames(access?.inputSchema)).toStrictEqual([
        'outputDir',
        'overwrite',
        'path',
        'table',
      ]);
      expect(required(access?.inputSchema)).toStrictEqual(['path']);
      expect(access?.outputSchema).toBeDefined();
      const tableSchema = (access?.inputSchema.properties as Record<string, unknown> | undefined)
        ?.table as { anyOf?: Array<{ type?: string; minimum?: number }> } | undefined;
      expect(tableSchema?.anyOf?.map((b) => b.type).sort()).toStrictEqual(['integer', 'string']);
      expect(tableSchema?.anyOf?.find((b) => b.type === 'integer')?.minimum).toBe(0);

      const exhume = tools.find((t) => t.name === 'exhume_dbf');
      expect(propertyNames(exhume?.inputSchema)).toStrictEqual([
        'dbfPath',
        'maxRows',
        'memoPath',
        'outputPath',
        'overwrite',
      ]);
      expect(required(exhume?.inputSchema)).toStrictEqual(['dbfPath']);
      expect(exhume?.outputSchema).toBeDefined();

      const render = tools.find((t) => t.name === 'render_report');
      expect(propertyNames(render?.inputSchema)).toStrictEqual(['report']);
      expect(required(render?.inputSchema)).toStrictEqual(['report']);
    } finally {
      await close();
    }
  });
});

describe('tools/call', () => {
  it('exhumes a fixture and renders the returned report', async () => {
    const { client, close } = await connect();
    try {
      const exhumed = await client.callTool({ name: 'exhume_dbf', arguments: { dbfPath: DBF } });
      expect(exhumed.isError).not.toBe(true);
      const structured = exhumed.structuredContent as
        { outcome?: unknown; report?: unknown } | undefined;
      expect(structured?.outcome).toBe('recovered_clean');
      expect(structured?.report).toBeDefined();

      const rendered = await client.callTool({
        name: 'render_report',
        arguments: { report: structured?.report },
      });
      expect(rendered.isError).not.toBe(true);
      expect(firstText(rendered).length).toBeGreaterThan(0);
    } finally {
      await close();
    }
  });

  it('rejects invalid arguments with an error and keeps the server usable', async () => {
    const { client, close } = await connect();
    try {
      const outcome = await client
        .callTool({ name: 'exhume_dbf', arguments: { dbfPath: 42 } })
        .then(
          (r) => ({ rejected: false as const, isError: r.isError === true }),
          (e: unknown) => ({ rejected: true as const, error: e }),
        );
      if (outcome.rejected) expect(outcome.error).toBeInstanceOf(Error);
      else expect(outcome.isError).toBe(true);

      const { tools } = await client.listTools();
      expect(tools).toHaveLength(3);
    } finally {
      await close();
    }
  });
});
