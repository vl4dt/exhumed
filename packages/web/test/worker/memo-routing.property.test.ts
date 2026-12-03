// Feature: web-app, Property 11: Memo bytes reach only exhumeDbf, and only for a Dbf_Input.
// The design defines no note code for an ignored memo on an Access input, so none is asserted.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createHandler } from '../../src/worker/handler.js';
import type { WorkerRequest } from '../../src/worker/handler.js';
import { arbRunInput, createCountingExhume } from './arbitraries.js';

describe('Property 11: memo routing', () => {
  it('passes memo bytes only to exhumeDbf, only for DBF input with a memo file', () => {
    /**
     * **Validates: Requirements 3.6**
     */
    fc.assert(
      fc.property(arbRunInput, (input) => {
        const memoCopy = input.memoBytes === null ? null : new Uint8Array(input.memoBytes.slice(0));
        const counting = createCountingExhume();
        const handle = createHandler(counting.deps);
        const request: WorkerRequest = {
          kind: 'run',
          runId: 1,
          format: input.format,
          bytes: input.bytes,
          memoBytes: input.memoBytes,
          stem: input.stem,
        };
        handle(request);

        if (input.truth === 'ACCESS') {
          // Memo is ignored: exhumeAccess gets exactly one argument and exhumeDbf is not called.
          expect(counting.dbfCalls).toHaveLength(0);
          expect(counting.accessCalls).toHaveLength(1);
          expect(counting.accessCalls[0]?.argCount).toBe(1);
          return;
        }

        expect(counting.accessCalls).toHaveLength(0);
        expect(counting.dbfCalls).toHaveLength(1);
        const call = counting.dbfCalls[0];
        if (memoCopy === null) {
          // No memo file: no memo argument, or an explicit undefined.
          expect(call?.memo).toBeUndefined();
        } else {
          expect(call?.memo).toBeInstanceOf(Uint8Array);
          expect(Array.from(call?.memo ?? [])).toEqual(Array.from(memoCopy));
        }
      }),
      { numRuns: 200 },
    );
  });
});
