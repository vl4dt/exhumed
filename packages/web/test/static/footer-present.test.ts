// @vitest-environment jsdom
// Example test: the local-only footer is present in every run phase (web-app, task 42.4).
// Phases: idle, selecting, running, done (dBase), done (Access), failed, and the error boundary.
// The file is .ts, so the jsdom environment comes from the docblock above; vite.config.ts routes
// test/**/*.test.ts to the node project, and the docblock overrides its environment.
// Validates: Requirements 1.6
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { exhumeAccess, exhumeDbf } from '@exhumed/core';
import '../setup/jsdom-realm.js';
import { App } from '../../src/components/App.js';
import { AppErrorBoundary } from '../../src/components/AppErrorBoundary.js';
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

function app(mode: Mode): ReactElement {
  return createElement(App, { createClient: fakeClient(mode) });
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

function expectFooter(): void {
  expect(screen.getAllByRole('contentinfo')).toHaveLength(1);
  const footer = screen.getByRole('contentinfo');
  const main = screen.getByRole('main');
  expect(main.contains(footer)).toBe(false);
  expect(footer.textContent).toBe(strings.footer.localOnly);
}

describe('local-only footer in every phase', () => {
  it('idle', () => {
    render(app('real'));
    expectFooter();
  });

  it('selecting', () => {
    render(app('real'));
    select(sampleFile('SAMPLE.DBF', 'dbf', 'standalone', 'SAMPLE.DBF'));
    expectFooter();
  });

  it('running', async () => {
    render(app('silent'));
    select(sampleFile('SAMPLE.DBF', 'dbf', 'standalone', 'SAMPLE.DBF'));
    await start();
    await screen.findByRole('button', { name: strings.intake.cancelButton });
    expectFooter();
  });

  it('done for a dBase file', async () => {
    render(app('real'));
    select(sampleFile('SAMPLE.DBF', 'dbf', 'standalone', 'SAMPLE.DBF'));
    await start();
    await screen.findByRole('button', { name: strings.intake.startOverButton });
    expectFooter();
  });

  it('done for an Access file', async () => {
    render(app('real'));
    select(sampleFile('testV2007.accdb', 'access', 'jackcess', 'testV2007.accdb'));
    await start();
    await screen.findByRole('button', { name: strings.intake.startOverButton });
    expectFooter();
  });

  it('failed', async () => {
    render(app('error'));
    select(sampleFile('SAMPLE.DBF', 'dbf', 'standalone', 'SAMPLE.DBF'));
    await start();
    await screen.findByRole('button', { name: strings.intake.startOverButton });
    expectFooter();
  });

  it('error boundary fallback', () => {
    // React reports the caught render error through console.error; silence it for this case.
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    function Thrower(): ReactElement {
      throw new Error('render failure');
    }
    try {
      render(createElement(AppErrorBoundary, null, createElement(Thrower)));
      expect(screen.getByRole('alert').textContent).toBe(strings.errors.unexpected);
      expectFooter();
    } finally {
      spy.mockRestore();
    }
  });
});
