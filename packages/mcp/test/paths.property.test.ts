import { posix, relative, resolve } from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { resolveWithinRoot } from '../src/paths.js';

// Feature: mcp, Property 14: Path resolution accepts only descendants of the allowed root
// **Validates: Requirements 6.2, 6.3**

const arbName = fc.stringMatching(/^[a-z0-9_-]{1,8}$/);
const arbRoot = fc
  .array(arbName, { minLength: 1, maxLength: 4 })
  .map((parts) => `/${parts.join('/')}`);
const arbSeparator = fc.constantFrom('/', '//', '///');
const arbDescendant = fc.array(arbName, { minLength: 0, maxLength: 5 });

/** Inserts `x/..` detours and doubled separators without changing the target. */
function noisy(segments: string[], detours: string[], sep: string): string {
  const parts: string[] = [];
  for (const detour of detours) parts.push(detour, '..');
  parts.push(...segments, '.');
  return parts.join(sep);
}

function isWithin(root: string, candidate: string): boolean {
  const rel = relative(root, candidate);
  return rel === '' || (!rel.startsWith('..') && !posix.isAbsolute(rel));
}

describe('Property 14: path resolution', () => {
  it('accepts a known descendant and resolves to the same location despite detours and separators', () => {
    fc.assert(
      fc.property(
        arbRoot,
        arbDescendant,
        fc.array(arbName, { maxLength: 3 }),
        arbSeparator,
        (root, segments, detours, sep) => {
          const result = resolveWithinRoot(root, noisy(segments, detours, sep));
          expect(result).toEqual({ ok: true, realPath: resolve(root, ...segments) });
        },
      ),
    );
  });

  it('accepts an absolute path that lies under the root', () => {
    fc.assert(
      fc.property(arbRoot, arbDescendant, (root, segments) => {
        const target = resolve(root, ...segments);
        expect(resolveWithinRoot(root, target)).toEqual({ ok: true, realPath: target });
      }),
    );
  });

  it('rejects with outside_root when `..` segments climb above the root', () => {
    fc.assert(
      fc.property(
        arbRoot,
        arbDescendant,
        fc.integer({ min: 1, max: 3 }),
        arbDescendant,
        (root, inside, extra, tail) => {
          const ups = Array<string>(inside.length + extra).fill('..');
          const supplied = [...inside, ...ups, ...tail].join('/');
          // Ensure the climb really leaves the root: first leave exceeds depth.
          const expected = resolve(root, supplied);
          fc.pre(!isWithin(root, expected));
          const result = resolveWithinRoot(root, supplied);
          expect(result).toEqual({ ok: false, reason: 'outside_root', suppliedPath: supplied });
        },
      ),
    );
  });

  it('rejects an absolute path outside the root, including a sibling sharing the root name prefix', () => {
    fc.assert(
      fc.property(arbRoot, arbName, arbDescendant, (root, suffix, segments) => {
        const sibling = `${root}${suffix}`;
        for (const outside of [resolve(sibling, ...segments), '/', '/etc/passwd']) {
          fc.pre(!isWithin(root, outside));
          const result = resolveWithinRoot(root, outside);
          expect(result).toEqual({ ok: false, reason: 'outside_root', suppliedPath: outside });
        }
      }),
    );
  });

  it('for any string, accepts only the root or a descendant and otherwise rejects with outside_root', () => {
    fc.assert(
      fc.property(arbRoot, fc.string({ maxLength: 40 }), (root, supplied) => {
        const result = resolveWithinRoot(root, supplied);
        if (result.ok) {
          expect(isWithin(root, result.realPath)).toBe(true);
        } else {
          expect(result.reason).toBe('outside_root');
          expect(result.suppliedPath).toBe(supplied);
        }
      }),
    );
  });

  it('accepts the root itself for empty and dot paths', () => {
    expect(resolveWithinRoot('/srv/data', '')).toEqual({ ok: true, realPath: '/srv/data' });
    expect(resolveWithinRoot('/srv/data', '.')).toEqual({ ok: true, realPath: '/srv/data' });
  });
});
