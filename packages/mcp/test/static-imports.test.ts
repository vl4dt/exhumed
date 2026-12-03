import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Requirements 9.3: processing is local-only. The only IO beyond the file
// system is the SDK's stdio transport, so no network or process module and
// no global network API may appear in packages/mcp/src.

const PACKAGE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC_DIR = join(PACKAGE_DIR, 'src');

const FORBIDDEN = new Set([
  'http',
  'https',
  'http2',
  'net',
  'dgram',
  'tls',
  'dns',
  'child_process',
]);

// Allow-list from the workspace tech rules, plus @types/node for Node typings.
const DEV_ALLOW_LIST = new Set([
  'typescript',
  'vitest',
  'fast-check',
  'eslint',
  'typescript-eslint',
  'prettier',
  '@types/node',
]);

function listSources(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listSources(full));
    else if (entry.isFile() && entry.name.endsWith('.ts')) out.push(full);
  }
  return out.sort();
}

function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

function specifiers(text: string): string[] {
  const code = stripComments(text);
  const found: string[] = [];
  const patterns = [
    /\b(?:import|export)\b[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]/g,
    /\bimport\s*['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const re of patterns) {
    for (const m of code.matchAll(re)) {
      if (m[1] !== undefined) found.push(m[1]);
    }
  }
  return found;
}

/** Module name with any `node:` prefix and subpath (`http/x`) removed. */
function builtinName(spec: string): string {
  const bare = spec.startsWith('node:') ? spec.slice('node:'.length) : spec;
  return bare.split('/')[0] ?? bare;
}

function readManifest(): { dependencies: unknown; devDependencies: unknown } {
  const parsed: unknown = JSON.parse(readFileSync(join(PACKAGE_DIR, 'package.json'), 'utf8'));
  if (typeof parsed !== 'object' || parsed === null)
    throw new Error('package.json is not an object');
  const rec = parsed as Record<string, unknown>;
  return { dependencies: rec['dependencies'], devDependencies: rec['devDependencies'] };
}

function keysOf(value: unknown): string[] {
  return typeof value === 'object' && value !== null ? Object.keys(value).sort() : [];
}

describe('import surface of packages/mcp/src', () => {
  const files = listSources(SRC_DIR);

  it('finds source files to scan', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it('imports no network or child-process module', () => {
    const offenders: string[] = [];
    for (const file of files) {
      for (const spec of specifiers(readFileSync(file, 'utf8'))) {
        if (FORBIDDEN.has(builtinName(spec))) offenders.push(`${file}: ${spec}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('uses no global network API', () => {
    const offenders: string[] = [];
    for (const file of files) {
      const code = stripComments(readFileSync(file, 'utf8'));
      if (/(?<![\w.$])(?:fetch\s*\(|XMLHttpRequest\b|WebSocket\b)/.test(code)) offenders.push(file);
    }
    expect(offenders).toEqual([]);
  });

  it('scanner detects forbidden specifiers with and without the node: prefix', () => {
    const sample = `import {\n  a,\n} from 'node:http';\nimport b from 'https';\nconst c = await import('node:net');\nconst d = require('node:child_process');`;
    const names = specifiers(sample).map(builtinName);
    expect(names).toEqual(expect.arrayContaining(['http', 'https', 'net', 'child_process']));
    expect(names.every((n) => FORBIDDEN.has(n))).toBe(true);
  });
});

describe('dependency surface of packages/mcp/package.json', () => {
  const manifest = readManifest();

  it('has exactly @exhumed/core, @modelcontextprotocol/sdk and zod as dependencies', () => {
    expect(keysOf(manifest.dependencies)).toEqual(
      ['@exhumed/core', '@modelcontextprotocol/sdk', 'zod'].sort(),
    );
  });

  it('keeps devDependencies within the allow-list plus @types/node', () => {
    const outside = keysOf(manifest.devDependencies).filter((name) => !DEV_ALLOW_LIST.has(name));
    expect(outside).toEqual([]);
  });
});
