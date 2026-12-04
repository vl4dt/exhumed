// Property 39: A file-read failure is reported with the file's name and the browser's reason,
// and starts no run (web-app, task 40.2).
// **Validates: Requirements 17.2**
//
// Two read paths: App reads file.arrayBuffer() on Start; IntakeTray reads
// file.slice(0, 19).arrayBuffer() to classify. Both must show a role="alert" element carrying
// strings.errors.readFailedWithReason(printable(name), reason), where the reason is the dry
// sentence strings.errors.readReason(error.name). No run starts, and the user can retry.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/components/App.js';
import { IntakeTray } from '../../src/components/IntakeTray.js';
import type { IntakeSelection } from '../../src/components/IntakeTray.js';
import { printable } from '../../src/model/printable.js';
import { strings } from '../../src/strings.js';
import type { createWorkerClient, WorkerClient } from '../../src/worker/client.js';
import { fireFileChange } from '../components/arbitraries.js';
import {
  arbFileName,
  arbReadError,
  fileWithRejectingArrayBuffer,
  makeFile,
} from './arbitraries.js';

afterEach(cleanup);

// Each run renders the whole App and awaits two async reads. 40 runs cover the name and error
// spaces (4 error names, plain, unicode, markup and hostile names) without slowing the suite.
const APP_RUNS = 40;
const TRAY_RUNS = 40;

function expectedAlert(fileName: string, error: DOMException): string {
  return strings.errors.readFailedWithReason(
    printable(fileName),
    printable(strings.errors.readReason(error.name)),
  );
}

function alertTexts(): string[] {
  return screen.queryAllByRole('alert').map((el) => el.textContent ?? '');
}

interface FakeHarness {
  createClient: typeof createWorkerClient;
  run: ReturnType<typeof vi.fn>;
}

function fakeClient(): FakeHarness {
  const run = vi.fn(() => 1);
  const fake: WorkerClient = {
    run,
    requestPreview: () => undefined,
    cancel: () => undefined,
  };
  const createClient: typeof createWorkerClient = () => fake;
  return { createClient, run };
}

describe('Property 39: file-read failure', () => {
  // Feature: web-app, Property 39: A file-read failure is reported with the file's name and the browser's reason, and starts no run
  it('App: names the file, gives the mapped reason, starts no run and allows a retry', async () => {
    await fc.assert(
      fc.asyncProperty(arbFileName, arbReadError, async (name, error) => {
        try {
          const h = fakeClient();
          render(<App createClient={h.createClient} />);
          const file = fileWithRejectingArrayBuffer(name, error);
          fireFileChange(screen.getByLabelText(strings.a11y.intakeFile), [file]);
          const start = screen.getByRole<HTMLButtonElement>('button', {
            name: strings.intake.startButton,
          });
          await waitFor(() => expect(start.disabled).toBe(false));
          fireEvent.click(start);

          const expected = expectedAlert(file.name, error);
          await waitFor(() => expect(alertTexts().some((t) => t.includes(expected))).toBe(true));

          expect(h.run).not.toHaveBeenCalled();
          expect(screen.queryByRole('button', { name: strings.intake.cancelButton })).toBeNull();
          expect(start.disabled).toBe(false);
        } finally {
          cleanup();
        }
      }),
      { numRuns: APP_RUNS },
    );
  });

  // Feature: web-app, Property 39: A file-read failure is reported with the file's name and the browser's reason, and starts no run
  it('IntakeTray: a classification read that rejects reports name and reason and selects nothing', async () => {
    await fc.assert(
      fc.asyncProperty(arbFileName, arbReadError, async (name, error) => {
        try {
          const onChange = vi.fn<(selection: IntakeSelection) => void>();
          render(<IntakeTray onChange={onChange} />);
          const file = makeFile(name);
          Object.defineProperty(file, 'slice', {
            value: (): { arrayBuffer: () => Promise<ArrayBuffer> } => ({
              arrayBuffer: (): Promise<ArrayBuffer> => Promise.reject(error),
            }),
            configurable: true,
          });
          fireFileChange(screen.getByLabelText(strings.a11y.intakeFile), [file]);

          const expected = expectedAlert(file.name, error);
          await waitFor(() => expect(alertTexts().some((t) => t.includes(expected))).toBe(true));
          expect(onChange).not.toHaveBeenCalled();
        } finally {
          cleanup();
        }
      }),
      { numRuns: TRAY_RUNS },
    );
  });
});
