// Property 40: A worker failure is reported with the file's name and size, and offers recovery.
// (web-app, task 40.3; test-first, the strings and App wiring land in 40.6 and 40.7.)
//
// The fake client captures onMessage and delivers {kind:'error', runId, message} for the current
// run, which is what the real client sends for worker onerror, onmessageerror, a postMessage
// failure and a handler error response.
//
// numRuns is 30: each run mounts the whole App, selects a file through the DOM and waits for an
// async state change, so runs are slow. The generated space (name, size, message) is small in
// structure, and the arbitraries over-represent the hostile and boundary cases, so 30 runs
// reach them.
//
// **Validates: Requirements 17.3, 17.4**
import { cleanup, fireEvent, render, screen, waitFor, act } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { App } from '../../src/components/App.js';
import { printable } from '../../src/model/printable.js';
import { SIZE_LIMIT, strings } from '../../src/strings.js';
import type { createWorkerClient, WorkerClient } from '../../src/worker/client.js';
import type { WorkerResponse } from '../../src/worker/handler.js';
import { fireFileChange } from '../components/arbitraries.js';
import { arbFileName, arbFileSize, arbHostileError, arbWorkerErrorEvent } from './arbitraries.js';

afterEach(cleanup);

interface Harness {
  createClient: typeof createWorkerClient;
  deliver: (msg: WorkerResponse) => void;
  run: ReturnType<typeof vi.fn>;
}

function harness(): Harness {
  const run = vi.fn(() => 1);
  let deliver: (msg: WorkerResponse) => void = () => undefined;
  const fake: WorkerClient = { run, requestPreview: vi.fn(), cancel: vi.fn() };
  const createClient: typeof createWorkerClient = (onMessage) => {
    deliver = onMessage;
    return fake;
  };
  return { createClient, run, deliver: (msg) => deliver(msg) };
}

/** A File with the given name and reported size, kept at or under SIZE_LIMIT. */
function sizedFile(name: string, size: number): File {
  const file = new File([new Uint8Array(4)], name);
  Object.defineProperty(file, 'size', { value: Math.min(size, SIZE_LIMIT), configurable: true });
  return file;
}

const arbRawMessage: fc.Arbitrary<string> = fc.oneof(
  arbWorkerErrorEvent.map((e) => e.message),
  arbHostileError.map((e) => e.message),
);

describe('Property 40: worker failure report', () => {
  // Feature: web-app, Property 40: A worker failure is reported with the file's name and size, and offers recovery
  it('names the file and size, keeps raw text in closed details, and offers Start over', async () => {
    await fc.assert(
      fc.asyncProperty(arbFileName, arbFileSize, arbRawMessage, async (name, size, message) => {
        cleanup();
        const h = harness();
        render(<App createClient={h.createClient} />);
        const file = sizedFile(name, size);
        fireFileChange(screen.getByLabelText(strings.a11y.intakeFile), [file]);
        const start = screen.getByRole<HTMLButtonElement>('button', {
          name: strings.intake.startButton,
        });
        await waitFor(() => expect(start.disabled).toBe(false));
        fireEvent.click(start);
        await waitFor(() => expect(h.run).toHaveBeenCalledTimes(1));

        await act(async () => {
          h.deliver({ kind: 'error', runId: 1, message });
        });

        const alerts = await screen.findAllByRole('alert');
        expect(alerts).toHaveLength(1);
        const alert = alerts[0];
        if (alert === undefined) throw new Error('no alert');

        // Alert text, excluding the details element, is exactly the fixed sentence.
        const details = alert.querySelector('details.error-detail');
        expect(details).not.toBeNull();
        if (details === null) throw new Error('no details');
        expect((details as HTMLDetailsElement).open).toBe(false);
        expect(details.querySelector('summary')?.textContent).toBe(strings.errors.technicalDetail);
        const clone = alert.cloneNode(true) as HTMLElement;
        clone.querySelector('details.error-detail')?.remove();
        expect(clone.textContent).toBe(
          // file.name, not name: the File constructor turns a lone surrogate into U+FFFD, so the
          // app can only ever see the converted name.
          strings.errors.workerFailedFor(
            printable(file.name),
            size > SIZE_LIMIT ? SIZE_LIMIT : size,
          ),
        );

        // The raw message appears only inside the details element, through printable.
        expect(details.textContent).toContain(printable(message));

        // Start over returns to idle with no file selected.
        fireEvent.click(screen.getByRole('button', { name: strings.intake.startOverButton }));
        await screen.findByText(strings.run.idle);
        expect(screen.queryByRole('alert')).toBeNull();
        expect(
          screen.getByRole<HTMLButtonElement>('button', { name: strings.intake.startButton })
            .disabled,
        ).toBe(true);
      }),
      { numRuns: 30 },
    );
  }, 120_000);
});
