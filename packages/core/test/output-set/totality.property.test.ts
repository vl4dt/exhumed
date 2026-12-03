import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { buildOutputSet, outputStem } from '../../src/output-set.js';
import {
  arbFrozenHostileOutputSetInput,
  arbHostileFileName,
  arbHostileOutputSetInput,
} from './hostile-arbitraries.js';
import { arbOutputSetCase } from './arbitraries.js';

const RUNS = { numRuns: 100 };

/** Arbitrary strings of every flavour the stem rule might meet. */
const arbAnyString: fc.Arbitrary<string> = fc.oneof(
  arbHostileFileName,
  fc.string({ maxLength: 64 }),
  fc.string({ unit: 'binary', maxLength: 64 }),
);

/** Structural check on a result without assuming it is correct. */
function expectWellFormed(result: unknown): void {
  expect(result).toBeTypeOf('object');
  expect(result).not.toBeNull();
  const r = result as { ok?: unknown; files?: unknown; reason?: unknown };
  if (r.ok === true) {
    expect(Array.isArray(r.files)).toBe(true);
    for (const file of r.files as unknown[]) {
      const f = file as { name?: unknown; text?: unknown };
      expect(typeof f.name).toBe('string');
      expect((f.name as string).length).toBeGreaterThan(0);
      expect(typeof f.text === 'string' || f.text instanceof Uint8Array).toBe(true);
    }
  } else {
    expect(r.ok).toBe(false);
    expect(typeof r.reason).toBe('string');
  }
}

describe('outputStem totality', () => {
  // Feature: web-app, Property 6: outputStem and buildOutputSet are total and non-mutating
  // Validates: Requirements 6.10
  it('is total, returns a string, and is idempotent for any string', () => {
    fc.assert(
      fc.property(arbAnyString, (name) => {
        const first = outputStem(name);
        expect(typeof first).toBe('string');
        expect(outputStem(name)).toBe(first);
      }),
      RUNS,
    );
  });
});

describe('buildOutputSet totality and non-mutation', () => {
  // Feature: web-app, Property 6: outputStem and buildOutputSet are total and non-mutating
  // Validates: Requirements 6.10
  it('returns a well-formed result for hostile input', () => {
    fc.assert(
      fc.property(arbAnyString, arbHostileOutputSetInput, (stem, input) => {
        expectWellFormed(buildOutputSet(stem, input));
      }),
      RUNS,
    );
  });

  // Feature: web-app, Property 6: outputStem and buildOutputSet are total and non-mutating
  // Validates: Requirements 6.10
  it('returns a well-formed result for real exhumations', () => {
    fc.assert(
      fc.property(arbOutputSetCase, (c) => {
        expectWellFormed(buildOutputSet(outputStem(c.fileName), c.input));
      }),
      RUNS,
    );
  });

  // Feature: web-app, Property 6: outputStem and buildOutputSet are total and non-mutating
  // Validates: Requirements 6.10
  it('gives deeply equal results when called twice on the same input', () => {
    fc.assert(
      fc.property(arbAnyString, arbHostileOutputSetInput, (stem, input) => {
        const first = buildOutputSet(stem, input);
        const second = buildOutputSet(stem, input);
        expect(second).toEqual(first);
      }),
      RUNS,
    );
  });

  // Feature: web-app, Property 6: outputStem and buildOutputSet are total and non-mutating
  // Validates: Requirements 6.10
  it('leaves hostile input deeply equal to a clone taken before the call', () => {
    fc.assert(
      fc.property(arbAnyString, arbHostileOutputSetInput, (stem, input) => {
        const before = structuredClone(input);
        buildOutputSet(stem, input);
        expect(input).toEqual(before);
      }),
      RUNS,
    );
  });

  // Feature: web-app, Property 6: outputStem and buildOutputSet are total and non-mutating
  // Validates: Requirements 6.10
  it('leaves real exhumations, including typed-array contents, unchanged', () => {
    fc.assert(
      fc.property(arbOutputSetCase, (c) => {
        const before = structuredClone(c.input);
        buildOutputSet(outputStem(c.fileName), c.input);
        expect(c.input).toEqual(before);
      }),
      RUNS,
    );
  });

  // Feature: web-app, Property 6: outputStem and buildOutputSet are total and non-mutating
  // Validates: Requirements 6.10
  it('returns a result for frozen input and leaves it unchanged', () => {
    fc.assert(
      fc.property(arbAnyString, arbFrozenHostileOutputSetInput, (stem, input) => {
        const before = structuredClone(input);
        expectWellFormed(buildOutputSet(stem, input));
        expect(input).toEqual(before);
      }),
      RUNS,
    );
  });
});
