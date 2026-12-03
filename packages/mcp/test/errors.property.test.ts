import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  containsBannedTermOrPunctuation,
  internalError,
  notFoundError,
  outputDirectoryMissingError,
  outputExistsError,
  outputIsSymlinkError,
  outputUnwritableError,
  outsideRootError,
  pathFailureError,
  unreadableError,
  withErrorBoundary,
} from '../src/errors.js';

// Feature: mcp, Property 15: Error text never contains the caught exception's message, stack, or file contents
// **Validates: Requirements 7.1, 7.3, 7.5**

/**
 * Every generated secret starts with this marker, which appears in no fixed
 * sentence, so a substring match means the secret leaked.
 */
const MARKER = '\u2063SECRET\u2063';

const arbSecret = fc.string({ maxLength: 40 }).map((s) => `${MARKER}${s}`);

const arbThrowable: fc.Arbitrary<unknown> = fc.oneof(
  fc
    .tuple(arbSecret, arbSecret)
    .map(([message, stack]) => Object.assign(new Error(message), { stack })),
  arbSecret,
  fc.integer(),
  fc.constant(undefined),
  fc.constant(null),
  arbSecret.map((message) => ({ message })),
);

/** Paths from a safe alphabet, so banned-term scanning sees only template text. */
const arbSafePath = fc.stringMatching(/^[xqz0-9_.\-/]{1,30}$/);

function textOf(result: CallToolResult): string {
  return result.content.map((block) => (block.type === 'text' ? block.text : '')).join('');
}

describe('Property 15: error text safety', () => {
  it('maps any thrown value to the fixed internal-error result without its message or stack', async () => {
    await fc.assert(
      fc.asyncProperty(arbThrowable, async (thrown) => {
        const wrapped = withErrorBoundary(async () => {
          throw thrown;
        });
        const result = await wrapped();
        expect(result).toEqual(internalError());
        expect(result.isError).toBe(true);
        expect(textOf(result)).not.toContain(MARKER);
      }),
      { numRuns: 100 },
    );
  });

  it('maps any rejected promise to the fixed internal-error result', async () => {
    await fc.assert(
      fc.asyncProperty(arbThrowable, async (thrown) => {
        const wrapped = withErrorBoundary(() => Promise.reject(thrown));
        expect(await wrapped()).toEqual(internalError());
      }),
      { numRuns: 100 },
    );
  });

  it('does not leak file contents read before a failure', async () => {
    await fc.assert(
      fc.asyncProperty(arbSecret, arbSafePath, async (contents, path) => {
        const wrapped = withErrorBoundary(async (suppliedPath: string) => {
          const text = `${suppliedPath}:${contents}`;
          throw new Error(`parse failed near ${text}`);
        });
        const result = await wrapped(path);
        const text = textOf(result);
        expect(result.isError).toBe(true);
        expect(text).not.toContain(MARKER);
        expect(result).toEqual(internalError());
      }),
      { numRuns: 100 },
    );
  });

  it('builds path-naming errors only from the supplied path and fixed text', () => {
    const builders = [
      outsideRootError,
      notFoundError,
      unreadableError,
      outputExistsError,
      outputDirectoryMissingError,
      outputIsSymlinkError,
      outputUnwritableError,
    ];
    fc.assert(
      fc.property(fc.constantFrom(...builders), arbSafePath, (build, path) => {
        const result = build(path);
        const text = textOf(result);
        expect(result.isError).toBe(true);
        expect(result.content).toHaveLength(1);
        expect(text).toContain(path);
        expect(text).not.toContain(MARKER);
        // Removing the supplied path leaves only fixed template text.
        expect(containsBannedTermOrPunctuation(text.replace(` Path: ${path}`, ''))).toBe(false);
      }),
      { numRuns: 100 },
    );
  });

  it('pathFailureError matches the dedicated builder for each reason', () => {
    fc.assert(
      fc.property(arbSafePath, (path) => {
        expect(pathFailureError('outside_root', path)).toEqual(outsideRootError(path));
        expect(pathFailureError('not_found', path)).toEqual(notFoundError(path));
        expect(pathFailureError('unreadable', path)).toEqual(unreadableError(path));
      }),
      { numRuns: 100 },
    );
  });
});
