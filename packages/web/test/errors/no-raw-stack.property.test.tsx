// Property 42: Raw exception detail never appears outside an opened detail control.
//
// Contract assumed (tasks 40.6 and 40.7 implement it):
//   - Raw exception detail (message, stack, filename, line number) appears only inside a
//     `<details class="error-detail">` that is closed by default. Its `<summary>` text is
//     `strings.errors.technicalDetail`, and the detail text passes through `printable`.
//   - `src/components/AppErrorBoundary.tsx` exports `AppErrorBoundary`. It catches render errors
//     and shows a `role="alert"` message (`strings.errors.unexpected`), the same closed details
//     element, and a button (reload or start over).
// Requirement 17.2 says the file-read message names "the reason the browser gave". Requirement
// 17.7 forbids raw exception text outside the detail control. This test follows 17.7: the raw
// text is looked for only inside the detail control.
// Fails until those modules exist.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/components/App.js';
import { AppErrorBoundary } from '../../src/components/AppErrorBoundary.js';
import { printable } from '../../src/model/printable.js';
import { strings } from '../../src/strings.js';
import { createWorkerClient } from '../../src/worker/client.js';
import { fireFileChange } from '../components/arbitraries.js';
import {
  arbThrown,
  arbWorkerErrorEvent,
  fileWithRejectingArrayBuffer,
  makeFile,
  stackLeakMarkers,
  type WorkerErrorEventLike,
} from './arbitraries.js';
import type { JSX } from 'react';

const DETAIL = 'details.error-detail';

let consoleError: ReturnType<typeof vi.spyOn> | null = null;
beforeEach(() => {
  // React logs every error caught by a boundary. The errors here are expected.
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  consoleError?.mockRestore();
  consoleError = null;
});

const arbPlainName: fc.Arbitrary<string> = fc
  .stringMatching(/^[A-Za-z0-9_-]{1,12}$/)
  .map((stem) => `${stem}.dbf`);

/** The text of the document with every detail control removed. */
function textOutsideDetail(): string {
  const clone = document.body.cloneNode(true);
  if (!(clone instanceof HTMLElement)) throw new Error('expected an element');
  for (const detail of Array.from(clone.querySelectorAll(DETAIL))) detail.remove();
  return clone.textContent ?? '';
}

/** Raw text that carries markup or a path, and so must not appear outside the detail control. */
function isLeakable(text: string): boolean {
  return text.trim().length >= 3 && /[<>&\\/]/.test(text);
}

/** The raw message text of a thrown value, when it has one. */
function rawTextOf(thrown: unknown): string | null {
  if (typeof thrown === 'string') return thrown;
  if (thrown instanceof Error) return thrown.message;
  if (typeof thrown === 'object' && thrown !== null && 'message' in thrown) {
    const message: unknown = thrown.message;
    return typeof message === 'string' ? message : null;
  }
  return null;
}

function stackOf(thrown: unknown): string {
  return thrown instanceof Error && typeof thrown.stack === 'string' ? thrown.stack : '';
}

/** Asserts the closed-detail contract, then that opening it shows `expected` inside it. */
function expectContained(leaks: readonly string[], expected: readonly string[]): void {
  const outside = textOutsideDetail();
  for (const leak of leaks) expect(outside).not.toContain(leak);

  const details = document.body.querySelector<HTMLDetailsElement>(DETAIL);
  if (details === null) throw new Error('no details.error-detail element');
  expect(details.open).toBe(false);
  const summary = details.querySelector('summary');
  expect(summary?.textContent).toBe(strings.errors.technicalDetail);

  details.open = true;
  expect(details.open).toBe(true);
  const inside = details.textContent ?? '';
  for (const text of expected) expect(inside).toContain(text);
}

function thrownLeaks(thrown: unknown): string[] {
  const raw = rawTextOf(thrown);
  return [...stackLeakMarkers(stackOf(thrown)), ...(raw !== null && isLeakable(raw) ? [raw] : [])];
}

