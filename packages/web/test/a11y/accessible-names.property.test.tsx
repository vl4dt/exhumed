// Feature: web-app, Property 29: Every interactive control has a correct, non-empty accessible name
// Validates: Requirements 14.2
//
// Renders the whole App against a fake client that runs the real worker handler over the real
// core parsers, drives it through idle, selecting, done (dBase), done (Access) and failed, and
// checks the computed accessible name of every interactive element in each phase.
//
// numRuns is 20, not the usual 100: each run renders a full App, parses a sample file and walks
// the whole DOM several times. The input space is small (4 samples, a file name stem, a table
// choice), so 20 runs cover it. The 100-run minimum is relaxed only for full-App renders.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import axe from 'axe-core';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { exhumeAccess, exhumeDbf, outputStem } from '@exhumed/core';
import { App } from '../../src/components/App.js';
import { ALL_PLAIN_STRINGS, strings } from '../../src/strings.js';
import type { createWorkerClient, WorkerClient } from '../../src/worker/client.js';
import { createHandler } from '../../src/worker/handler.js';
import type { WorkerResponse } from '../../src/worker/handler.js';
import { arbStem, buildFile, fireFileChange } from '../components/arbitraries.js';

afterEach(cleanup);

const samplesDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'samples');

function sampleBytes(...parts: string[]): Uint8Array {
  return new Uint8Array(readFileSync(join(samplesDir, ...parts)));
}

interface Sample {
  kind: 'DBF' | 'ACCESS';
  ext: string;
  bytes: Uint8Array;
}

const SAMPLES: readonly Sample[] = [
  { kind: 'DBF', ext: 'dbf', bytes: sampleBytes('dbf', 'standalone', 'SAMPLE.DBF') },
  { kind: 'DBF', ext: 'DBF', bytes: sampleBytes('dbf', 'standalone', 'BUILDING.DBF') },
  { kind: 'ACCESS', ext: 'accdb', bytes: sampleBytes('access', 'jackcess', 'testV2007.accdb') },
  { kind: 'ACCESS', ext: 'mdb', bytes: sampleBytes('access', 'jackcess', 'test2V2000.mdb') },
];

/** A client that runs the real handler. With `fail`, every run answers with an error message. */
function harness(fail: boolean): typeof createWorkerClient {
  const handle = createHandler({ exhumeDbf, exhumeAccess });
  let deliver: (msg: WorkerResponse) => void = () => undefined;
  let runId = 0;
  const fake: WorkerClient = {
    run(input) {
      runId += 1;
      const response: WorkerResponse = fail
        ? { kind: 'error', runId, message: strings.errors.runFailed }
        : handle({ kind: 'run', runId, ...input });
      queueMicrotask(() => deliver(response));
      return runId;
    },
    requestPreview: vi.fn((tableIndex: number) => {
      const response = handle({ kind: 'preview', runId, tableIndex });
      queueMicrotask(() => deliver(response));
    }),
    cancel: () => undefined,
  };
  return (onMessage) => {
    deliver = onMessage;
    return fake;
  };
}

const norm = (s: string): string => s.replace(/\s+/g, ' ').trim();

const INTERACTIVE =
  'button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"]), [role="button"]';

const PLAIN: ReadonlySet<string> = new Set(
  ALL_PLAIN_STRINGS.map((e) => (typeof e.value === 'string' ? norm(e.value) : '')),
);

interface Context {
  /** Strings a name may contain: the file name, its output stem, and table names. */
  fragments: string[];
  phase: string;
}

/** Accessible name per the accname algorithm as implemented by axe-core. */
function accessibleName(el: HTMLElement): string {
  return norm(axe.commons.text.accessibleText(el));
}

function interactiveElements(): HTMLElement[] {
  const found = new Set<HTMLElement>();
  for (const el of document.body.querySelectorAll<HTMLElement>(INTERACTIVE)) {
    if (el instanceof HTMLInputElement && el.type === 'hidden') continue;
    found.add(el);
  }
  return [...found];
}

/** Text a sighted user reads on the control: its own text, or the text of its label. */
function visibleText(el: HTMLElement): string {
  if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement) {
    return norm([...(el.labels ?? [])].map((l) => l.textContent ?? '').join(' '));
  }
  // Label in name concerns controls labelled by their own text. A focusable scroll container
  // (tabindex without a button or link role) is named by its region label, not by its content.
  if (el instanceof HTMLButtonElement || el instanceof HTMLAnchorElement || el.role === 'button') {
    return norm(el.textContent ?? '');
  }
  return '';
}

