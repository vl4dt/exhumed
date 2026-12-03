// Example test: landmark regions and heading levels of App (web-app, task 36.4).
// The fake client runs the real worker handler over the real core parsers, as in
// test/run/app-done.test.tsx.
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
function fakeClient(): typeof createWorkerClient {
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
    requestPreview(tableIndex) {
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
async function runToDone(file: File): Promise<void> {
  render(<App createClient={fakeClient()} />);
  fireFileChange(screen.getByLabelText(strings.a11y.intakeFile), [file]);
  const start = screen.getByRole<HTMLButtonElement>('button', { name: strings.intake.startButton });
  await waitFor(() => expect(start.disabled).toBe(false));
  fireEvent.click(start);
  await screen.findByRole('button', { name: strings.intake.startOverButton });
}
function headingLevels(): number[] {
  return screen.getAllByRole('heading').map((h) => Number(h.tagName.slice(1)));
}
function expectLandmarksAndHeadings(): void {
  expect(screen.getAllByRole('banner')).toHaveLength(1);
  expect(screen.getAllByRole('main')).toHaveLength(1);
  expect(screen.getAllByRole('contentinfo')).toHaveLength(1);
  expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  const banner = screen.getByRole('banner');
  expect(within(banner).getByRole('heading', { level: 1 }).textContent).toBe(strings.app.title);
  expect(within(banner).getByText(strings.app.tagline)).toBeTruthy();
  const main = screen.getByRole('main');
  const footer = screen.getByRole('contentinfo');
  expect(main.contains(footer)).toBe(false);
  expect(main.contains(banner)).toBe(false);
  // Document order: header, main, footer.
  expect(banner.compareDocumentPosition(main) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(main.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  // The first heading is the h1 and no step goes down by more than one level.
  const levels = headingLevels();
  expect(levels[0]).toBe(1);
  levels.forEach((level, i) => {
    const previous = levels[i - 1];
    if (previous !== undefined) expect(level).toBeLessThanOrEqual(previous + 1);
  });
}
describe('landmarks and heading levels', () => {
  it('idle phase has one banner, main and contentinfo and an unbroken heading outline', () => {
    render(<App createClient={fakeClient()} />);
    expectLandmarksAndHeadings();
    expect(headingLevels()).toContain(2);
  });
  it('done phase for a dBase sample keeps the landmarks and heading outline', async () => {
    await runToDone(sampleFile('SAMPLE.DBF', 'dbf', 'standalone', 'SAMPLE.DBF'));
    expectLandmarksAndHeadings();
    expect(screen.getAllByRole('heading', { level: 2 }).length).toBeGreaterThanOrEqual(3);
  });
  it('done phase for an Access sample keeps the landmarks and heading outline', async () => {
    await runToDone(sampleFile('testV2007.accdb', 'access', 'jackcess', 'testV2007.accdb'));
    expectLandmarksAndHeadings();
    expect(screen.getAllByRole('heading', { level: 2 }).length).toBeGreaterThanOrEqual(3);
  });
});