function thrownExpected(thrown: unknown): string[] {
  return thrown instanceof Error ? [printable(thrown.message)] : [];
}

function Thrower({ value }: { value: unknown }): JSX.Element {
  // The point of the component: a render that throws an arbitrary value.
  throw value;
}

interface FakeWorker {
  onmessage: ((event: unknown) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onmessageerror: ((event: unknown) => void) | null;
  postMessage: ReturnType<typeof vi.fn>;
  terminate: ReturnType<typeof vi.fn>;
}

function makeFakeWorker(): FakeWorker {
  return {
    onmessage: null,
    onerror: null,
    onmessageerror: null,
    postMessage: vi.fn(),
    terminate: vi.fn(),
  };
}

const startButton = (): HTMLElement =>
  screen.getByRole('button', { name: strings.intake.startButton });

// numRuns is 30 on the two full-App properties below: each run mounts the whole App and awaits an
// error phase. The 100-run minimum is relaxed only for full-App renders.
describe('Raw exception detail stays inside the closed detail control', () => {
  // Feature: web-app, Property 42: Raw exception detail never appears outside an opened detail control
  // **Validates: Requirements 17.7**
  it('a worker error event shows no raw detail outside the closed details element', async () => {
    await fc.assert(
      fc.asyncProperty(arbPlainName, arbWorkerErrorEvent, async (name, event) => {
        cleanup();
        const worker = makeFakeWorker();
        const createClient: typeof createWorkerClient = (onMessage) =>
          createWorkerClient(onMessage, () => worker as unknown as Worker);
        render(<App createClient={createClient} />);
        fireFileChange(screen.getByLabelText(strings.a11y.intakeFile), [makeFile(name)]);
        await waitFor(() => expect(startButton().hasAttribute('disabled')).toBe(false));
        fireEvent.click(startButton());
        await waitFor(() => expect(worker.postMessage).toHaveBeenCalledTimes(1));

        const errorEvent: WorkerErrorEventLike = event;
        worker.onerror?.(errorEvent);
        await waitFor(() => expect(document.body.querySelector(DETAIL)).not.toBeNull());

        const leaks = [errorEvent.message, errorEvent.filename].filter(isLeakable);
        expectContained(leaks, [printable(errorEvent.message)]);
      }),
      { numRuns: 30 },
    );
  }, 120_000);

  // **Validates: Requirements 17.7**
  it('a file-read failure shows no raw detail outside the closed details element', async () => {
    await fc.assert(
      fc.asyncProperty(arbPlainName, arbThrown, async (name, thrown) => {
        cleanup();
        const worker = makeFakeWorker();
        const createClient: typeof createWorkerClient = (onMessage) =>
          createWorkerClient(onMessage, () => worker as unknown as Worker);
        render(<App createClient={createClient} />);
        fireFileChange(screen.getByLabelText(strings.a11y.intakeFile), [
          fileWithRejectingArrayBuffer(name, thrown),
        ]);
        await waitFor(() => expect(startButton().hasAttribute('disabled')).toBe(false));
        fireEvent.click(startButton());
        await waitFor(() => expect(document.body.querySelector(DETAIL)).not.toBeNull());

        expect(worker.postMessage).not.toHaveBeenCalled();
        expectContained(thrownLeaks(thrown), thrownExpected(thrown));
      }),
      { numRuns: 30 },
    );
  }, 120_000);

  // **Validates: Requirements 17.7**
  it('a render error inside AppErrorBoundary shows no raw detail outside the closed details element', () => {
    fc.assert(
      fc.property(arbThrown, (thrown) => {
        cleanup();
        render(
          <AppErrorBoundary>
            <Thrower value={thrown} />
          </AppErrorBoundary>,
        );
        const alert = screen.getByRole('alert');
        expect(alert.textContent).toContain(strings.errors.unexpected);
        expect(screen.getAllByRole('button').length).toBeGreaterThan(0);

        expectContained(thrownLeaks(thrown), thrownExpected(thrown));
      }),
      { numRuns: 100 },
    );
  });
});
