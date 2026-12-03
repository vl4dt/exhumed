#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

import { createNodeDeps, createServer } from './server.js';

/**
 * Starts the server on stdio. Stdout carries MCP messages only, through the
 * transport. Diagnostics go to stderr.
 */
export async function main(): Promise<void> {
  const server = createServer(createNodeDeps(process.cwd()));
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

main().catch((error: unknown) => {
  process.stderr.write(`exhumed-mcp: server could not start. Reason: ${describe(error)}\n`);
  process.exitCode = 1;
});
