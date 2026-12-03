// Unit test: the Start control's disabled/enabled state (Requirement 2.8).
//
// Requirement 2.8: "WHEN the user activates the Start control with an Input_File selected,
// THE Web_App SHALL begin one Run." Per design, App always renders the Start button (when a
// Worker is available) and disables it unless a file is selected, the file is not over
// SIZE_LIMIT (4.9), and no run is in progress. Start Over is offered after a run ends.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { classifyInput } from '@exhumed/core';
import { App } from '../../src/components/App.js';
import { SIZE_LIMIT, strings } from '../../src/strings.js';
import type { createWorkerClient, WorkerClient } from '../../src/worker/client.js';
import type { WorkerResponse } from '../../src/worker/handler.js';
import { arbDbfDescriptor, buildFile, fireFileChange } from '../components/arbitraries.js';

afterEach(cleanup);

const verbatim = { exact: true, normalizer: (s: string) => s } as const;

interface Harness {
  run: ReturnType<typeof vi.fn>;
  cancel: ReturnType<typeof vi.fn>;
  createClient: typeof createWorkerClient;
  deliver: (msg: WorkerResponse) => void;
}

function harness(): Harness {
  const run = vi.fn(() => 1);
  const cancel = vi.fn();
  let deliver: (msg: WorkerResponse) => void = () => undefined;
  const fake: WorkerClient = { run, requestPreview: vi.fn(), cancel };
  const createClient: typeof createWorkerClient = (onMessage) => {
    deliver = onMessage;
    return fake;
  };
  return { run, cancel, createClient, deliver: (msg) => deliver(msg) };
}

function validFile(): File {
  const [descriptor] = fc.sample(arbDbfDescriptor, { numRuns: 1, seed: 247 });
  if (descriptor === undefined) throw new Error('no descriptor generated');
  return buildFile(descriptor);
}

/** A File whose reported size is over SIZE_LIMIT. Its content stays tiny: no allocation. */
function oversizeFile(): File {
  const file = validFile();
  Object.defineProperty(file, 'size', { value: SIZE_LIMIT + 1 });
  return file;
}

async function factsOf(file: File): Promise<string> {
  const format = classifyInput(new Uint8Array(await file.slice(0, 19).arrayBuffer()));
  return strings.intake.selectedFile(file.name, file.size, format);
}

const startButton = (): HTMLButtonElement =>
  screen.getByRole<HTMLButtonElement>('button', { name: strings.intake.startButton });

async function selectFile(file: File): Promise<string> {
  const facts = await factsOf(file);
  fireFileChange(screen.getByLabelText(strings.a11y.intakeFile), [file]);
  await screen.findByText(facts, verbatim);
  return facts;
}

describe('Start control state', () => {
  it('no file selected: Start is present and disabled', () => {
    const h = harness();
    render(<App createClient={h.createClient} />);
    expect(startButton().disabled).toBe(true);
    fireEvent.click(startButton());
    expect(h.run).not.toHaveBeenCalled();
  });

  it('a valid file selected: Start is enabled', async () => {
    const h = harness();
    render(<App createClient={h.createClient} />);
    await selectFile(validFile());
    expect(startButton().disabled).toBe(false);
  });

  it('a file over SIZE_LIMIT selected: Start is disabled and no run begins', async () => {
    const h = harness();
    render(<App createClient={h.createClient} />);
    await selectFile(oversizeFile());
    expect(startButton().disabled).toBe(true);
    fireEvent.click(startButton());
    expect(h.run).not.toHaveBeenCalled();
  });

  it('during a run: Start is disabled', async () => {
    const h = harness();
    render(<App createClient={h.createClient} />);
    await selectFile(validFile());
    fireEvent.click(startButton());
    await waitFor(() => expect(h.run).toHaveBeenCalledTimes(1));
    await screen.findByRole('button', { name: strings.intake.cancelButton });
    expect(startButton().disabled).toBe(true);
  });

  it('after cancel: Start is enabled again', async () => {
    const h = harness();
    render(<App createClient={h.createClient} />);
    await selectFile(validFile());
    fireEvent.click(startButton());
    await waitFor(() => expect(h.run).toHaveBeenCalledTimes(1));
    fireEvent.click(await screen.findByRole('button', { name: strings.intake.cancelButton }));
    await waitFor(() => expect(h.cancel).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(startButton().disabled).toBe(false));
  });

  it('after Start Over: Start is disabled and no file is selected', async () => {
    const h = harness();
    render(<App createClient={h.createClient} />);
    const facts = await selectFile(validFile());
    fireEvent.click(startButton());
    await waitFor(() => expect(h.run).toHaveBeenCalledTimes(1));
    h.deliver({ kind: 'error', runId: 1, message: 'run failed' });
    fireEvent.click(await screen.findByRole('button', { name: strings.intake.startOverButton }));
    await waitFor(() => expect(screen.queryByText(facts, verbatim)).toBeNull());
    expect(startButton().disabled).toBe(true);
  });
});