function describeEl(el: HTMLElement): string {
  return `<${el.tagName.toLowerCase()} class="${el.className}"> ${norm(el.outerHTML).slice(0, 120)}`;
}

function checkNames(ctx: Context): void {
  // axe reads names from a virtual tree built from the current DOM.
  axe.setup(document.body);
  try {
    checkNamesInTree(ctx);
  } finally {
    axe.teardown();
  }
}

function checkNamesInTree(ctx: Context): void {
  const controls = interactiveElements();
  const downloads: string[] = [];
  for (const el of controls) {
    const name = accessibleName(el);
    const where = `[${ctx.phase}] ${describeEl(el)} -> name "${name}"`;

    // Non-empty.
    expect(name.length, `empty accessible name ${where}`).toBeGreaterThan(0);

    // Derived from strings.ts or from the file or table name; no raw ids or placeholders.
    expect(name, `placeholder in name ${where}`).not.toMatch(/undefined|\[object|NaN|:r[0-9a-z]+:/);
    const fromStrings = PLAIN.has(name) || name.startsWith('Download ');
    const fromNames = ctx.fragments.some((f) => f !== '' && name.includes(f));
    const fromTemplate = /^(Previous|Next) page$/.test(name);
    expect(fromStrings || fromNames || fromTemplate, `unexplained name ${where}`).toBe(true);

    // WCAG 2.5.3 label in name: visible text is contained in the accessible name.
    const visible = visibleText(el);
    if (visible !== '') {
      expect(
        name.toLowerCase().includes(visible.toLowerCase()),
        `visible text "${visible}" not in name ${where}`,
      ).toBe(true);
    }

    if (el instanceof HTMLButtonElement && name.startsWith('Download ')) downloads.push(name);
  }
  // Download buttons name distinct files, so their names are distinct.
  expect(new Set(downloads).size, `duplicate download names [${ctx.phase}]`).toBe(downloads.length);
}

function checkFileInput(): void {
  const input = screen.getByLabelText(strings.a11y.intakeFile);
  axe.setup(document.body);
  const name = accessibleName(input);
  axe.teardown();
  expect(name).toBe(strings.a11y.intakeFile);
}

async function drive(sample: Sample, stem: string, tablePick: number): Promise<void> {
  const fileName = `${stem}.${sample.ext}`;
  const fragments = [fileName, outputStem(fileName), stem];

  // idle
  render(<App createClient={harness(false)} />);
  checkFileInput();
  checkNames({ fragments, phase: 'idle' });

  // selecting
  fireFileChange(screen.getByLabelText(strings.a11y.intakeFile), [
    buildFile({ name: fileName, bytes: sample.bytes }),
  ]);
  const start = screen.getByRole<HTMLButtonElement>('button', { name: strings.intake.startButton });
  await waitFor(() => expect(start.disabled).toBe(false));
  checkNames({ fragments, phase: 'selecting' });

  // done
  fireEvent.click(start);
  await screen.findByRole('button', { name: strings.intake.startOverButton });
  checkNames({ fragments, phase: `done ${sample.kind}` });

  if (sample.kind === 'ACCESS') {
    const list = screen.getByRole('list', { name: strings.preview.tablePicker });
    const entries = [...list.querySelectorAll<HTMLElement>('button')];
    expect(entries.length).toBeGreaterThan(0);
    const picked = entries[tablePick % entries.length];
    if (picked !== undefined) {
      fireEvent.click(picked);
      await waitFor(() => expect(picked.getAttribute('aria-pressed')).toBe('true'));
    }
    const tableNames = entries.map((e) => norm(e.textContent ?? ''));
    checkNames({ fragments: [...fragments, ...tableNames], phase: 'done ACCESS table selected' });
  }
  cleanup();

  // failed
  render(<App createClient={harness(true)} />);
  fireFileChange(screen.getByLabelText(strings.a11y.intakeFile), [
    buildFile({ name: fileName, bytes: sample.bytes }),
  ]);
  const start2 = screen.getByRole<HTMLButtonElement>('button', {
    name: strings.intake.startButton,
  });
  await waitFor(() => expect(start2.disabled).toBe(false));
  fireEvent.click(start2);
  await screen.findByRole('button', { name: strings.intake.startOverButton });
  checkNames({ fragments, phase: 'failed' });
  cleanup();
}

describe('Property 29: accessible names', () => {
  it('every interactive control has a non-empty, derived, label-consistent name', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom(...SAMPLES),
        arbStem,
        fc.nat({ max: 20 }),
        async (sample, stem, tablePick) => {
          try {
            await drive(sample, stem, tablePick);
          } finally {
            cleanup();
          }
        },
      ),
      { numRuns: 20 },
    );
  }, 120_000);
});
