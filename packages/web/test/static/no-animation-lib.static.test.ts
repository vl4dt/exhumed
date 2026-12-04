// Static check that the web package carries no animation, CSS-framework, icon-font,
// router or state-library package (requirement 15.11). Both dependency tables of
// package.json and every import specifier in src/ are checked against a denylist.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const srcRoot = resolve(here, '../../src');
const packageJsonPath = resolve(here, '../../package.json');

// Each entry: [category, matcher over a bare package name].
const DENYLIST: ReadonlyArray<readonly [string, RegExp]> = [
  ['animation', /^(?:framer-motion|motion|react-spring|gsap|animejs|react-transition-group)$/],
  ['animation', /^@react-spring\//],
  ['animation', /^lottie/],
  ['css-framework', /^(?:tailwindcss|bootstrap|bulma|antd|styled-components)$/],
  ['css-framework', /^@(?:mui|chakra-ui|emotion)\//],
  ['icon-font', /^(?:font-awesome|material-icons|react-icons)$/],
  ['icon-font', /^@fortawesome\//],
  ['router', /^react-router/],
  ['router', /^(?:@tanstack\/router|wouter)$/],
  ['state-library', /^(?:redux|zustand|jotai|recoil|xstate)$/],
  ['state-library', /^@reduxjs\//],
  ['state-library', /^mobx/],
];

/** Returns the denylist category of a bare package name, or undefined. */
function deniedCategory(name: string): string | undefined {
  return DENYLIST.find(([, re]) => re.test(name))?.[0];
}

/** Reduces an import specifier to its package name; undefined for relative paths. */
function packageName(spec: string): string | undefined {
  if (spec === '.' || spec === '..' || spec.startsWith('./') || spec.startsWith('../')) {
    return undefined;
  }
  if (spec.startsWith('/')) return undefined;
  const parts = spec.split('/');
  if (spec.startsWith('@')) return parts.slice(0, 2).join('/');
  return parts[0];
}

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

function findSpecifiers(source: string): string[] {
  const code = stripComments(source);
  const specs: string[] = [];
  for (const m of code.matchAll(
    /\b(?:import|export)\s+((?:type\s+)?[^'"`;()]*?)\s*\bfrom\s*(['"])([^'"\n]*)\2/g,
  )) {
    specs.push(m[3] ?? '');
  }
  for (const m of code.matchAll(/\bimport\s*(['"])([^'"\n]*)\1/g)) specs.push(m[2] ?? '');
  for (const m of code.matchAll(/\b(?:import|require)\s*\(\s*(['"])([^'"\n]*)\1/g)) {
    specs.push(m[2] ?? '');
  }
  return specs;
}

function deniedImports(source: string): string[] {
  return findSpecifiers(source).filter((spec) => {
    const name = packageName(spec);
    return name !== undefined && deniedCategory(name) !== undefined;
  });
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

function dependencyNames(json: unknown, table: string): string[] {
  if (typeof json !== 'object' || json === null) return [];
  const value: unknown = (json as Record<string, unknown>)[table];
  if (typeof value !== 'object' || value === null) return [];
  return Object.keys(value);
}

describe('no animation, CSS-framework, icon-font, router or state library (15.11)', () => {
  const manifest: unknown = JSON.parse(readFileSync(packageJsonPath, 'utf8'));

  it.each(['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'])(
    'lists no denied package in %s',
    (table) => {
      const violations = dependencyNames(manifest, table)
        .map((name) => [name, deniedCategory(name)] as const)
        .filter(([, category]) => category !== undefined)
        .map(([name, category]) => `${table}: ${name} (${category})`);
      expect(violations).toEqual([]);
    },
  );

  it('reads at least one dependency from package.json', () => {
    expect(dependencyNames(manifest, 'dependencies').length).toBeGreaterThan(0);
    expect(dependencyNames(manifest, 'devDependencies').length).toBeGreaterThan(0);
  });

  it('imports no denied package from any source file', () => {
    const files = listSources(srcRoot);
    expect(files.length).toBeGreaterThan(0);
    const violations = files.flatMap((full) =>
      deniedImports(readFileSync(full, 'utf8')).map(
        (spec) => `${relative(srcRoot, full).split('\\').join('/')}: ${spec}`,
      ),
    );
    expect(violations).toEqual([]);
  });
});

describe('denylist matcher self-check', () => {
  it.each([
    ['framer-motion', 'animation'],
    ['motion', 'animation'],
    ['react-spring', 'animation'],
    ['@react-spring/web', 'animation'],
    ['gsap', 'animation'],
    ['animejs', 'animation'],
    ['lottie-web', 'animation'],
    ['lottie-react', 'animation'],
    ['react-transition-group', 'animation'],
    ['tailwindcss', 'css-framework'],
    ['bootstrap', 'css-framework'],
    ['bulma', 'css-framework'],
    ['@mui/material', 'css-framework'],
    ['@chakra-ui/react', 'css-framework'],
    ['antd', 'css-framework'],
    ['styled-components', 'css-framework'],
    ['@emotion/react', 'css-framework'],
    ['font-awesome', 'icon-font'],
    ['@fortawesome/fontawesome-free', 'icon-font'],
    ['material-icons', 'icon-font'],
    ['react-icons', 'icon-font'],
    ['react-router', 'router'],
    ['react-router-dom', 'router'],
    ['@tanstack/router', 'router'],
    ['wouter', 'router'],
    ['redux', 'state-library'],
    ['@reduxjs/toolkit', 'state-library'],
    ['zustand', 'state-library'],
    ['jotai', 'state-library'],
    ['recoil', 'state-library'],
    ['mobx', 'state-library'],
    ['mobx-react', 'state-library'],
    ['xstate', 'state-library'],
  ])('denies %s as %s', (name, category) => {
    expect(deniedCategory(name)).toBe(category);
  });

  it.each([
    '@exhumed/core',
    'react',
    'react-dom',
    '@types/react',
    '@testing-library/react',
    'vite',
    'vitest',
    'playwright',
    'fast-check',
    'axe-core',
    '@vitejs/plugin-react',
    'motionless',
    '@tanstack/query',
  ])('allows %s', (name) => {
    expect(deniedCategory(name)).toBeUndefined();
  });

  it.each([
    ['static', `import { motion } from 'framer-motion';`],
    ['side effect', `import 'bootstrap/dist/css/bootstrap.css';`],
    ['type-only', `import type { Store } from 'redux';`],
    ['multi-line', `import {\n  a,\n  b,\n} from '@mui/material/Button';`],
    ['export from', `export { x } from 'zustand/middleware';`],
    ['dynamic', `const m = await import('gsap');`],
    ['require', `const m = require('wouter');`],
    ['scoped subpath', `import x from '@emotion/styled/base';`],
  ])('flags a denied import: %s', (_name, snippet) => {
    expect(deniedImports(snippet)).toHaveLength(1);
  });

  it.each([
    ['core', `import { a } from '@exhumed/core';`],
    ['react', `import { useState } from 'react';`],
    ['react-dom subpath', `import { createRoot } from 'react-dom/client';`],
    ['relative', `import a from './gsap';\nimport b from '../redux';`],
    ['comment', `// import x from 'gsap';\n/* import y from 'zustand'; */`],
  ])('accepts an allowed import: %s', (_name, snippet) => {
    expect(deniedImports(snippet)).toEqual([]);
  });
});
