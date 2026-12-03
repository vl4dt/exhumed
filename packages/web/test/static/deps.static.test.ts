// Static check of the dependency surface (requirements 18.3, 18.4).
//
// Bundle check: the resolved runtime dependency closure of @exhumed/web is read from
// package-lock.json instead of dist/. The lockfile is committed and deterministic, while
// dist/ may be absent or stale, which would make the test skip or pass on old output.
// Every runtime package that can reach the bundle appears in this closure.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const webRoot = resolve(here, '../..');
const repoRoot = resolve(webRoot, '../..');

// Source: .kiro/steering/tech.md, "Allowed dependencies" (web dev list plus the shared
// dev tools). Hard-coded on purpose; the markdown is not parsed.
const APPROVED_WEB_DEV_DEPENDENCIES: readonly string[] = [
  'vite',
  '@vitejs/plugin-react',
  '@types/react',
  '@types/react-dom',
  'jsdom',
  '@testing-library/react',
  '@testing-library/dom',
  'playwright',
  'axe-core',
  '@types/node',
  'typescript',
  'vitest',
  'fast-check',
];

const ALLOWED_BUNDLE_PACKAGES: readonly string[] = [
  '@exhumed/core',
  'react',
  'react-dom',
  'scheduler',
];

interface Manifest {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
}

interface LockEntry extends Manifest {
  link?: boolean;
  resolved?: string;
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function readManifest(path: string): Manifest {
  const parsed = readJson(path);
  expect(typeof parsed).toBe('object');
  expect(parsed).not.toBeNull();
  return parsed as Manifest;
}

function readLock(): Record<string, LockEntry> {
  const lock = readJson(resolve(repoRoot, 'package-lock.json')) as {
    packages?: Record<string, LockEntry>;
  };
  expect(lock.packages).toBeDefined();
  return lock.packages ?? {};
}

// Resolve `name` as node would: nearest node_modules walking up from `fromPath`.
function lockLookup(
  packages: Record<string, LockEntry>,
  fromPath: string,
  name: string,
): string | undefined {
  let base = fromPath;
  for (;;) {
    const candidate = base === '' ? `node_modules/${name}` : `${base}/node_modules/${name}`;
    if (candidate in packages) return candidate;
    if (base === '') return undefined;
    const idx = base.lastIndexOf('/node_modules/');
    base = idx === -1 ? '' : base.slice(0, idx);
  }
}

function runtimeClosure(packages: Record<string, LockEntry>, rootPath: string): string[] {
  const names = new Set<string>();
  const seen = new Set<string>();
  const queue: string[] = [rootPath];
  while (queue.length > 0) {
    const path = queue.pop() as string;
    if (seen.has(path)) continue;
    seen.add(path);
    const entry = packages[path];
    if (entry === undefined) continue;
    const direct = { ...entry.dependencies, ...entry.optionalDependencies };
    for (const name of Object.keys(direct)) {
      names.add(name);
      const found = lockLookup(packages, path, name);
      if (found === undefined) continue;
      const target = packages[found];
      // Workspace links point at their package directory, e.g. packages/core.
      queue.push(target?.link === true && target.resolved !== undefined ? target.resolved : found);
    }
  }
  return [...names].sort();
}

describe('web dependency surface', () => {
  it('runtime dependencies are exactly @exhumed/core, react, react-dom', () => {
    const deps = readManifest(resolve(webRoot, 'package.json')).dependencies;
    expect(typeof deps).toBe('object');
    expect(Object.keys(deps ?? {}).sort()).toEqual(['@exhumed/core', 'react', 'react-dom']);
  });

  it('devDependencies are a subset of the approved list in tech.md', () => {
    const dev = readManifest(resolve(webRoot, 'package.json')).devDependencies ?? {};
    const unexpected = Object.keys(dev).filter(
      (name) => !APPROVED_WEB_DEV_DEPENDENCIES.includes(name),
    );
    expect(unexpected).toEqual([]);
  });

  it('core declares no runtime, peer, or optional dependencies', () => {
    const core = readManifest(resolve(repoRoot, 'packages/core/package.json'));
    expect(Object.keys(core.dependencies ?? {})).toEqual([]);
    expect(Object.keys(core.peerDependencies ?? {})).toEqual([]);
    expect(Object.keys(core.optionalDependencies ?? {})).toEqual([]);
  });

  it('the resolved runtime dependency tree of @exhumed/web stays within the allowed set', () => {
    const packages = readLock();
    expect(packages['packages/web']).toBeDefined();
    const closure = runtimeClosure(packages, 'packages/web');
    expect(closure.filter((name) => !ALLOWED_BUNDLE_PACKAGES.includes(name))).toEqual([]);
    // Guard against a vacuous walk: the closure must reach react-dom's own dependency.
    expect(closure).toContain('scheduler');
  });
});
