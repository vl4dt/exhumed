// Property 34: a download control is correctly labelled, typed, triggered, and cleaned up
// (web-app, task 34.3). Written ahead of DownloadPanel.tsx (task 34.5); the component import
// fails until that task lands.
// Feature: web-app, Property 34: A download control is correctly labelled, typed, triggered, and cleaned up
// **Validates: Requirements 8.1, 8.2, 8.3, 8.4**
//
// Contract used by every assertion below:
// - DownloadPanel takes { files, stem }. Each offered file has one <button type="button"> whose
//   accessible name is strings.download.fileLabel(file.name, UTF-8 byte length of file.text).
// - Activating it creates one Blob of the UTF-8 bytes of file.text (no BOM) with the media type
//   of Requirement 8.3, calls URL.createObjectURL once, clicks one anchor with download=file.name
//   and href=the created URL, and revokes that URL (Requirement 8.4: once the download has
//   started). Revocation may be synchronous or deferred; deferred work is flushed with fake timers.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OutputFile, OutputFileKind } from '@exhumed/core';
import { DownloadPanel } from '../../src/components/DownloadPanel.js';
import { strings } from '../../src/strings.js';
import { arbRealDownloadCase, blobBytes, installDownloadHarness } from './arbitraries.js';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const NUM_RUNS = 100;

/** Media types of Requirement 8.3. */
const MEDIA_TYPE: Readonly<Record<OutputFileKind, string>> = {
  CSV: 'text/csv;charset=utf-8',
  REPORT_JSON: 'application/json',
  REPORT_TEXT: 'text/plain;charset=utf-8',
};

const encoder = new TextEncoder();

function collapse(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

describe('Property 34: single-file download', () => {
  it('labels, types, triggers, and cleans up the download of any offered file', async () => {
    // Feature: web-app, Property 34: A download control is correctly labelled, typed, triggered, and cleaned up
    // **Validates: Requirements 8.1, 8.2, 8.3, 8.4**
    await fc.assert(
      fc.asyncProperty(
        arbRealDownloadCase.filter((c) => c.files.length > 0),
        fc.nat(),
        async (c, pick) => {
          const harness = installDownloadHarness();
          try {
            const file: OutputFile = c.files[pick % c.files.length] as OutputFile;
            const expectedBytes = encoder.encode(file.text);

            vi.useFakeTimers();
            render(<DownloadPanel files={c.files} stem={c.stem} />);

            // Accessible names collapse runs of whitespace, so compare collapsed forms.
            const name = collapse(strings.download.fileLabel(file.name, expectedBytes.length));
            const button = screen.getByRole('button', { name: (n) => collapse(n) === name });
            expect(button.getAttribute('type')).toBe('button');

            fireEvent.click(button);
            // Flush any deferred revocation (timeout or microtask).
            await vi.runAllTimersAsync();
            vi.useRealTimers();

            expect(harness.createdBlobs).toHaveLength(1);
            expect(harness.createdUrls).toHaveLength(1);
            const created = harness.createdUrls[0] as string;
            const blob = harness.createdBlobs[0] as Blob;

            expect(blob.type).toBe(MEDIA_TYPE[file.kind]);
            expect(await blobBytes(blob)).toEqual(expectedBytes);

            expect(harness.clicks).toHaveLength(1);
            expect(harness.clicks[0]?.download).toBe(file.name);
            expect(harness.clicks[0]?.href).toBe(created);

            expect(harness.revokedUrls).toEqual([created]);
          } finally {
            cleanup();
            harness.restore();
          }
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});
