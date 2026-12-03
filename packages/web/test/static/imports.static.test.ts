// Static check of the web import rules (requirement 18.1). Import specifiers are
// read from source text, so no module is loaded or executed.
//   1. Outside the worker file, src/ imports only @exhumed/core, react, react-dom
//      (and subpaths), relative paths, and local assets.
//   2. Only src/worker/exhume.worker.ts imports exhumeDbf or exhumeAccess.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const srcRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../src');
const WORKER = 'worker/exhume.worker.ts';

// Replaces comments with spaces, keeping string and template contents and offsets.
function stripComments(source: string): string {
  let out = '';
  let i = 0;
  while (i < source.length) {
    const c = source.charAt(i);
    const next = source.charAt(i + 1);
    if (c === '/' && next === '/') {
      while (i < source.length && source.charAt(i) !== '\n') {
        out += ' ';
        i++;
      }
    } else if (c === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2);
      const stop = end === -1 ? source.length : end + 2;
      out += source.slice(i, stop).replace(/[^\n]/g, ' ');
      i = stop;
    } else if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < source.length && source.charAt(j) !== c) {
        j += source.charAt(j) === '\\' ? 2 : 1;
      }
      out += source.slice(i, j + 1);
      i = j + 1;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

interface Reference {
  specifier: string;
  /** Text between `import`/`export` and the specifier; empty for other forms. */
  clause: string;
  kind: 'static' | 'dynamic' | 'url';
}

