// Regression test for the web import allow-list in the root eslint.config.js
// (requirement 18.1). Source is linted in memory with lintText, so no offending
// fixture files exist on disk.
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { beforeAll, describe, expect, it } from 'vitest';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');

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
  expect(messages.filter((m) => m.fatal === true)).toEqual([]);
  return messages.filter((m) => m.ruleId === 'no-restricted-imports').map((m) => m.message);
}

const srcTs = 'packages/web/src/model/example.ts';
const srcTsx = 'packages/web/src/ui/Example.tsx';
const testFile = 'packages/web/test/example.test.ts';
const e2eFile = 'packages/web/e2e/example.spec.ts';

const imp = (name: string): string => `import m from '${name}';\nvoid m;\n`;

describe('web lint: src forbids node:* and other packages (18.1)', () => {
  it.each(['node:fs', 'node:path', 'fs', 'lodash', 'vitest', 'fast-check', 'react-native'])(
    'reports import of %s from .ts and .tsx',
    async (name) => {
      expect(await restrictedImports(srcTs, imp(name))).toHaveLength(1);
      expect(await restrictedImports(srcTsx, imp(name))).toHaveLength(1);
    },
  );

  it.each([
    'react',
    'react/jsx-runtime',
    'react-dom',
    'react-dom/client',
    '@exhumed/core',
    './local.js',
    '../up.js',
    './tokens.css',
    './exhume.worker.ts?worker',
    './asset.woff2?url',
  ])('accepts import of %s', async (name) => {
    expect(await restrictedImports(srcTs, imp(name))).toEqual([]);
    expect(await restrictedImports(srcTsx, imp(name))).toEqual([]);
  });

  it('parses JSX in .tsx files', async () => {
    const source = `import { useState } from 'react';\nexport const A = () => <p>{useState(0)[0]}</p>;\n`;
    expect(await restrictedImports(srcTsx, source)).toEqual([]);
  });
});

describe('web lint: tests and e2e allow-list', () => {
  it.each([
    'node:fs',
    'vitest',
    'fast-check',
    '@testing-library/react',
    '@testing-library/dom',
    'jsdom',
    'axe-core',
    '@exhumed/core',
    './helper.js',
  ])('accepts import of %s from tests', async (name) => {
    expect(await restrictedImports(testFile, imp(name))).toEqual([]);
  });

  it('accepts playwright and node:* in e2e and reports other packages', async () => {
    expect(await restrictedImports(e2eFile, imp('playwright'))).toEqual([]);
    expect(await restrictedImports(e2eFile, imp('node:fs'))).toEqual([]);
    expect(await restrictedImports(e2eFile, imp('lodash'))).toHaveLength(1);
    expect(await restrictedImports(testFile, imp('lodash'))).toHaveLength(1);
  });
});
