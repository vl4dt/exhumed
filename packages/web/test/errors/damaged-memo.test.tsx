// Example test: a damaged memo sidecar keeps the main table and reports through ReportView
// (web-app, task 40.8). The memo is derived by mutating the real samples/dbf/codebase/DATA3.FPT
// bytes. The fake client answers with the real worker handler over the real core parsers.
// Validates: Requirements 17.8
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { exhumeAccess, exhumeDbf, outputStem } from '@exhumed/core';
import { App } from '../../src/components/App.js';
import { strings } from '../../src/strings.js';
import type { createWorkerClient, WorkerClient } from '../../src/worker/client.js';
import { createHandler } from '../../src/worker/handler.js';
import type { WorkerResponse } from '../../src/worker/handler.js';
import { buildFile, fireFileChange } from '../components/arbitraries.js';

afterEach(cleanup);

const codebase = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
  '..',
  'samples',
  'dbf',
  'codebase',
);

function realBytes(name: string): Uint8Array {
  return new Uint8Array(readFileSync(join(codebase, name)));
}

/** A client that runs the real handler and delivers its responses asynchronously. */
function createClientFactory(): typeof createWorkerClient {
  const handle = createHandler({ exhumeDbf, exhumeAccess });
  let deliver: (msg: WorkerResponse) => void = () => undefined;
  let runId = 0;
  const fake: WorkerClient = {
    run(input) {
      runId += 1;
      const response = handle({ kind: 'run', runId, ...input });
      queueMicrotask(() => deliver(response));
      return runId;
    },
    requestPreview(tableIndex: number) {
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

async function runWithMemo(memoBytes: Uint8Array): Promise<void> {
  render(<App createClient={createClientFactory()} />);
  fireFileChange(screen.getByLabelText(strings.a11y.intakeFile), [
    buildFile({ name: 'DATA3.DBF', bytes: realBytes('DATA3.DBF') }),
  ]);
  fireFileChange(await screen.findByLabelText(strings.a11y.intakeMemo), [
    buildFile({ name: 'DATA3.FPT', bytes: memoBytes }),
  ]);
  const start = screen.getByRole<HTMLButtonElement>('button', { name: strings.intake.startButton });
  await waitFor(() => expect(start.disabled).toBe(false));
  fireEvent.click(start);
  await screen.findByRole('button', { name: strings.intake.startOverButton });
}

function diagnosticCodes(): string[] {
  return Array.from(document.querySelectorAll('code.diagnostic-list__code')).map(
    (c) => c.textContent ?? '',
  );
}

/** Text of the last column (COMMENTS, the memo field) of each preview row. */
function memoCells(): string[] {
  const region = screen.getByRole('region', { name: strings.preview.heading });
  return within(region)
    .getAllByRole('row')
    .slice(1)
    .map((row) => {
      const cells = row.querySelectorAll('td');
      return cells[cells.length - 1]?.textContent ?? '';
    });
}

function expectTableKept(): void {
  expect(screen.getByText(strings.a11y.stamp('RECOVERED_WITH_WARNINGS'))).toBeTruthy();
  expect(screen.queryByText(strings.a11y.stamp('UNREADABLE'))).toBeNull();
  const region = screen.getByRole('region', { name: strings.preview.heading });
  expect(region.querySelector('caption')?.textContent).toBe(strings.preview.caption(3, 3));
  expect(within(region).getAllByRole('row').length).toBe(4);
  expect(within(region).getByText('lucy')).toBeTruthy();
  expect(within(region).getByText('mortimer')).toBeTruthy();
  expect(within(region).getByText('george')).toBeTruthy();

  const stem = outputStem('DATA3.DBF');
  const names = screen
    .getAllByRole('button')
    .map((b) => b.textContent ?? '')
    .filter((n) => n.startsWith('Download '));
  expect(names.some((n) => n.startsWith(`Download ${stem}.csv `))).toBe(true);
  expect(names.some((n) => n.startsWith(`Download ${stem}.report.json `))).toBe(true);
  expect(names.some((n) => n.startsWith(`Download ${stem}.report.txt `))).toBe(true);
}

describe('damaged memo sidecar', () => {
  it('real DATA3.FPT is intact (control: no memo warning)', async () => {
    await runWithMemo(realBytes('DATA3.FPT'));
    expect(diagnosticCodes().filter((c) => c.startsWith('MEMO_'))).toEqual([]);
    expect(memoCells().some((c) => c !== strings.preview.nullValue)).toBe(true);
  });

  it('memo truncated to half its length', async () => {
    const real = realBytes('DATA3.FPT');
    await runWithMemo(real.slice(0, real.length / 2));
    expectTableKept();
    expect(diagnosticCodes().some((c) => c.startsWith('MEMO_'))).toBe(true);
    expect(memoCells()).toContain(strings.preview.nullValue);
  });

  it('memo truncated to fewer bytes than its header', async () => {
    await runWithMemo(realBytes('DATA3.FPT').slice(0, 5));
    expectTableKept();
    expect(diagnosticCodes()).toContain('MEMO_HEADER_TRUNCATED');
    expect(memoCells()).toEqual([
      strings.preview.nullValue,
      strings.preview.nullValue,
      strings.preview.nullValue,
    ]);
  });

  it('memo zero-filled to its full length', async () => {
    await runWithMemo(new Uint8Array(realBytes('DATA3.FPT').length));
    expectTableKept();
    expect(diagnosticCodes()).toContain('MEMO_BLOCK_SIZE_INVALID');
    expect(memoCells()).toEqual([
      strings.preview.nullValue,
      strings.preview.nullValue,
      strings.preview.nullValue,
    ]);
  });
});