function findReferences(source: string): Reference[] {
  const code = stripComments(source);
  const refs: Reference[] = [];
  // import ... from 'x', export ... from 'x', type-only and multi-line forms.
  for (const m of code.matchAll(
    /\b(?:import|export)\s+((?:type\s+)?[^'"`;()]*?)\s*\bfrom\s*(['"])([^'"\n]*)\2/g,
  )) {
    refs.push({ specifier: m[3] ?? '', clause: m[1] ?? '', kind: 'static' });
  }
  // import 'x' (side effect).
  for (const m of code.matchAll(/\bimport\s*(['"])([^'"\n]*)\1/g)) {
    refs.push({ specifier: m[2] ?? '', clause: '', kind: 'static' });
  }
  // import('x') and import<...>('x') style calls, require('x').
  for (const m of code.matchAll(/\b(?:import|require)\s*\(\s*(['"])([^'"\n]*)\1/g)) {
    refs.push({ specifier: m[2] ?? '', clause: '', kind: 'dynamic' });
  }
  // new URL('x', import.meta.url) worker and asset references.
  for (const m of code.matchAll(/\bnew\s+URL\s*\(\s*(['"])([^'"\n]*)\1\s*,\s*import\.meta\.url/g)) {
    refs.push({ specifier: m[2] ?? '', clause: '', kind: 'url' });
  }
  return refs;
}

function isAllowedSpecifier(spec: string): boolean {
  if (spec === '.' || spec === '..' || spec.startsWith('./') || spec.startsWith('../')) {
    return true;
  }
  return /^(?:@exhumed\/core|react|react-dom)(?:\/[^\s]*)?$/.test(spec);
}

function isCore(spec: string): boolean {
  return /^@exhumed\/core(?:\/|$)/.test(spec);
}

const PARSERS = '(?:exhumeDbf|exhumeAccess)';

// Reports each way a file reaches exhumeDbf or exhumeAccess from @exhumed/core.
function parserUses(source: string): string[] {
  const code = stripComments(source);
  const uses: string[] = [];
  const refs = findReferences(source).filter((r) => isCore(r.specifier));
  const parserWord = new RegExp(`\\b${PARSERS}\\b`);
  for (const ref of refs) {
    if (ref.kind === 'static') {
      if (parserWord.test(ref.clause)) uses.push(`named import: ${ref.clause.trim()}`);
      if (/^\*\s*$/.test(ref.clause.trim()) && code.includes('export')) {
        // `export * from` forwards every export, including the parsers.
        if (new RegExp(`\\bexport\\s+\\*\\s*from\\s*['"]${ref.specifier}['"]`).test(code)) {
          uses.push('export * from @exhumed/core');
        }
      }
      for (const ns of ref.clause.matchAll(/\*\s*as\s+([A-Za-z_$][\w$]*)/g)) {
        const name = (ns[1] ?? '').replace(/\$/g, '\\$');
        const member = new RegExp(
          `\\b${name}\\s*(?:\\?\\.|\\.)\\s*${PARSERS}\\b|\\b${name}\\s*(?:\\?\\.)?\\[\\s*['"]${PARSERS}['"]`,
        );
        const destructure = new RegExp(`\\{[^}]*\\b${PARSERS}\\b[^}]*\\}\\s*=\\s*${name}\\b`);
        if (member.test(code) || destructure.test(code)) uses.push(`namespace ${ns[1]} member`);
      }
    }
  }
  // Dynamic import of core: member access on the result or destructuring of it.
  const dynMember = new RegExp(
    `\\bimport\\s*\\(\\s*['"]@exhumed/core(?:/[^'"]*)?['"]\\s*\\)\\s*\\)?\\s*(?:\\?\\.|\\.)\\s*${PARSERS}\\b`,
  );
  const dynDestructure = new RegExp(
    `\\{[^}]*\\b${PARSERS}\\b[^}]*\\}\\s*=\\s*(?:await\\s+)?import\\s*\\(\\s*['"]@exhumed/core`,
  );
  if (dynMember.test(code) || dynDestructure.test(code)) uses.push('dynamic import member');
  // Dynamic import bound to a name, then used as a namespace.
  for (const m of code.matchAll(
    /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:await\s+)?import\s*\(\s*['"]@exhumed\/core/g,
  )) {
    const name = (m[1] ?? '').replace(/\$/g, '\\$');
    if (new RegExp(`\\b${name}\\s*(?:\\?\\.|\\.)\\s*${PARSERS}\\b`).test(code)) {
      uses.push(`dynamic namespace ${m[1]} member`);
    }
  }
  return uses;
}

function disallowedSpecifiers(source: string): string[] {
  return findReferences(source)
    .map((r) => r.specifier)
    .filter((s) => !isAllowedSpecifier(s));
}

function listSources(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listSources(full));
    else if (/\.(?:ts|tsx)$/.test(entry.name)) files.push(full);
  }
  return files.sort();
}

describe('web import boundaries (18.1)', () => {
  const files = listSources(srcRoot).map((full) => ({
    rel: relative(srcRoot, full).split('\\').join('/'),
    source: readFileSync(full, 'utf8'),
  }));
  const others = files.filter((f) => f.rel !== WORKER);

  it('matches at least one source file outside the worker', () => {
    expect(others.length).toBeGreaterThan(0);
  });

  it('imports only core, react, react-dom, relative paths, and local assets outside the worker', () => {
    const violations = others.flatMap((f) =>
      disallowedSpecifiers(f.source).map((s) => `${f.rel}: ${s}`),
    );
    expect(violations).toEqual([]);
  });

  it('imports exhumeDbf and exhumeAccess only in the worker file', () => {
    const violations = others.flatMap((f) => parserUses(f.source).map((u) => `${f.rel}: ${u}`));
    expect(violations).toEqual([]);
  });
});

describe('import scanner self-check', () => {
  it.each([
    ['named import', `import { exhumeDbf } from '@exhumed/core';`],
    ['aliased named import', `import { exhumeAccess as open } from '@exhumed/core';`],
    ['type-only named import', `import type { exhumeDbf } from '@exhumed/core';`],
    ['multi-line named import', `import {\n  type Foo,\n  exhumeDbf,\n} from "@exhumed/core";`],
    ['re-export', `export { exhumeAccess } from '@exhumed/core';`],
    ['export star', `export * from '@exhumed/core';`],
    ['namespace member', `import * as core from '@exhumed/core';\ncore.exhumeDbf(b);`],
    ['namespace optional member', `import * as core from '@exhumed/core';\ncore?.exhumeDbf(b);`],
    ['namespace bracket member', `import * as c from '@exhumed/core';\nc['exhumeAccess'](b);`],
    [
      'namespace destructure',
      `import * as core from '@exhumed/core';\nconst { exhumeDbf } = core;`,
    ],
    ['dynamic member', `const f = (await import('@exhumed/core')).exhumeDbf;`],
    ['dynamic destructure', `const { exhumeAccess } = await import('@exhumed/core');`],
    ['dynamic namespace', `const m = await import('@exhumed/core');\nm.exhumeAccess(b);`],
  ])('flags parser use: %s', (_name, snippet) => {
    expect(parserUses(snippet).length).toBeGreaterThan(0);
  });

  it.each([
    ['type imports', `import type { ParseResult, Diagnostic } from '@exhumed/core';`],
    ['option types', `import { type ExhumeDbfOptions } from '@exhumed/core';`],
    ['namespace unrelated member', `import * as core from '@exhumed/core';\ncore.buildReport(x);`],
    ['comment mention', `// exhumeDbf\nimport { x } from '@exhumed/core';`],
    ['unrelated package', `import { exhumeDbf } from './local';`],
  ])('does not flag parser use: %s', (_name, snippet) => {
    expect(parserUses(snippet)).toEqual([]);
  });

  it.each([
    ['static', `import fs from 'node:fs';`],
    ['side effect', `import 'lodash';`],
    ['type-only', `import type { X } from 'vite/client';`],
    ['multi-line', `import {\n  a,\n  b,\n} from '@exhumed/cli';`],
    ['export from', `export { x } from 'packages/cli';`],
    ['dynamic', `const m = await import('fs');`],
    ['worker URL', `new Worker(new URL('/abs/w.js', import.meta.url));`],
    ['core lookalike', `import x from '@exhumed/core-extra';`],
    ['react lookalike', `import x from 'react-native';`],
  ])('flags a disallowed specifier: %s', (_name, snippet) => {
    expect(disallowedSpecifiers(snippet)).toHaveLength(1);
  });

  it.each([
    ['core', `import { a } from '@exhumed/core';`],
    ['core subpath', `import { a } from '@exhumed/core/report';`],
    ['react', `import { useState } from 'react';`],
    ['react-dom subpath', `import { createRoot } from 'react-dom/client';`],
    ['relative', `import a from './a';\nimport b from '../b';`],
    ['local asset', `import css from './app.css';\nimport u from './logo.svg?url';`],
    ['worker URL', `new Worker(new URL('./worker/exhume.worker.ts', import.meta.url));`],
    ['dynamic relative', `const m = await import('./lazy');`],
    ['comment', `// import x from 'lodash';\n/* import y from 'fs'; */`],
  ])('accepts an allowed specifier: %s', (_name, snippet) => {
    expect(disallowedSpecifiers(snippet)).toEqual([]);
  });
});
