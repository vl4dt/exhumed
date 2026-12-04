// Property 2 (cancel-message bugfix): Preservation. Live region text for every phase other than
// an uninterrupted Cancel, and focus on Start after Cancel, are unchanged by the fix.
// Observed on unfixed code first; these tests must PASS before and after the fix.
// **Validates: Requirements 3.1, 3.2, 3.4**
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import { exhumeAccess, exhumeDbf } from '@exhumed/core';
import { App } from '../../src/components/App.js';
import { strings } from '../../src/strings.js';
import type { createWorkerClient, WorkerClient } from '../../src/worker/client.js';
import { createHandler } from '../../src/worker/handler.js';
import type { WorkerResponse } from '../../src/worker/handler.js';
import { buildFile, fireFileChange } from '../components/arbitraries.js';

afterEach(cleanup);

const samplePath = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
  '..',
  'samples',
  'dbf',
  'standalone',
  'SAMPLE.DBF',
);
const sampleBytes = new Uint8Array(readFileSync(samplePath));

type Mode = 'real' | 'error' | 'hold';

/** A fake client: `real` runs the handler, `error` fails, `hold` never responds. */
function clientFor(mode: Mode): typeof createWorkerClient {
  const handle = createHandler({ exhumeDbf, exhumeAccess });
  return (onMessage) => {
    let runId = 0;
    const fake: WorkerClient = {
      run(input) {
        runId += 1;
        const id = runId;
        if (mode === 'real') {
          const response = handle({ kind: 'run', runId: id, ...input });
          queueMicrotask(() => onMessage(response));
        } else if (mode === 'error') {
          const response: WorkerResponse = { kind: 'error', runId: id, message: 'Worker failed.' };
          queueMicrotask(() => onMessage(response));
        }
        return id;
      },
      requestPreview: () => undefined,
      cancel: () => undefined,
    };
    return fake;
  };
}

const arbSafeName: fc.Arbitrary<string> = fc
  .stringMatching(/^[A-Z][A-Z0-9_]{0,11}$/)
  .map((stem) => `${stem}.DBF`);

/** Two distinct safe names. */
const arbTwoNames: fc.Arbitrary<[string, string]> = fc
  .tuple(arbSafeName, arbSafeName)
  .filter(([a, b]) => a !== b);

function liveRegion(): HTMLElement {
  const regions = screen
    .getAllByRole('status')
    .filter((el) => el.classList.contains('run-status__text'));
  const region = regions[0];
  if (region === undefined || regions.length !== 1)
    throw new Error('expected one RunStatus region');
  return region;
}

function startButton(): HTMLButtonElement {
  return screen.getByRole<HTMLButtonElement>('button', { name: strings.intake.startButton });
}

async function selectFile(mode: Mode, name: string): Promise<HTMLButtonElement> {
  cleanup();
  render(<App createClient={clientFor(mode)} />);
  fireFileChange(screen.getByLabelText(strings.a11y.intakeFile), [
    buildFile({ name, bytes: sampleBytes }),
  ]);
  const start = startButton();
  await waitFor(() => expect(start.disabled).toBe(false));
  return start;
}

describe('Preservation: live region text outside an uninterrupted Cancel', () => {
  // Feature: cancel-message, Property 2: Preservation - Other phases and the reducer are unchanged
  // **Validates: Requirements 3.1**
  it('idle, selecting, running read their phase text', async () => {
    cleanup();
    render(<App createClient={clientFor('hold')} />);
    expect(liveRegion().textContent).toBe(strings.run.idle);
    cleanup();
    await fc.assert(
      fc.asyncProperty(arbSafeName, async (name) => {
        const start = await selectFile('hold', name);
        expect(liveRegion().textContent).toBe(strings.run.selecting);
        fireEvent.click(start);
        await screen.findByRole('button', { name: strings.intake.cancelButton });
        expect(liveRegion().textContent).toBe(strings.run.started(name));
      }),
      { numRuns: 10 },
    );
  });

  // **Validates: Requirements 3.1, 3.4**
  it('done reads completed; Start over returns to idle text', async () => {
    await fc.assert(
      fc.asyncProperty(arbSafeName, async (name) => {
        const start = await selectFile('real', name);
        fireEvent.click(start);
        await screen.findByRole('heading', { name: strings.a11y.resultHeading });
        expect(liveRegion().textContent).toBe(strings.run.completed(name));
        fireEvent.click(screen.getByRole('button', { name: strings.intake.startOverButton }));
        await waitFor(() => expect(liveRegion().textContent).toBe(strings.run.idle));
      }),
      { numRuns: 5 },
    );
  });

  // **Validates: Requirements 3.1, 3.4**
  it('failed reads failed; Start over returns to idle text', async () => {
    await fc.assert(
      fc.asyncProperty(arbSafeName, async (name) => {
        const start = await selectFile('error', name);
        fireEvent.click(start);
        await screen.findByRole('alert');
        expect(liveRegion().textContent).toBe(strings.run.failed(name));
        fireEvent.click(screen.getByRole('button', { name: strings.intake.startOverButton }));
        await waitFor(() => expect(liveRegion().textContent).toBe(strings.run.idle));
      }),
      { numRuns: 5 },
    );
  });
});

describe('Preservation: Cancel followed by another event', () => {
  // **Validates: Requirements 3.2**
  it('Cancel returns focus to Start', async () => {
    await fc.assert(
      fc.asyncProperty(arbSafeName, async (name) => {
        const start = await selectFile('hold', name);
        fireEvent.click(start);
        fireEvent.click(await screen.findByRole('button', { name: strings.intake.cancelButton }));
        await waitFor(() => expect(document.activeElement).toBe(start));
      }),
      { numRuns: 10 },
    );
  });

  // **Validates: Requirements 3.4**
  it('Cancel then a new selection reads the selecting text', async () => {
    await fc.assert(
      fc.asyncProperty(arbTwoNames, async ([first, second]) => {
        const start = await selectFile('hold', first);
        fireEvent.click(start);
        fireEvent.click(await screen.findByRole('button', { name: strings.intake.cancelButton }));
        await waitFor(() => expect(document.activeElement).toBe(start));
        fireFileChange(screen.getByLabelText(strings.a11y.intakeFile), [
          buildFile({ name: second, bytes: sampleBytes }),
        ]);
        await waitFor(() => expect(liveRegion().textContent).toBe(strings.run.selecting));
      }),
      { numRuns: 10 },
    );
  });

  // **Validates: Requirements 3.4**
  it('Cancel then Start reads the started text', async () => {
    await fc.assert(
      fc.asyncProperty(arbSafeName, async (name) => {
        const start = await selectFile('hold', name);
        fireEvent.click(start);
        fireEvent.click(await screen.findByRole('button', { name: strings.intake.cancelButton }));
        await waitFor(() => expect(document.activeElement).toBe(start));
        await waitFor(() => expect(start.disabled).toBe(false));
        fireEvent.click(start);
        await screen.findByRole('button', { name: strings.intake.cancelButton });
        expect(liveRegion().textContent).toBe(strings.run.started(name));
      }),
      { numRuns: 10 },
    );
  });
});
