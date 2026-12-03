import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Requirements 7.1, 7.2, 7.3, 8.4: the CLI source may import only node:*
// built-ins, @exhumed/core, and relative paths, and no network or process modules.

const SRC_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src');

const FORBIDDEN = new Set([
  'node:http',
  'node:https',
  'node:http2',
  'node:net',
  'node:dgram',
  'node:tls',
  'node:dns',
  'node:child_process',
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

function isAllowed(spec: string): boolean {
  return (
    spec.startsWith('node:') ||
    spec === '@exhumed/core' ||
    spec.startsWith('./') ||
    spec.startsWith('../')
  );
}

describe('import surface of packages/cli/src', () => {
  const files = listSources(SRC_DIR);

  it('finds source files to scan', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it('imports only node:* built-ins, @exhumed/core, and relative paths', () => {
    const offenders: string[] = [];
    for (const file of files) {
      for (const spec of specifiers(readFileSync(file, 'utf8'))) {
        if (!isAllowed(spec)) offenders.push(`${file}: ${spec}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('imports no network or child-process module', () => {
    const offenders: string[] = [];
    for (const file of files) {
      for (const spec of specifiers(readFileSync(file, 'utf8'))) {
        if (FORBIDDEN.has(spec)) offenders.push(`${file}: ${spec}`);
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

  it('scanner detects forbidden and unlisted specifiers', () => {
    const sample = `import {\n  a,\n} from 'node:http';\nimport b from 'left-pad';\nconst c = await import('node:net');\nexport * from './x.js';`;
    expect(specifiers(sample)).toEqual(
      expect.arrayContaining(['node:http', 'left-pad', 'node:net', './x.js']),
    );
    expect(isAllowed('left-pad')).toBe(false);
    expect(FORBIDDEN.has('node:http')).toBe(true);
  });
});
