import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Validates: Requirements 8.1
const ALLOWED_DEV_DEPENDENCIES: readonly string[] = [
  'typescript',
  'vitest',
  'fast-check',
  'eslint',
  'typescript-eslint',
  'prettier',
  '@types/node',
];

function readManifest(): { dependencies?: unknown; devDependencies?: unknown } {
  const text = readFileSync(new URL('../../package.json', import.meta.url), 'utf8');
  const parsed: unknown = JSON.parse(text);
  expect(typeof parsed).toBe('object');
  expect(parsed).not.toBeNull();
  return parsed as { dependencies?: unknown; devDependencies?: unknown };
}

describe('cli dependency surface', () => {
  it('runtime dependencies are exactly @exhumed/core', () => {
    const deps = readManifest().dependencies;
    expect(typeof deps).toBe('object');
    expect(Object.keys(deps as object)).toEqual(['@exhumed/core']);
  });

  it('devDependencies are within the allow-list', () => {
    const dev = readManifest().devDependencies;
    if (dev === undefined) return;
    expect(typeof dev).toBe('object');
    const unexpected = Object.keys(dev as object).filter(
      (name) => !ALLOWED_DEV_DEPENDENCIES.includes(name),
    );
    expect(unexpected).toEqual([]);
  });
});
