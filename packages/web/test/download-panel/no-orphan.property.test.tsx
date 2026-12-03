// Property 33: a CSV is never offered, and never zipped, without both of its reports
// (web-app, task 34.2). Written ahead of DownloadPanel.tsx (task 34.5); the component import
// fails until that task lands.
// Feature: web-app, Property 33: A CSV is never offered, and never zipped, without both of its reports
// **Validates: Requirements 7.1, 7.2, 7.3, 7.4**
//
// Contract used by every assertion below:
// - One <section> per Output_Group; inside it REPORT_JSON, REPORT_TEXT, then CSV.
// - Each file has one <button type="button"> named strings.download.fileLabel(name, bytes).
// - The ZIP button is named strings.download.zipLabel(`${stem}.exhumed.zip`, zippedCount).
// - A CSV whose group lacks its REPORT_JSON or its REPORT_TEXT is not offered, not zipped, and
//   named in a strings.download.csvWithheld(name) notice. Its other files stay offered.
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import type { OutputFile } from '@exhumed/core';
import { DownloadPanel } from '../../src/components/DownloadPanel.js';
import { strings } from '../../src/strings.js';
import { checkZipLimits } from '../../src/zip/writer.js';
import { readZip } from '../zip/zip-reader.js';
import {
  arbDownloadCase,
  arbOrphanCsvCase,
  arbPartialReportsCase,
  blobBytes,
  installDownloadHarness,
} from './arbitraries.js';
import type { DownloadCase, DownloadHarness } from './arbitraries.js';

afterEach(cleanup);

const NUM_RUNS = 100;

const encoder = new TextEncoder();

