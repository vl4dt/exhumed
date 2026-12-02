import { describe, expect, it, inject } from 'vitest';

describe('zero runtime dependencies', () => {
  it('packages/core/package.json has no runtime dependencies', () => {
    const parsed: unknown = JSON.parse(inject('packageJsonText'));
    expect(typeof parsed).toBe('object');
    expect(parsed).not.toBeNull();
    const deps = (parsed as { dependencies?: unknown }).dependencies;
    if (deps === undefined) return;
    expect(typeof deps).toBe('object');
    expect(Object.keys(deps as object)).toEqual([]);
  });
});
