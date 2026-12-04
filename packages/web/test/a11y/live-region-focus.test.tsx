// Example test: live-region announcement and focus movement on terminal run states
// (web-app, task 36.7). The fake client answers with the real handler, an error, or nothing.
// **Validates: Requirements 14.4**
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { exhumeAccess, exhumeDbf } from '@exhumed/core';
import { App } from '../../src/components/App.js';
import { strings } from '../../src/strings.js';
import type { createWorkerClient, WorkerClient } from '../../src/worker/client.js';
import { createHandler } from '../../src/worker/handler.js';
import type { WorkerResponse } from '../../src/worker/handler.js';
import { buildFile, fireFileChange } from '../components/arbitraries.js';

afterEach(cleanup);

const NAME = 'SAMPLE.DBF';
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

type Mode = 'real' | 'error' | 'hold';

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

function liveRegion(): HTMLElement {
  const regions = screen
    .getAllByRole('status')
    .filter((el) => el.classList.contains('run-status__text'));
  const region = regions[0];
  if (region === undefined || regions.length !== 1)
    throw new Error('expected one RunStatus region');
  return region;
}

async function selectFile(mode: Mode): Promise<HTMLButtonElement> {
  render(<App createClient={clientFor(mode)} />);
  const file = buildFile({ name: NAME, bytes: new Uint8Array(readFileSync(samplePath)) });
  fireFileChange(screen.getByLabelText(strings.a11y.intakeFile), [file]);
  const start = screen.getByRole<HTMLButtonElement>('button', { name: strings.intake.startButton });
  await waitFor(() => expect(start.disabled).toBe(false));
  return start;
}

describe('live region and focus on terminal run states', () => {
  it('does not move focus on initial load or during selection', async () => {
    render(<App createClient={clientFor('real')} />);
    expect(document.activeElement).toBe(document.body);
    cleanup();
    const start = await selectFile('real');
    expect(document.activeElement).not.toBe(start);
    expect(document.activeElement).toBe(document.body);
    expect(liveRegion().textContent).toBe(strings.run.selecting);
  });

  it('done: announces completion and focuses the result heading', async () => {
    const start = await selectFile('real');
    fireEvent.click(start);
    const heading = await screen.findByRole('heading', { name: strings.a11y.resultHeading });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(heading.getAttribute('tabindex')).toBe('-1');
    expect(liveRegion().textContent).toBe(strings.run.completed(NAME));
    expect(liveRegion().getAttribute('aria-live')).toBe('polite');
  });

  it('failed: announces the failure without the raw message and focuses the alert', async () => {
    const start = await selectFile('error');
    fireEvent.click(start);
    // The alert replaced the old `p[tabindex]` failure paragraph (task 40.6). The raw message
    // now sits only inside the closed detail element, so it is not in the live region.
    const message = await screen.findByRole('alert');
    await waitFor(() => expect(document.activeElement).toBe(message));
    expect(message.getAttribute('tabindex')).toBe('-1');
    expect(message.textContent).toContain('Worker failed.');
    expect(liveRegion().textContent).toBe(strings.run.failed(NAME));
  });

  it('cancelled: announces the cancellation and returns focus to Start', async () => {
    const start = await selectFile('hold');
    fireEvent.click(start);
    const cancel = await screen.findByRole('button', { name: strings.intake.cancelButton });
    expect(liveRegion().textContent).toBe(strings.run.started(NAME));
    fireEvent.click(cancel);
    await waitFor(() => expect(document.activeElement).toBe(start));
    expect(liveRegion().textContent).toBe(strings.run.cancelled(NAME));
  });
});
