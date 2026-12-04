// Property 16: exhumeDbf/exhumeAccess run exactly once per run, only in the worker.
// Validates: Requirement 4.2
// "Only in the worker" is covered statically by task 11.3; here the handler is checked to
// call the parsers once per 'run', never for 'preview', and never at module load.
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import type { WorkerRequest } from '../../src/worker/handler.js';
import { createHandler } from '../../src/worker/handler.js';
import { arbRunInput, arbSampleRunInput, createCountingExhume } from './arbitraries.js';
import type { RunInput } from './arbitraries.js';

const parserCalls = vi.hoisted(() => ({ count: 0 }));

vi.mock('@exhumed/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@exhumed/core')>();
  return {
    ...actual,
    exhumeDbf: (...args: Parameters<typeof actual.exhumeDbf>) => {
      parserCalls.count++;
      return actual.exhumeDbf(...args);
    },
    exhumeAccess: (...args: Parameters<typeof actual.exhumeAccess>) => {
      parserCalls.count++;
      return actual.exhumeAccess(...args);
    },
  };
});

// Each message gets its own copy: the handler may transfer or retain the buffers.
function runMessage(runId: number, input: RunInput): WorkerRequest {
  return {
    kind: 'run',
    runId,
    format: input.format,
    bytes: input.bytes.slice(0),
    memoBytes: input.memoBytes === null ? null : input.memoBytes.slice(0),
    stem: input.stem,
  };
}

const arbTableIndices = fc.array(fc.nat({ max: 20 }), { minLength: 0, maxLength: 4 });

describe('Property 16: parsers run exactly once per run', () => {
  // Feature: web-app, Property 16: `exhumeDbf`/`exhumeAccess` run exactly once per run, only in the worker
  it('one run makes one parser call, and later previews make none', () => {
    fc.assert(
      fc.property(arbRunInput, arbTableIndices, (input, indices) => {
        const counting = createCountingExhume();
        const handle = createHandler(counting.deps);

        handle(runMessage(1, input));
        expect(counting.total()).toBe(1);

        for (const tableIndex of indices) {
          handle({ kind: 'preview', runId: 1, tableIndex });
          expect(counting.total()).toBe(1);
        }
      }),
      { numRuns: 100 },
    );
  });

  // Feature: web-app, Property 16: `exhumeDbf`/`exhumeAccess` run exactly once per run, only in the worker
  it('one run over a sample file makes one parser call, and later previews make none', () => {
    fc.assert(
      fc.property(arbSampleRunInput, arbTableIndices, (input, indices) => {
        const counting = createCountingExhume();
        const handle = createHandler(counting.deps);

        handle(runMessage(1, input));
        expect(counting.total()).toBe(1);

        for (const tableIndex of indices) {
          handle({ kind: 'preview', runId: 1, tableIndex });
        }
        expect(counting.total()).toBe(1);
      }),
      { numRuns: 100 },
    );
  });

  // Feature: web-app, Property 16: `exhumeDbf`/`exhumeAccess` run exactly once per run, only in the worker
  it('a sequence of N runs makes exactly N parser calls, with previews interleaved', () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(arbRunInput, arbTableIndices), { minLength: 1, maxLength: 5 }),
        (runs) => {
          const counting = createCountingExhume();
          const handle = createHandler(counting.deps);

          runs.forEach(([input, indices], i) => {
            const runId = i + 1;
            handle(runMessage(runId, input));
            expect(counting.total()).toBe(runId);
            for (const tableIndex of indices) {
              handle({ kind: 'preview', runId, tableIndex });
            }
            expect(counting.total()).toBe(runId);
          });

          expect(counting.total()).toBe(runs.length);
        },
      ),
      { numRuns: 100 },
    );
  });

  it('importing the handler module makes no parser call', async () => {
    vi.resetModules();
    parserCalls.count = 0;
    await import('../../src/worker/handler.js');
    expect(parserCalls.count).toBe(0);
  });
});
