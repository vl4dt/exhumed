// Property 30: Tab order reaches every interactive control regardless of count.
// Validates: Requirements 14.1
//
// The fake client runs the real worker handler (src/worker/handler.ts createHandler) over the real
// core parsers on a real Access sample. Its result is then given a generated table list, a
// generated file-level diagnostic list and a generated table report, so the rendered table list
// and diagnostic pagers vary in size (0, 1, 2, 10 or 40 tables). jsdom has no layout and does not
// turn Tab into focus movement, so the tab sequence is computed from the DOM: focusable elements
// in document order, minus disabled ones and tabindex below zero, positive tabindex first.
// numRuns is 25: each run mounts the whole App, runs the handler and awaits the done phase, and
// the generated input space (five table counts times diagnostic counts) is small and structured.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import { exhumeAccess, exhumeDbf, slugifyTableNames } from '@exhumed/core';
import type { AccessFileReport, Report } from '@exhumed/core';
import { App } from '../../src/components/App.js';
import { strings } from '../../src/strings.js';
import type { createWorkerClient, WorkerClient } from '../../src/worker/client.js';
import { createHandler } from '../../src/worker/handler.js';
import type { WorkerResponse } from '../../src/worker/handler.js';
import { buildFile, fireFileChange } from '../components/arbitraries.js';
import {
  arbDiagnosticList,
  arbPagingDiagnosticList,
  arbReportWith,
} from '../report-view/arbitraries.js';
import { arbTableName } from '../table-list/arbitraries.js';
import type { TableListTable } from '../table-list/arbitraries.js';

afterEach(cleanup);

const samplePath = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
  '..',
  'samples',
  'access',
  'jackcess',
  'testV2007.accdb',
);
const sampleBytes = new Uint8Array(readFileSync(samplePath));

type DiagnosticEntry = Report['diagnostics'][number];

interface Injection {
  tables: TableListTable[];
  fileDiagnostics: DiagnosticEntry[];
  tableReport: Report;
}

// ---- Generators ------------------------------------------------------------------------------

const arbTables: fc.Arbitrary<TableListTable[]> = fc
  .constantFrom(0, 1, 2, 10, 40)
  .chain((n) =>
    fc.array(
      fc.record({
        name: arbTableName,
        tableDefPage: fc.integer({ min: 0, max: 0xffffff }),
        rowCount: fc.integer({ min: 0, max: 100000 }),
        diagnosticCount: fc.integer({ min: 0, max: 400 }),
      }),
      { minLength: n, maxLength: n },
    ),
  )
  .map((entries) => entries.map((e, index): TableListTable => ({ index, ...e })));

/** Small lists mostly; page-boundary lists (up to 350) now and then so the pager buttons enable. */
const arbDiagnostics: fc.Arbitrary<DiagnosticEntry[]> = fc.oneof(
  { weight: 3, arbitrary: arbDiagnosticList },
  { weight: 1, arbitrary: arbPagingDiagnosticList },
);

const arbInjection: fc.Arbitrary<Injection> = fc.record({
  tables: arbTables,
  fileDiagnostics: arbDiagnostics,
  tableReport: arbReportWith(arbDiagnostics),
});

// ---- Harness ---------------------------------------------------------------------------------

function injectInto(response: WorkerResponse, injection: Injection): WorkerResponse {
  if (response.kind !== 'result') return response;
  const file = response.reports.file;
  if (file.schemaVersion !== 2) return response;
  const injected: AccessFileReport = {
    ...file,
    tables: injection.tables,
    diagnostics: injection.fileDiagnostics,
  };
  return {
    ...response,
    reports: { file: injected, tables: [injection.tableReport] },
    naming: slugifyTableNames(injection.tables.map((t) => t.name)),
  };
}

