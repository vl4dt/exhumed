#!/usr/bin/env node
// Process entry point. The only file that touches process.argv, process.stdout,
// process.stderr, or process.exitCode. All behaviour lives in cli.ts.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { run } from './cli.js';

function readVersion(): string {
  try {
    const path = fileURLToPath(new URL('../package.json', import.meta.url));
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
    const version =
      typeof parsed === 'object' && parsed !== null
        ? (parsed as Record<string, unknown>)['version']
        : undefined;
    return typeof version === 'string' ? version : 'unknown';
  } catch {
    return 'unknown';
  }
}

process.exitCode = run(process.argv.slice(2), {
  stdout: (text) => {
    process.stdout.write(text);
  },
  stderr: (text) => {
    process.stderr.write(text);
  },
  version: readVersion(),
});