function normalize(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function accessibleName(button: Element): string {
  return normalize(button.getAttribute('aria-label') ?? button.textContent ?? '');
}

function labelOf(file: OutputFile): string {
  return normalize(strings.download.fileLabel(file.name, encoder.encode(file.text).length));
}

/** `strings.download.csvWithheld` is added in task 34.5; it is reached by key, without a cast to any. */
function withheldNotice(name: string): string | undefined {
  const table: Record<string, unknown> = strings.download;
  const fn = table['csvWithheld'];
  return typeof fn === 'function' ? normalize(String(fn(name))) : undefined;
}

function hasReports(files: readonly OutputFile[], csv: OutputFile): boolean {
  const same = (f: OutputFile, kind: OutputFile['kind']): boolean =>
    f.kind === kind && f.tableIndex === csv.tableIndex;
  return files.some((f) => same(f, 'REPORT_JSON')) && files.some((f) => same(f, 'REPORT_TEXT'));
}

interface Expectation {
  withheld: OutputFile[];
  offered: OutputFile[];
}

function expectation(files: readonly OutputFile[]): Expectation {
  const withheld = files.filter((f) => f.kind === 'CSV' && !hasReports(files, f));
  return { withheld, offered: files.filter((f) => !withheld.includes(f)) };
}

/**
 * The archive button is the last button in the panel and carries the exact label for the stem and
 * the number of offered files. File names can repeat or contain the label's own separator (the stem
 * ", "), so the lookup matches the whole name, never a prefix, and takes the last match.
 */
function zipButton(
  container: HTMLElement,
  stem: string,
  zippedCount: number,
): HTMLButtonElement | undefined {
  const expected = normalize(strings.download.zipLabel(`${stem}.exhumed.zip`, zippedCount));
  const found = Array.from(container.querySelectorAll('button')).filter(
    (b) => accessibleName(b) === expected,
  );
  return found[found.length - 1];
}

async function checkCase(c: DownloadCase, harness: DownloadHarness): Promise<void> {
  const { withheld, offered } = expectation(c.files);
  const offeredLabels = new Set(offered.map(labelOf));
  const { container } = render(<DownloadPanel files={c.files} stem={c.stem} />);

  // Rendered groups: every offered CSV sits after both reports of its own table.
  const sections = Array.from(container.querySelectorAll('section'));
  for (const section of sections) {
    const names = Array.from(section.querySelectorAll('button')).map(accessibleName);
    for (const csv of c.files.filter((f) => f.kind === 'CSV')) {
      // Labels repeat when names and sizes repeat. The CSV is the last button carrying its label
      // and a report is the first one, so identical labels still order reports before the CSV.
      const csvAt = names.lastIndexOf(labelOf(csv));
      if (csvAt < 0 || withheld.includes(csv)) continue;
      const reportAt = (kind: OutputFile['kind']): number[] =>
        c.files
          .filter((f) => f.kind === kind && f.tableIndex === csv.tableIndex)
          .map((f) => names.indexOf(labelOf(f)))
          .filter((i) => i >= 0);
      const json = reportAt('REPORT_JSON');
      const text = reportAt('REPORT_TEXT');
      expect(json.length).toBeGreaterThan(0);
      expect(text.length).toBeGreaterThan(0);
      expect(Math.min(...json)).toBeLessThan(csvAt);
      expect(Math.min(...text)).toBeLessThan(csvAt);
    }
  }

  // Withheld CSVs: no button anywhere, and a notice that names each one.
  const allNames = Array.from(container.querySelectorAll('button')).map(accessibleName);
  const pageText = normalize(container.textContent ?? '');
  for (const csv of withheld) {
    if (!offeredLabels.has(labelOf(csv))) expect(allNames).not.toContain(labelOf(csv));
    const notice = withheldNotice(csv.name);
    expect(notice).toBeDefined();
    if (notice !== undefined) expect(pageText).toContain(notice);
  }

  // Archive: same containment, and no withheld CSV.
  const button = zipButton(container, c.stem, offered.length);
  if (offered.length === 0) return;
  expect(button).toBeDefined();
  if (button === undefined) return;
  // A list buildZip refuses (a stem holding `\` or NUL, duplicate or empty names) yields no
  // archive at all, so nothing can be zipped without its reports; Property 35 covers the alert.
  const limits = checkZipLimits(
    offered.map((f) => ({ name: f.name, size: encoder.encode(f.text).length })),
  );
  if (!limits.ok) {
    fireEvent.click(button);
    expect(harness.createdBlobs).toHaveLength(0);
    expect(normalize(container.textContent ?? '')).toContain(
      normalize(strings.errors.zipFailed(limits.reason)),
    );
    return;
  }
  fireEvent.click(button);
  await waitFor(() => expect(harness.createdBlobs.length).toBeGreaterThan(0));
  const blob = harness.createdBlobs[harness.createdBlobs.length - 1];
  expect(blob).toBeDefined();
  if (blob === undefined) return;
  const zip = readZip(await blobBytes(blob));
  const entryNames = new Set(zip.entries.map((e) => e.name));
  const offeredNames = new Set(offered.map((f) => f.name));
  for (const csv of c.files.filter((f) => f.kind === 'CSV')) {
    if (withheld.includes(csv)) {
      if (!offeredNames.has(csv.name)) expect(entryNames.has(csv.name)).toBe(false);
      continue;
    }
    if (!entryNames.has(csv.name)) continue;
    for (const kind of ['REPORT_JSON', 'REPORT_TEXT'] as const) {
      const reports = c.files.filter((f) => f.kind === kind && f.tableIndex === csv.tableIndex);
      expect(reports.some((r) => entryNames.has(r.name))).toBe(true);
    }
  }
  expect(harness.clicks[harness.clicks.length - 1]?.download).toBe(`${c.stem}.exhumed.zip`);
}

async function runCase(c: DownloadCase): Promise<void> {
  const harness = installDownloadHarness();
  try {
    await checkCase(c, harness);
  } finally {
    cleanup();
    harness.restore();
  }
}

describe('Property 33 regression cases (duplicate and separator-bearing names)', () => {
  it('seed 881872474: three files named CLIENTS.DBF with identical labels', async () => {
    const files: OutputFile[] = [
      { name: 'CLIENTS.DBF', kind: 'CSV', tableIndex: 1, text: '' },
      { name: 'CLIENTS.DBF', kind: 'REPORT_TEXT', tableIndex: 1, text: '' },
      { name: 'CLIENTS.DBF', kind: 'REPORT_JSON', tableIndex: 1, text: '' },
    ];
    await runCase({ label: 'regression:identical-labels', stem: 'CLIENTS', files });
  });

  it('seed 964236985: stem ", " puts the label separator inside the archive name', async () => {
    const files: OutputFile[] = [
      { name: ', .report.txt', kind: 'REPORT_TEXT', tableIndex: null, text: 'report' },
      { name: ', .csv', kind: 'CSV', tableIndex: null, text: 'a,b\r\n1,2\r\n' },
    ];
    await runCase({ label: 'regression:separator-stem', stem: ', ', files });
  });
});

describe('Property 33: no CSV without both of its reports', () => {
  it('holds for real, hostile, orphan, and partial-report lists', async () => {
    await fc.assert(fc.asyncProperty(arbDownloadCase, runCase), { numRuns: NUM_RUNS });
  });

  it('withholds a CSV that has no report in its group', async () => {
    await fc.assert(
      fc.asyncProperty(arbOrphanCsvCase, async (c) => {
        await runCase(c);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('withholds a CSV that lacks one of its two reports', async () => {
    await fc.assert(
      fc.asyncProperty(arbPartialReportsCase, async (c) => {
        await runCase(c);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
