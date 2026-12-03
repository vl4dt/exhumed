// Regression test for the import allow-list in the root eslint.config.js
// (requirements 9.3, 5.4). Source is linted in memory with lintText, so no
// offending fixture files exist on disk.
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { beforeAll, describe, expect, it } from 'vitest';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

let eslint: ESLint;

beforeAll(() => {
  eslint = new ESLint({
    cwd: repoRoot,
    overrideConfigFile: resolve(repoRoot, 'eslint.config.js'),
  });
});

async function restrictedImports(filePath: string, source: string): Promise<string[]> {
  const results = await eslint.lintText(source, { filePath: resolve(repoRoot, filePath) });
  const messages = results.flatMap((r) => r.messages);
  const fatal = messages.filter((m) => m.fatal === true);
  expect(fatal).toEqual([]);
  return messages.filter((m) => m.ruleId === 'no-restricted-imports').map((m) => m.message);
}

const render = 'packages/mcp/src/tools/render.ts';
const otherSrc = 'packages/mcp/src/tools/preview.ts';
const testFile = 'packages/mcp/test/example.test.ts';

describe('mcp lint: tools/render.ts forbids filesystem imports (5.4)', () => {
  it.each(['node:fs', 'node:fs/promises', 'node:path', 'fs', 'fs/promises', 'path'])(
    'reports import of %s',
    async (name) => {
      const found = await restrictedImports(render, `import * as m from '${name}';\nvoid m;\n`);
      // Bare specifiers (fs, path) also trip the allow-list pattern, so more than one message is valid.
      expect(found.some((m) => m.includes('forbidden in tools/render.ts'))).toBe(true);
    },
  );

  it('still reports a disallowed third-party module', async () => {
    expect(await restrictedImports(render, `import _ from 'lodash';\nvoid _;\n`)).toHaveLength(1);
  });

  it('accepts relative imports, zod, and @exhumed/core', async () => {
    const source = [
      `import { a } from './a.js';`,
      `import { b } from '../b.js';`,
      `import { z } from 'zod';`,
      `import type { ParseResult } from '@exhumed/core';`,
      `void a; void b; void z;`,
      `export type T = ParseResult<number>;`,
      '',
    ].join('\n');
    expect(await restrictedImports(render, source)).toEqual([]);
  });
});

describe('mcp lint: src allow-list (9.3)', () => {
  it.each(['lodash', 'express', 'node-fetch', 'vitest', 'fast-check'])(
    'reports import of %s from src',
    async (name) => {
      const found = await restrictedImports(otherSrc, `import m from '${name}';\nvoid m;\n`);
      expect(found).toHaveLength(1);
      expect(found[0]).toContain('mcp may import only');
    },
  );

  it.each([
    'zod',
    '@exhumed/core',
    '@modelcontextprotocol/sdk/server/mcp.js',
    '@modelcontextprotocol/sdk/server/stdio.js',
    'node:fs/promises',
    'node:path',
    'node:http',
    './local.js',
    '../up.js',
  ])('accepts import of %s from src', async (name) => {
    expect(await restrictedImports(otherSrc, `import m from '${name}';\nvoid m;\n`)).toEqual([]);
  });

  it('does not extend the render.ts filesystem ban to other src files', async () => {
    const source = `import { readFile } from 'node:fs/promises';\nvoid readFile;\n`;
    expect(await restrictedImports(otherSrc, source)).toEqual([]);
  });

  it('reports a disallowed module from a test file and accepts vitest and fast-check', async () => {
    expect(await restrictedImports(testFile, `import _ from 'lodash';\nvoid _;\n`)).toHaveLength(1);
    const ok = `import { it } from 'vitest';\nimport fc from 'fast-check';\nvoid it; void fc;\n`;
    expect(await restrictedImports(testFile, ok)).toEqual([]);
  });
});