function harness(injection: Injection): typeof createWorkerClient {
  const handle = createHandler({ exhumeDbf, exhumeAccess });
  let deliver: (msg: WorkerResponse) => void = () => undefined;
  let runId = 0;
  const fake: WorkerClient = {
    run(input) {
      runId += 1;
      const response = injectInto(handle({ kind: 'run', runId, ...input }), injection);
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

// ---- Tab sequence ----------------------------------------------------------------------------

const FOCUSABLE =
  'a[href], button, input:not([type="hidden"]), select, textarea, summary, [tabindex], [contenteditable="true"]';

function tabindexOf(el: Element): number | null {
  const raw = el.getAttribute('tabindex');
  if (raw === null) return null;
  const n = Number.parseInt(raw, 10);
  return Number.isNaN(n) ? null : n;
}

/** Every element a user could operate, whether or not it is currently in the tab sequence. */
function interactiveControls(root: ParentNode): Element[] {
  return Array.from(root.querySelectorAll(FOCUSABLE));
}

/** Focusable elements in tab order: positive tabindex ascending, then the rest in DOM order. */
function tabSequence(root: ParentNode): Element[] {
  const reachable = interactiveControls(root).filter((el) => {
    const ti = tabindexOf(el);
    return !el.matches(':disabled') && (ti === null || ti >= 0);
  });
  const positive = reachable
    .filter((el) => (tabindexOf(el) ?? 0) > 0)
    .sort((a, b) => (tabindexOf(a) ?? 0) - (tabindexOf(b) ?? 0));
  const natural = reachable.filter((el) => (tabindexOf(el) ?? 0) === 0);
  return [...positive, ...natural];
}

/** Reading-order group of a control, per the design's layout order. Throws on an unknown one. */
function groupOf(el: Element, tableList: Element | null): number {
  if (el.matches('input[type="file"]')) return 0;
  const text = el.textContent ?? '';
  if (el.matches('button')) {
    if (text === strings.intake.startOverButton) return 7;
    if (text === strings.intake.startButton || text === strings.intake.cancelButton) return 1;
    if (el.classList.contains('download-panel__button')) return 6;
    if (el.closest('.table-list__item') !== null) return 4;
    if (el.closest('.diagnostic-list') !== null) {
      // The file report precedes the table list; the table report follows it.
      const afterList =
        tableList !== null &&
        (tableList.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
      return afterList ? 5 : 3;
    }
  }
  if (el.matches('[role="region"]') && el.getAttribute('aria-label') === strings.preview.heading) {
    return 5.5;
  }
  throw new Error(`Control in no known layout group: <${el.tagName.toLowerCase()}> "${text}"`);
}

function assertTabOrder(root: ParentNode, expectTables: number | null): void {
  const all = interactiveControls(root);
  const sequence = tabSequence(root);

  // No positive tabindex anywhere.
  for (const el of all) expect(tabindexOf(el) ?? 0).toBeLessThanOrEqual(0);
  // Every enabled control is in the sequence, exactly once. An element with tabindex="-1" is
  // focused programmatically only (the result heading, 14.4) and is not a tab stop.
  const enabled = all.filter((el) => !el.matches(':disabled') && (tabindexOf(el) ?? 0) >= 0);
  expect(new Set(sequence).size).toBe(sequence.length);
  for (const el of enabled) expect(sequence).toContain(el);

  // No control hidden from assistive technology or removed from rendering by an ancestor.
  for (const el of sequence) {
    expect(el.closest('[aria-hidden="true"], [inert], [hidden]')).toBeNull();
  }

  // The sequence is the DOM order, and DOM order follows the layout groups.
  for (let i = 1; i < sequence.length; i += 1) {
    const prev = sequence[i - 1];
    const cur = sequence[i];
    if (prev === undefined || cur === undefined) continue;
    expect(prev.compareDocumentPosition(cur) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
  }
  const tableList = root.querySelector('.table-list__item')?.parentElement ?? null;
  const groups = sequence.map((el) => groupOf(el, tableList));
  expect(groups).toEqual([...groups].sort((a, b) => a - b));

  if (expectTables !== null) {
    expect(sequence.filter((el) => el.closest('.table-list__item') !== null)).toHaveLength(
      expectTables,
    );
  }
}

// ---- Property --------------------------------------------------------------------------------

describe('Property 30: tab order reaches every interactive control regardless of count', () => {
  // Feature: web-app, Property 30: Tab order reaches every interactive control regardless of count
  it('holds in the selecting and done phases for any table and diagnostic count', async () => {
    await fc.assert(
      fc.asyncProperty(arbInjection, async (injection) => {
        try {
          const { container } = render(<App createClient={harness(injection)} />);
          fireFileChange(screen.getByLabelText(strings.a11y.intakeFile), [
            buildFile({ name: 'testV2007.accdb', bytes: sampleBytes }),
          ]);
          const start = screen.getByRole<HTMLButtonElement>('button', {
            name: strings.intake.startButton,
          });
          await waitFor(() => expect(start.disabled).toBe(false));

          // Selecting phase: the file input(s), then the start button.
          assertTabOrder(container, null);
          expect(tabSequence(container)).toContain(start);

          fireEvent.click(start);
          await screen.findByRole('button', { name: strings.intake.startOverButton });

          // Done phase. Every table is a button in the sequence; Start over is last.
          assertTabOrder(container, injection.tables.length);
          const sequence = tabSequence(container);
          const last = sequence[sequence.length - 1];
          expect(last?.textContent).toBe(strings.intake.startOverButton);
          expect(sequence.some((el) => el.classList.contains('download-panel__button'))).toBe(true);
          expect(
            sequence.some(
              (el) =>
                el.getAttribute('role') === 'region' &&
                el.getAttribute('aria-label') === strings.preview.heading,
            ),
          ).toBe(injection.tables.length > 0);
        } finally {
          cleanup();
        }
      }),
      { numRuns: 25 },
    );
  }, 120_000);

  it('rejects a positive tabindex and an aria-hidden control (checker self-test)', () => {
    const host = document.createElement('div');
    host.innerHTML =
      '<button tabindex="2">a</button><div aria-hidden="true"><button>b</button></div>';
    expect(() => assertTabOrder(host, null)).toThrow();
  });
});
