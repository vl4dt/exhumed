// Property 41: a download-creation failure names the file and the reason, without crashing the
// app (web-app, task 40.4). Written ahead of the DownloadPanel change (task 40.6); the reason
// assertions fail until that task lands.
// Feature: web-app, Property 41: A download-creation failure names the file and the reason, without crashing the app
// **Validates: Requirements 17.6**
//
// Contract used by every assertion below:
// - When URL.createObjectURL throws or the anchor click throws, for a single file or for the ZIP,
//   a role="alert" element shows strings.errors.downloadFailed(printable(name)) followed by
//   strings.errors.downloadReason(printable(reason)).
// - reason is the thrown value's message, or String(value). A value whose toString throws yields
//   strings.errors.unknownReason.
// - The panel stays usable: after the stub is restored, another button downloads normally.
// - Nothing escapes React: no console.error call and no window error event.
import { cleanup, fireEvent, render } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OutputFile } from '@exhumed/core';
import { DownloadPanel } from '../../src/components/DownloadPanel.js';
import { printable } from '../../src/model/printable.js';
import { strings } from '../../src/strings.js';
import { arbRealDownloadCase, installDownloadHarness } from '../download-panel/arbitraries.js';
import { arbDownloadFailure, installDownloadFailure } from './arbitraries.js';
import type { DownloadFailure } from './arbitraries.js';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const NUM_RUNS = 100;

/** The error strings of task 40.6, referenced by name before they exist in `strings`. */
interface DownloadErrorStrings {
  downloadFailed: (name: string) => string;
  downloadReason: (reason: string) => string;
  unknownReason: string | (() => string);
}
const errors = strings.errors as unknown as DownloadErrorStrings;

function unknownReasonText(): string {
  const value = errors.unknownReason;
  return typeof value === 'function' ? value() : value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Reads a property that may throw. */
function safeGet(value: Record<string, unknown>, key: string): unknown {
  try {
    return value[key];
  } catch {
    return undefined;
  }
}

/**
 * Acceptable reason texts for a thrown value: its message when it has a string one, and its
 * String() form. A value whose String() throws has only the fixed fallback.
 */
function reasonCandidates(thrown: unknown): string[] {
  const out: string[] = [];
  if (isRecord(thrown)) {
    const message = safeGet(thrown, 'message');
    if (typeof message === 'string') out.push(message);
  }
  try {
    out.push(String(thrown));
  } catch {
    if (out.length === 0) out.push(unknownReasonText());
  }
  return out;
}

/** True when the text holds `failed` and, after it, one acceptable reason sentence. */
function namesFileAndReason(text: string, name: string, thrown: unknown): boolean {
  const failed = errors.downloadFailed(printable(name));
  const at = text.indexOf(failed);
  if (at < 0) return false;
  const rest = text.slice(at + failed.length);
  return reasonCandidates(thrown).some((r) => rest.includes(errors.downloadReason(printable(r))));
}

function fileButton(container: HTMLElement, file: OutputFile, size: number): HTMLElement {
  const wanted = strings.download.fileLabel(file.name, size).replace(/\s+/g, ' ').trim();
  const found = Array.from(container.querySelectorAll<HTMLElement>('button')).find(
    (b) => (b.textContent ?? '').replace(/\s+/g, ' ').trim() === wanted,
  );
  if (found === undefined) throw new Error(`No button labelled "${wanted}".`);
  return found;
}

function zipButton(container: HTMLElement): HTMLElement {
  const found = container.querySelector<HTMLElement>('button.download-panel__button--zip');
  if (found === null) throw new Error('No ZIP button.');
  return found;
}

type Target = 'file' | 'zip';

function runCase(
  target: Target,
  c: { stem: string; files: OutputFile[] },
  failure: DownloadFailure,
  pick: number,
): void {
  const encoder = new TextEncoder();
  const harness = installDownloadHarness();
  const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const windowErrors: unknown[] = [];
  const onWindowError = (event: ErrorEvent): void => {
    windowErrors.push(event.error ?? event.message);
    event.preventDefault();
  };
  window.addEventListener('error', onWindowError);
  try {
    const { container } = render(<DownloadPanel files={c.files} stem={c.stem} />);
    const file = c.files[pick % c.files.length] as OutputFile;
    const other = c.files[(pick + 1) % c.files.length] as OutputFile;
    const targetName = target === 'zip' ? `${c.stem}.exhumed.zip` : file.name;
    const targetButton =
      target === 'zip'
        ? zipButton(container)
        : fileButton(container, file, encoder.encode(file.text).length);

    const restoreFailure = installDownloadFailure(failure);
    try {
      fireEvent.click(targetButton);
    } finally {
      restoreFailure();
    }

    const alerts = container.querySelectorAll('[role="alert"]');
    expect(alerts).toHaveLength(1);
    expect(namesFileAndReason(alerts[0]?.textContent ?? '', targetName, failure.thrown)).toBe(true);

    expect(consoleError).not.toHaveBeenCalled();
    expect(windowErrors).toEqual([]);

    // The panel is still usable: another button downloads once the stub is gone.
    harness.reset();
    fireEvent.click(fileButton(container, other, encoder.encode(other.text).length));
    expect(harness.clicks).toHaveLength(1);
    expect(harness.clicks[0]?.download).toBe(other.name);
    expect(consoleError).not.toHaveBeenCalled();
    expect(windowErrors).toEqual([]);
  } finally {
    window.removeEventListener('error', onWindowError);
    cleanup();
    harness.restore();
    consoleError.mockRestore();
  }
}

describe('Property 41: download-creation failure', () => {
  it('names the file and the reason for any single-file failure, and the panel keeps working', () => {
    // Feature: web-app, Property 41: A download-creation failure names the file and the reason, without crashing the app
    // **Validates: Requirements 17.6**
    fc.assert(
      fc.property(
        arbRealDownloadCase.filter((c) => c.files.length > 0),
        arbDownloadFailure,
        fc.nat(),
        (c, failure, pick) => {
          runCase('file', c, failure, pick);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('names the archive and the reason for any ZIP failure, and the panel keeps working', () => {
    // Feature: web-app, Property 41: A download-creation failure names the file and the reason, without crashing the app
    // **Validates: Requirements 17.6**
    fc.assert(
      fc.property(
        // A stem with a backslash or NUL makes buildZip refuse (UNSAFE_NAME), so no download is
        // attempted and zipFailed is shown instead. That case is covered by zip-naming.
        arbRealDownloadCase.filter((c) => c.files.length > 0 && !/[\\\0]/.test(c.stem)),
        arbDownloadFailure,
        fc.nat(),
        (c, failure, pick) => {
          runCase('zip', c, failure, pick);
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});
