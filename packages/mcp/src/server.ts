import { lstat, readdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

import type { ServerDeps } from './deps.js';
import { withErrorBoundary } from './errors.js';
import { ExhumeInputSchema, ExhumeOutputSchema, RenderInputSchema } from './schemas.js';
import { handleExhume } from './tools/exhume.js';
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
    'render_report',
    {
      description: 'Renders a verification report as plain text.',
      inputSchema: RenderInputSchema.shape,
    },
    withErrorBoundary((input) => handleRender(input)),
  );

  return server;
}
