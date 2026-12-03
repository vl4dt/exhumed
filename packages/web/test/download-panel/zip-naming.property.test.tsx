// Feature: web-app, Property 35: The ZIP control downloads a correctly named archive.
// Validates: Requirements 9.1
//
// Contract (task 34.4; implemented by 34.5): `DownloadPanel` is a named export of
// src/components/DownloadPanel.tsx with props `{ files, stem }`. The ZIP button is named
// strings.download.zipLabel(`${stem}.exhumed.zip`, count). Clicking it zips every offered file in
// group order (file-level group, then per table: REPORT_JSON, REPORT_TEXT, CSV) as UTF-8, makes
// one Blob of type application/zip, and clicks an anchor with download=`${stem}.exhumed.zip`.
// When buildZip refuses (a stem holding `\` or NUL gives UNSAFE_NAME), nothing is downloaded and
// strings.errors.zipFailed(reason) is shown. `outputStem` strips `/` but not `\`.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import { outputStem } from '@exhumed/core';
import type { OutputFile, OutputFileKind } from '@exhumed/core';
import { DownloadPanel } from '../../src/components/DownloadPanel.js';
import { strings } from '../../src/strings.js';
import { readZip } from '../zip/zip-reader.js';
import {
  arbRealDownloadCase,
  arbStem,
  blobBytes,
  buildRealFiles,
  installDownloadHarness,
  type DownloadHarness,
} from './arbitraries.js';

const KIND_RANK: Readonly<Record<OutputFileKind, number>> = {
  REPORT_JSON: 0,
  REPORT_TEXT: 1,
  CSV: 2,
};

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8');

/** Group order: file-level group first, then tables by index; reports before CSV in each. */
function groupOrder(files: readonly OutputFile[]): OutputFile[] {
  return files
    .map((file, index) => ({ file, index }))
    .sort(
      (a, b) =>
        (a.file.tableIndex ?? -1) - (b.file.tableIndex ?? -1) ||
        KIND_RANK[a.file.kind] - KIND_RANK[b.file.kind] ||
        a.index - b.index,
    )
    .map((e) => e.file);
}

/** The name a ZIP reader returns: UTF-8 round trip of the entry name. */
function archivedName(name: string): string {
  return decoder.decode(encoder.encode(name));
}

function collapse(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function zipButton(label: string): HTMLElement {
  const wanted = collapse(label);
  return screen.getByRole('button', { name: (name) => collapse(name) === wanted });
}

function isUnsafeStem(stem: string): boolean {
  return stem.includes('\\') || stem.includes('\u0000');
}

describe('Property 35: The ZIP control downloads a correctly named archive', () => {
  let harness: DownloadHarness | undefined;
  afterEach(() => {
    cleanup();
    harness?.restore();
    harness = undefined;
  });

  it('downloads one application/zip Blob named {stem}.exhumed.zip holding every file in group order', async () => {
    await fc.assert(
      fc.asyncProperty(
        arbRealDownloadCase.filter((c) => c.files.length > 0 && !isUnsafeStem(c.stem)),
        async ({ stem, files }) => {
          const h = installDownloadHarness();
          harness = h;
          try {
            render(<DownloadPanel files={files} stem={stem} />);
            const archiveName = `${stem}.exhumed.zip`;
            fireEvent.click(zipButton(strings.download.zipLabel(archiveName, files.length)));

            expect(h.createdBlobs).toHaveLength(1);
            expect(h.clicks).toHaveLength(1);
            expect(h.clicks[0]?.download).toBe(archiveName);
            const blob = h.createdBlobs[0];
            expect(blob?.type).toBe('application/zip');
            expect(h.clicks[0]?.href).toBe(h.createdUrls[0]);

            const read = readZip(blob === undefined ? new Uint8Array(0) : await blobBytes(blob));
            expect(read.errors).toEqual([]);
            const expected = groupOrder(files);
            expect(read.entries.map((e) => e.name)).toEqual(
              expected.map((f) => archivedName(f.name)),
            );
            expect(read.entries.map((e) => Array.from(e.bytes))).toEqual(
              expected.map((f) => Array.from(encoder.encode(f.text))),
            );
          } finally {
            cleanup();
            h.restore();
            harness = undefined;
          }
        },
      ),
      { numRuns: 100 },
    );
  });

  it('shows the zipFailed message and downloads nothing when the stem is unsafe for an entry name', () => {
    fc.assert(
      fc.property(
        fc.tuple(
          arbStem,
          fc.constantFrom('\\', '\u0000'),
          fc.string({ unit: 'grapheme', maxLength: 6 }),
          fc.string({ unit: 'grapheme', maxLength: 6 }),
          fc.constantFrom('dbf-no-memo', 'dbf-with-memo', 'access-many-tables'),
        ),
        ([base, bad, head, tail, key]) => {
          const stem = `${head.replace(/[\\\u0000/]/g, '')}${bad}${tail.replace(/[\\\u0000/]/g, '')}${base.replace(/[\\\u0000/]/g, '')}`;
          const files = buildRealFiles(stem, key);
          const h = installDownloadHarness();
          harness = h;
          try {
            render(<DownloadPanel files={files} stem={stem} />);
            fireEvent.click(
              zipButton(strings.download.zipLabel(`${stem}.exhumed.zip`, files.length)),
            );

            expect(h.createdBlobs).toHaveLength(0);
            expect(h.clicks).toHaveLength(0);
            expect(collapse(document.body.textContent ?? '')).toContain(
              collapse(strings.errors.zipFailed('UNSAFE_NAME')),
            );
          } finally {
            cleanup();
            h.restore();
            harness = undefined;
          }
        },
      ),
      { numRuns: 100 },
    );
  });

  it('keeps a backslash in the stem (Windows path name), so the zipFailed path is reachable', () => {
    expect(isUnsafeStem(outputStem('C:\\Data\\Ledger 1999.MDB'))).toBe(true);
  });
});
