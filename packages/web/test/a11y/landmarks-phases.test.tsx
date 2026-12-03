// Example test: landmark regions and heading levels in every run phase (web-app, task 36.5).
// Phases: idle, selecting, running, done (dBase), done (Access, table selected), failed, cancelled.
// Validates: Requirements 14.5
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { exhumeAccess, exhumeDbf } from '@exhumed/core';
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

type Mode = 'real' | 'silent' | 'error';

/** `real` runs the worker handler over the core parsers; `silent` never answers; `error` fails. */
function fakeClient(mode: Mode): typeof createWorkerClient {
  const handle = createHandler({ exhumeDbf, exhumeAccess });
  let deliver: (msg: WorkerResponse) => void = () => undefined;
  let runId = 0;
  const fake: WorkerClient = {
    run(input) {
      runId += 1;
      if (mode === 'silent') return runId;
      const response: WorkerResponse =
        mode === 'error'
          ? { kind: 'error', runId, message: 'worker failure' }
          : handle({ kind: 'run', runId, ...input });
      queueMicrotask(() => deliver(response));
      return runId;
    },
    requestPreview(tableIndex) {
      if (mode !== 'real') return;
      const response = handle({ kind: 'preview', runId, tableIndex });
      queueMicrotask(() => deliver(response));
    },
    cancel: () => undefined,
  };
  return (onMessage) => {
    deliver = onMessage;
    return fake;
  };
}

function select(file: File): void {
  fireFileChange(screen.getByLabelText(strings.a11y.intakeFile), [file]);
}

async function start(): Promise<void> {
  const button = screen.getByRole<HTMLButtonElement>('button', {
    name: strings.intake.startButton,
  });
  await waitFor(() => expect(button.disabled).toBe(false));
  fireEvent.click(button);
}

function levels(): number[] {
  return screen.getAllByRole('heading').map((h) => Number(h.tagName.slice(1)));
}

function expectStructure(): void {
  expect(screen.getAllByRole('banner')).toHaveLength(1);
  expect(screen.getAllByRole('main')).toHaveLength(1);
  expect(screen.getAllByRole('contentinfo')).toHaveLength(1);
  const banner = screen.getByRole('banner');
  const main = screen.getByRole('main');
  const footer = screen.getByRole('contentinfo');
  expect(main.contains(footer)).toBe(false);
  expect(main.contains(banner)).toBe(false);
  expect(banner.compareDocumentPosition(main) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(main.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

  expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  const all = levels();
  expect(all[0]).toBe(1);
  all.forEach((level, i) => {
    const previous = all[i - 1];
    if (previous !== undefined) expect(level).toBeLessThanOrEqual(previous + 1);
  });

  // No empty headings anywhere; every landmark holds its content.
  for (const heading of screen.getAllByRole('heading')) {
    expect((heading.textContent ?? '').trim()).not.toBe('');
  }
  expect(within(main).getAllByRole('heading').length).toBeGreaterThan(0);
  // Every labelled section is a region reachable by its name, and holds a heading.
  for (const section of main.querySelectorAll('section')) {
    if (
      section.getAttribute('aria-label') === null &&
      section.getAttribute('aria-labelledby') === null
    )
      continue;
    expect(within(section as HTMLElement).queryAllByRole('heading').length).toBeGreaterThan(0);
  }
}

describe('landmarks and heading levels in every run phase', () => {
  it('idle', () => {
    render(<App createClient={fakeClient('real')} />);
    expectStructure();
  });

  it('selecting', () => {
    render(<App createClient={fakeClient('real')} />);
    select(sampleFile('SAMPLE.DBF', 'dbf', 'standalone', 'SAMPLE.DBF'));
    expectStructure();
  });

  it('running', async () => {
    render(<App createClient={fakeClient('silent')} />);
    select(sampleFile('SAMPLE.DBF', 'dbf', 'standalone', 'SAMPLE.DBF'));
    await start();
    await screen.findByRole('button', { name: strings.intake.cancelButton });
    expectStructure();
  });

  it('done for a dBase file', async () => {
    render(<App createClient={fakeClient('real')} />);
    select(sampleFile('SAMPLE.DBF', 'dbf', 'standalone', 'SAMPLE.DBF'));
    await start();
    await screen.findByRole('button', { name: strings.intake.startOverButton });
    expectStructure();
  });

  it('done for an Access file with a table selected', async () => {
    render(<App createClient={fakeClient('real')} />);
    select(sampleFile('testV2007.accdb', 'access', 'jackcess', 'testV2007.accdb'));
    await start();
    await screen.findByRole('button', { name: strings.intake.startOverButton });
    const tableButtons = screen
      .getAllByRole('button')
      .filter((b) => b.getAttribute('aria-pressed') !== null);
    const first = tableButtons[0];
    expect(first).toBeDefined();
    if (first !== undefined) fireEvent.click(first);
    expectStructure();
  });

  it('failed', async () => {
    render(<App createClient={fakeClient('error')} />);
    select(sampleFile('SAMPLE.DBF', 'dbf', 'standalone', 'SAMPLE.DBF'));
    await start();
    await screen.findByRole('button', { name: strings.intake.startOverButton });
    expectStructure();
  });

  it('after cancel', async () => {
    render(<App createClient={fakeClient('silent')} />);
    select(sampleFile('SAMPLE.DBF', 'dbf', 'standalone', 'SAMPLE.DBF'));
    await start();
    fireEvent.click(await screen.findByRole('button', { name: strings.intake.cancelButton }));
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: strings.intake.cancelButton })).toBeNull(),
    );
    expectStructure();
  });
});
