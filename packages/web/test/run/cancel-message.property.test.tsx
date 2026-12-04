// Property 1 (cancel-message bugfix): Cancel announces the cancellation.
// After select, Start, Cancel, the single RunStatus live region reads
// `strings.run.cancelled(name)`, focus is on Start, and the tray still shows the file.
// Expected to FAIL on unfixed code: the live region reads `strings.run.selecting`.
// **Validates: Requirements 2.1, 2.2**
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, it, expect } from 'vitest';
import { classifyInput } from '@exhumed/core';
import { App } from '../../src/components/App.js';
import { strings } from '../../src/strings.js';
import type { createWorkerClient, WorkerClient } from '../../src/worker/client.js';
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

/** A client whose run returns an id and never responds, and whose cancel does nothing. */
const holdingClient: typeof createWorkerClient = () => {
  let runId = 0;
  const fake: WorkerClient = {
    run: () => {
      runId += 1;
      return runId;
    },
    requestPreview: () => undefined,
    cancel: () => undefined,
  };
  return fake;
};

const arbSafeName: fc.Arbitrary<string> = fc
  .stringMatching(/^[A-Z][A-Z0-9_]{0,11}$/)
  .map((stem) => `${stem}.DBF`);

function liveRegion(): HTMLElement {
  const regions = screen
    .getAllByRole('status')
    .filter((el) => el.classList.contains('run-status__text'));
  const region = regions[0];
  if (region === undefined || regions.length !== 1)
    throw new Error('expected one RunStatus region');
  return region;
}

describe('Cancel announces the cancellation', () => {
  // Feature: cancel-message, Property 1: Bug Condition - Cancel announces the cancellation
  // **Validates: Requirements 2.1, 2.2**
  it('after select, Start, Cancel the live region names the file, focus is on Start, and the tray keeps the file', async () => {
    await fc.assert(
      fc.asyncProperty(arbSafeName, async (name) => {
        cleanup();
        render(<App createClient={holdingClient} />);
        const file = buildFile({ name, bytes: sampleBytes });
        const format = classifyInput(sampleBytes);
        const facts = strings.intake.selectedFile(file.name, file.size, format);
        fireFileChange(screen.getByLabelText(strings.a11y.intakeFile), [file]);

        const start = screen.getByRole<HTMLButtonElement>('button', {
          name: strings.intake.startButton,
        });
        await waitFor(() => expect(start.disabled).toBe(false));
        fireEvent.click(start);
        const cancel = await screen.findByRole('button', { name: strings.intake.cancelButton });
        fireEvent.click(cancel);

        await waitFor(() => expect(document.activeElement).toBe(start));
        expect(liveRegion().textContent).toBe(strings.run.cancelled(name));
        await screen.findByText(facts, { exact: true, normalizer: (s: string) => s });
      }),
      { numRuns: 10 },
    );
  });
});
