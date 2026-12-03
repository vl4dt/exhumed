import { lstat, readdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

import type { ServerDeps } from './deps.js';
import { withErrorBoundary } from './errors.js';
import {
  ExhumeAccessInputSchema,
  ExhumeAccessOutputSchema,
  ExhumeInputSchema,
  ExhumeOutputSchema,
  RenderInputSchema,
} from './schemas.js';
import { handleExhume } from './tools/exhume.js';
import { handleExhumeAccess } from './tools/exhume-access.js';
import { handleRender } from './tools/render.js';

export type { ServerDeps } from './deps.js';

const SERVER_NAME = 'exhumed';
const SERVER_VERSION = '0.0.0';

function isMissing(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('code' in error)) return false;
  const code = (error as { code?: unknown }).code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

/** Real `node:fs/promises`-backed dependencies rooted at `allowedRoot`. */
export function createNodeDeps(allowedRoot: string): ServerDeps {
  return {
    allowedRoot: resolve(allowedRoot),
    readFile: async (path) => new Uint8Array(await readFile(path)),
    writeFile: (path, data) => writeFile(path, data),
    stat: async (path) => {
      try {
        return await stat(path);
      } catch (error) {
        if (isMissing(error)) return null;
        throw error;
      }
    },
    lstat: async (path) => {
      try {
        return await lstat(path);
      } catch (error) {
        if (isMissing(error)) return null;
        throw error;
      }
    },
    realpath: (path) => realpath(path),
    readdir: (dir) => readdir(dir),
  };
}

/**
 * Builds the configured server without connecting it. Any dependency not
 * supplied defaults to the real filesystem rooted at `process.cwd()`.
 */
export function createServer(deps?: Partial<ServerDeps>): McpServer {
  const resolved: ServerDeps = {
    ...createNodeDeps(deps?.allowedRoot ?? process.cwd()),
    ...deps,
  };

  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });

  server.registerTool(
    'exhume_dbf',
    {
      description:
        'Reads a .dbf file, with an optional memo sidecar, and returns a verification report. ' +
        'Returns a bounded table preview, or writes the full table as CSV when outputPath is given.',
      inputSchema: ExhumeInputSchema.shape,
      outputSchema: ExhumeOutputSchema.shape,
    },
    withErrorBoundary((input) => handleExhume(resolved, input)),
  );

  server.registerTool(
    'exhume_access',
    {
      description:
        'Reads an .mdb or .accdb file read-only and returns a verification report. ' +
        'Without outputDir, returns the file report, the naming list, and a bounded preview of one table, ' +
        'selected by table (name or zero-based index; default: the first table). ' +
        'With outputDir, writes the full output set: the file-level report pair, and a CSV and report pair for each table, then returns counts. ' +
        'Existing output files are left unchanged unless overwrite is true. ' +
        'Symbolic links at output paths are refused. ' +
        'A .dbf input is rejected; use exhume_dbf for .dbf files.',
      inputSchema: ExhumeAccessInputSchema.shape,
      outputSchema: ExhumeAccessOutputSchema.shape,
    },
    withErrorBoundary((input) => handleExhumeAccess(resolved, input)),
  );

  server.registerTool(
    'render_report',
    {
      description:
        'Renders a verification report as plain text. ' +
        'Accepts either a per-table report (from exhume_dbf, or a per-table Access report) ' +
        'or an Access file-level report (schemaVersion 2), including the file report the CLI writes. ' +
        'The per-table slug field added by the CLI is accepted and ignored.',
      inputSchema: RenderInputSchema.shape,
    },
    withErrorBoundary((input) => handleRender(input)),
  );

  return server;
}
