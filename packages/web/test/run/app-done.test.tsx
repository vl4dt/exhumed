// Example test: the done-phase result view of App (web-app, task 34.5, App wiring).
// The fake client answers with the real worker handler (src/worker/handler.ts createHandler)
// over the real core parsers, so the result is a real one for a samples/ file.
// Validates: Requirements 7.1, 8.1, 9.1, 10.1, 11.1, 12.1, 12.2
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { exhumeAccess, exhumeDbf, outputStem } from '@exhumed/core';
import { App } from '../../src/components/App.js';
import { strings } from '../../src/strings.js';
import type { createWorkerClient, WorkerClient } from '../../src/worker/client.js';
import { createHandler } from '../../src/worker/handler.js';
import type { WorkerResponse } from '../../src/worker/handler.js';
import { buildFile, fireFileChange } from '../components/arbitraries.js';

afterEach(cleanup);

const samplesDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'samples');

function sampleFile(name: string, ...parts: string[]): File {
  return buildFile({ name, bytes: new Uint8Array(readFileSync(join(samplesDir, ...parts))) });
}

interface Harness {
  createClient: typeof createWorkerClient;
  requestPreview: ReturnType<typeof vi.fn>;
}

/** A client that runs the real handler and delivers its responses asynchronously. */
function harness(): Harness {
  const handle = createHandler({ exhumeDbf, exhumeAccess });
  let deliver: (msg: WorkerResponse) => void = () => undefined;
  let runId = 0;
  const requestPreview = vi.fn((tableIndex: number) => {
    const response = handle({ kind: 'preview', runId, tableIndex });
    queueMicrotask(() => deliver(response));
  });
  const fake: WorkerClient = {
    run(input) {
      runId += 1;
      const response = handle({ kind: 'run', runId, ...input });
      queueMicrotask(() => deliver(response));
      return runId;
    },
    requestPreview,
    cancel: () => undefined,
  };
  const createClient: typeof createWorkerClient = (onMessage) => {
    deliver = onMessage;
    return fake;
  };
  return { createClient, requestPreview };
}

async function runToDone(file: File): Promise<Harness> {
  const h = harness();
  render(<App createClient={h.createClient} />);
  fireFileChange(screen.getByLabelText(strings.a11y.intakeFile), [file]);
  const start = screen.getByRole<HTMLButtonElement>('button', { name: strings.intake.startButton });
  await waitFor(() => expect(start.disabled).toBe(false));
  fireEvent.click(start);
  await screen.findByRole('button', { name: strings.intake.startOverButton });
  return h;
}

function previewCaption(): string {
  const region = screen.getByRole('region', { name: strings.preview.heading });
  return region.querySelector('caption')?.textContent ?? '';
}

function downloadButtons(): HTMLElement[] {
  return screen.getAllByRole('button').filter((b) => (b.textContent ?? '').startsWith('Download '));
}

describe('App done phase', () => {
  it('shows the stamp, report, preview and downloads for a dBase sample', async () => {
    await runToDone(sampleFile('SAMPLE.DBF', 'dbf', 'standalone', 'SAMPLE.DBF'));

    expect(screen.getByText(strings.a11y.stamp('RECOVERED_WITH_WARNINGS'))).toBeTruthy();
    expect(screen.getByRole('heading', { name: strings.report.heading })).toBeTruthy();
    expect(previewCaption()).toBe(strings.preview.caption(3, 3));
    const stem = outputStem('SAMPLE.DBF');
    const names = downloadButtons().map((b) => b.textContent ?? '');
    expect(names.some((n) => n.startsWith(`Download ${stem}.report.json `))).toBe(true);
    expect(names.some((n) => n.startsWith(`Download ${stem}.report.txt `))).toBe(true);
    expect(names.some((n) => n.startsWith(`Download ${stem}.csv `))).toBe(true);
    expect(names.some((n) => n.startsWith(`Download ${stem}.exhumed.zip, 3 files`))).toBe(true);
    expect(screen.queryByRole('list', { name: strings.preview.tablePicker })).toBeNull();
  });

  it('shows the table list for an Access sample and requests a preview on selection', async () => {
    const h = await runToDone(
      sampleFile('testV2007.accdb', 'access', 'jackcess', 'testV2007.accdb'),
    );

    expect(screen.getByText(/^Verdict: /)).toBeTruthy();
    expect(screen.getAllByRole('heading', { name: strings.report.heading }).length).toBeGreaterThan(
      0,
    );
    const list = screen.getByRole('list', { name: strings.preview.tablePicker });
    const entries = list.querySelectorAll('button');
    expect(entries.length).toBeGreaterThan(1);
    expect(previewCaption()).toMatch(/^Table .+\. First \d+ of \d+ rows returned\.$/);
    expect(downloadButtons().some((b) => (b.textContent ?? '').includes('.exhumed.zip, '))).toBe(
      true,
    );

    const second = entries[1];
    expect(second).toBeDefined();
    if (second === undefined) return;
    fireEvent.click(second);
    expect(h.requestPreview).toHaveBeenCalledWith(1);
    await waitFor(() => expect(second.getAttribute('aria-pressed')).toBe('true'));
  });
});
