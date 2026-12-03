// Property 17: Cancel restores the pre-run state and terminates the worker.
//
// Contract assumed (orchestrator decision, recorded by task 24.6):
//   - `src/model/run-state.ts` exports `RunState`, `RunEvent`, `initialRunState`, and a pure,
//     total `reduceRun(state, event)`. Events are discriminated by `type`: SELECTED {sel},
//     START {runId}, RESULT {runId, result}, FAILED {runId, message}, CANCEL, START_OVER.
//     `sel` is `{ file, memoFile, format }`, the shape IntakeTray reports through `onChange`.
//   - `src/components/App.tsx` exports `App`, which accepts an optional
//     `createClient?: typeof createWorkerClient` so that a fake client can be injected.
//   - The Start and Cancel controls are buttons named `strings.intake.startButton` and
//     `strings.intake.cancelButton`.
// Fails until those modules exist.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { classifyInput } from '@exhumed/core';
import { App } from '../../src/components/App.js';
import {
  initialRunState,
  reduceRun,
  type RunEvent,
  type RunState,
} from '../../src/model/run-state.js';
import { strings } from '../../src/strings.js';
import type { createWorkerClient, WorkerClient } from '../../src/worker/client.js';
import {
  arbAccessDescriptor,
  arbDbfDescriptor,
  arbMemoFile,
  buildFile,
  fireFileChange,
} from '../components/arbitraries.js';

afterEach(cleanup);

type Selection = Extract<RunEvent, { type: 'SELECTED' }>['sel'];

/** A selection as IntakeTray would report it: a file, an optional memo file, and the format. */
const arbSelection: fc.Arbitrary<Selection> = fc.oneof(
  fc.tuple(arbDbfDescriptor, fc.option(arbMemoFile, { nil: null })).map(([d, memo]) => ({
    file: buildFile(d),
    memoFile: memo === null ? null : buildFile(memo),
    format: 'DBF' as const,
  })),
  arbAccessDescriptor.map((d) => ({
    file: buildFile(d),
    memoFile: null,
    format: 'ACCESS' as const,
  })),
);

const arbRunId = fc.integer({ min: 1, max: 1_000_000 });

describe('Cancel restores the pre-run state', () => {
  // Feature: web-app, Property 17: Cancel restores the pre-run state and terminates the worker
  // **Validates: Requirements 4.4**
  it('START then CANCEL returns to the pre-START selecting state, and a late RESULT changes nothing', () => {
    fc.assert(
      fc.property(arbSelection, arbRunId, (sel, runId) => {
        const selecting = reduceRun(initialRunState, { type: 'SELECTED', sel });
        expect(selecting.phase).toBe('selecting');

        const running = reduceRun(selecting, { type: 'START', runId });
        expect(running.phase).toBe('running');

        const cancelled = reduceRun(running, { type: 'CANCEL' });
        expect(cancelled).toEqual(selecting);
        if (cancelled.phase !== 'selecting') throw new Error('expected the selecting phase');
        expect(cancelled.file).toBe(sel.file);
        expect(cancelled.memoFile).toBe(sel.memoFile);

        // A result for the cancelled run id arrives late. The payload is irrelevant:
        // the reducer must drop it on the run id alone.
        const late = {
          type: 'RESULT',
          runId,
          result: { kind: 'error', runId, message: 'late' },
        } as unknown as RunEvent;
        const after: RunState = reduceRun(cancelled, late);
        expect(after).toEqual(cancelled);
      }),
      { numRuns: 100 },
    );
  });

  // **Validates: Requirements 4.4**
  it('App: Cancel terminates the worker once, keeps the selection, and re-enables Start', async () => {
    const [descriptor] = fc.sample(arbDbfDescriptor, { numRuns: 1, seed: 17 });
    if (descriptor === undefined) throw new Error('no descriptor generated');

    const run = vi.fn(() => 1);
    const cancel = vi.fn();
    const fake: WorkerClient = { run, requestPreview: vi.fn(), cancel };
    const createClient: typeof createWorkerClient = () => fake;

    const file = buildFile(descriptor);
    const format = classifyInput(new Uint8Array(await file.arrayBuffer()));
    const facts = strings.intake.selectedFile(file.name, file.size, format);
    const verbatim = { exact: true, normalizer: (s: string) => s } as const;
    const startButton = (): HTMLButtonElement =>
      screen.getByRole<HTMLButtonElement>('button', { name: strings.intake.startButton });

    render(<App createClient={createClient} />);
    fireFileChange(screen.getByLabelText(strings.a11y.intakeFile), [file]);
    await screen.findByText(facts, verbatim);

    expect(startButton().disabled).toBe(false);
    fireEvent.click(startButton());
    await waitFor(() => expect(run).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: strings.intake.cancelButton }));
    await waitFor(() => expect(cancel).toHaveBeenCalledTimes(1));

    await screen.findByText(facts, verbatim);
    await waitFor(() => expect(startButton().disabled).toBe(false));
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledTimes(1);
  });
});
