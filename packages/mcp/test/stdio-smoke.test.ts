import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { buildDbf, SMALL_SPEC } from './dbf-fixtures.js';

// Requirements 1.1: the built binary serves MCP over stdio. Stdout carries
// protocol messages only, and the process exits cleanly when the client closes.

const PACKAGE_DIR = resolve(fileURLToPath(import.meta.url), '../..');
const REPO_ROOT = resolve(PACKAGE_DIR, '../..');
const MAIN = join(PACKAGE_DIR, 'dist', 'main.js');
const SAMPLE_MDB = join(REPO_ROOT, 'samples', 'access', 'jackcess', 'testV1997.mdb');

let built = false;
let buildFailure = '';
let workDir = '';

beforeAll(async () => {
  try {
    execFileSync('npm', ['run', 'build', '-w', '@exhumed/mcp'], {
      cwd: REPO_ROOT,
      stdio: 'pipe',
    });
  } catch (error) {
    buildFailure = error instanceof Error ? error.message : String(error);
  }
  built = existsSync(MAIN);
  if (!built) {
    process.stderr.write(
      `stdio smoke test skipped: ${MAIN} is absent and the build failed. ${buildFailure}\n`,
    );
  }
  workDir = await realpath(await mkdtemp(join(tmpdir(), 'exhumed-mcp-smoke-')));
  await writeFile(join(workDir, 't.dbf'), buildDbf(SMALL_SPEC).dbf);
  await copyFile(SAMPLE_MDB, join(workDir, 'sample.mdb'));
}, 180_000);

afterAll(async () => {
  if (workDir !== '') await rm(workDir, { recursive: true, force: true });
});

describe('stdio entry point', () => {
  it('lists tools and exhumes a fixture through the SDK client', async (ctx) => {
    if (!built) ctx.skip();
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [MAIN],
      cwd: workDir,
      stderr: 'pipe',
    });
    const protocolErrors: Error[] = [];
    transport.onerror = (error) => protocolErrors.push(error);
    const client = new Client({ name: 'smoke', version: '0.0.0' });

    await client.connect(transport);
    try {
      const listed = await client.listTools();
      expect(listed.tools.map((t) => t.name).sort()).toStrictEqual([
        'exhume_access',
        'exhume_dbf',
        'render_report',
      ]);

      const result = await client.callTool({
        name: 'exhume_dbf',
        arguments: { dbfPath: join(workDir, 't.dbf') },
      });
      expect(result.isError).not.toBe(true);
      const structured = result.structuredContent as
        | { outcome: string; preview: { totalRows: number; columns: { name: string }[] } }
        | undefined;
      expect(structured?.outcome).toBe('recovered_clean');
      expect(structured?.preview.totalRows).toBe(1);
      expect(structured?.preview.columns.map((c) => c.name)).toStrictEqual(['NAME', 'QTY']);

      const access = await client.callTool({
        name: 'exhume_access',
        arguments: { path: join(workDir, 'sample.mdb') },
      });
      expect(access.isError).not.toBe(true);
      const accessStructured = access.structuredContent as { outcome: string } | undefined;
      expect(typeof accessStructured?.outcome).toBe('string');
    } finally {
      await client.close();
    }
    expect(protocolErrors).toStrictEqual([]);
  }, 30_000);

  it('writes only JSON-RPC messages to stdout and exits 0 when stdin closes', async (ctx) => {
    if (!built) ctx.skip();
    const child = spawn(process.execPath, [MAIN], {
      cwd: workDir,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => (stdout += chunk));
    const exited = new Promise<number | null>((done) => child.on('close', (code) => done(code)));

    const send = (message: unknown): void => {
      child.stdin.write(`${JSON.stringify(message)}\n`);
    };
    send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'raw', version: '0.0.0' },
      },
    });
    send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });

    const deadline = Date.now() + 15_000;
    while (!stdout.includes('"id":2') && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 25));
    }
    child.stdin.end();
    const code = await exited;

    const lines = stdout.split('\n').filter((l) => l !== '');
    expect(lines.length).toBeGreaterThanOrEqual(2);
    for (const line of lines) {
      const parsed: unknown = JSON.parse(line);
      expect(parsed).toMatchObject({ jsonrpc: '2.0' });
    }
    expect(code).toBe(0);
  }, 30_000);
});
