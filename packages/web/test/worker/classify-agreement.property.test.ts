// Property 9: classification of the 19-byte prefix, of the full buffer, and the worker's
// dispatch all agree.
//
// The design has no main-thread classify helper in src/ (Requirement 3.1 calls Core's
// classifyInput on the prefix directly), so the prefix side uses core. The handler import
// below fails until task 18.6 creates src/worker/handler.ts.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { classifyInput } from '@exhumed/core';
import { createHandler } from '../../src/worker/handler.js';
import type { WorkerRequest } from '../../src/worker/handler.js';
import {
  MIN_CLASSIFY_LENGTH,
  arbBytes,
  arbClassifyBytes,
  arbDbfHeaderPlusRandomBody,
  arbDbfInput,
  arbTruncatedDbf,
  createCountingExhume,
  expectedFormat,
  toArrayBuffer,
} from './arbitraries.js';

const arbAnyBytes: fc.Arbitrary<Uint8Array> = fc.oneof(
  arbBytes(128),
  arbClassifyBytes,
  arbDbfInput.map((d) => d.bytes),
  arbTruncatedDbf,
  arbDbfHeaderPlusRandomBody,
);

describe('classification agreement', () => {
  // Feature: web-app, Property 9: Classification agrees between the 19-byte prefix and the full buffer
  // **Validates: Requirements 3.1, 3.2, 3.3**
  it('Property 9: prefix, full buffer, and worker dispatch name the same format', () => {
    fc.assert(
      fc.property(
        arbAnyBytes,
        fc.constantFrom<'DBF' | 'ACCESS' | null>(null, 'DBF', 'ACCESS'),
        (bytes, hint) => {
          const prefix = bytes.slice(0, MIN_CLASSIFY_LENGTH);
          const fromPrefix = classifyInput(prefix);
          const fromFull = classifyInput(bytes);
          expect(fromPrefix).toBe(fromFull);
          expect(fromFull).toBe(expectedFormat(bytes));

          const counting = createCountingExhume();
          const handle = createHandler(counting.deps);
          const request: WorkerRequest = {
            kind: 'run',
            runId: 1,
            format: hint,
            bytes: toArrayBuffer(bytes),
            memoBytes: null,
            stem: 'input',
          };
          handle(request);

          expect(counting.total()).toBe(1);
          expect(counting.accessCalls.length).toBe(fromPrefix === 'ACCESS' ? 1 : 0);
          expect(counting.dbfCalls.length).toBe(fromPrefix === 'DBF' ? 1 : 0);
        },
      ),
      { numRuns: 200 },
    );
  });
});
