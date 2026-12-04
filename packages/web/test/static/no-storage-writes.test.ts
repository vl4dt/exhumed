// @vitest-environment jsdom
// Persistent-storage test (web-app, task 42.3, requirement 1.7).
// Dynamic part: spies on every browser persistence API across a full run of App with the real
// worker handler (a DBF with a memo, an Access file, table selection, a file download, the ZIP,
// and Start over), then asserts that none of them was called.
// Static part: scans packages/web/src for the persistence API names after blanking comments.
// The file name ends in `.ts`, so the node project would pick it up; the docblock above selects
// jsdom for this file.
// Validates: Requirements 1.7
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exhumeAccess, exhumeDbf } from '@exhumed/core';
import '../setup/jsdom-realm.js';
import { createElement } from 'react';
import { App } from '../../src/components/App.js';
import { strings } from '../../src/strings.js';
import type { createWorkerClient, WorkerClient } from '../../src/worker/client.js';
import { createHandler } from '../../src/worker/handler.js';
import type { WorkerResponse } from '../../src/worker/handler.js';
import { buildFile, fireFileChange } from '../components/arbitraries.js';
import { installDownloadHarness } from '../download-panel/arbitraries.js';
import type { DownloadHarness } from '../download-panel/arbitraries.js';

const here = dirname(fileURLToPath(import.meta.url));
const samplesDir = join(here, '..', '..', '..', '..', 'samples');
const srcDir = resolve(here, '..', '..', 'src');

function sampleFile(...parts: string[]): File {
  const name = parts[parts.length - 1] ?? 'unnamed';
  return buildFile({ name, bytes: new Uint8Array(readFileSync(join(samplesDir, ...parts))) });
}

// ---- Spies -----------------------------------------------------------------------------------

interface Spies {
  calls: string[];
  restore(): void;
}

type Writable = Record<string, unknown>;

/** Replaces `target[key]` with a recording function, or defines it when absent. */
function recordMethod(
  target: object,
  key: string,
  label: string,
  calls: string[],
  restores: Array<() => void>,
): void {
  const writable = target as Writable;
  const had = Object.prototype.hasOwnProperty.call(target, key);
  const original = Object.getOwnPropertyDescriptor(target, key);
  const fake = (): unknown => {
    calls.push(label);
    return undefined;
  };
  Object.defineProperty(target, key, { configurable: true, writable: true, value: fake });
  restores.push(() => {
    if (had && original !== undefined) Object.defineProperty(target, key, original);
    else delete writable[key];
  });
}

function installSpies(): Spies {
  const calls: string[] = [];
  const restores: Array<() => void> = [];

  for (const key of ['setItem', 'removeItem', 'clear']) {
    recordMethod(Storage.prototype, key, `Storage.${key}`, calls, restores);
  }

  // document.cookie: the accessor lives on Document.prototype in jsdom.
  const cookieOwner = Document.prototype;
  const cookieOriginal = Object.getOwnPropertyDescriptor(cookieOwner, 'cookie');
  Object.defineProperty(cookieOwner, 'cookie', {
    configurable: true,
    get(this: Document): string {
      calls.push('document.cookie get');
      return cookieOriginal?.get?.call(this) ?? '';
    },
    set(this: Document, value: string) {
      calls.push('document.cookie set');
      cookieOriginal?.set?.call(this, value);
    },
  });
  restores.push(() => {
    if (cookieOriginal !== undefined) Object.defineProperty(cookieOwner, 'cookie', cookieOriginal);
    else delete (cookieOwner as unknown as Writable)['cookie'];
  });

  // indexedDB: stub when jsdom lacks it, then record open.
  const g = globalThis as unknown as Writable;
  const idbHad = 'indexedDB' in g;
  const idbOriginal = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  if (!idbHad) {
    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      writable: true,
      value: {},
    });
  }
  recordMethod(globalThis.indexedDB as object, 'open', 'indexedDB.open', calls, restores);
  restores.push(() => {
    if (!idbHad) delete g['indexedDB'];
    else if (idbOriginal !== undefined) Object.defineProperty(globalThis, 'indexedDB', idbOriginal);
  });

  // Cache API: stub when absent, then record open and put.
  const cachesHad = 'caches' in g;
  const cachesOriginal = Object.getOwnPropertyDescriptor(globalThis, 'caches');
  if (!cachesHad) {
    Object.defineProperty(globalThis, 'caches', { configurable: true, writable: true, value: {} });
  }
  recordMethod(globalThis.caches as object, 'open', 'caches.open', calls, restores);
  recordMethod(globalThis.caches as object, 'put', 'caches.put', calls, restores);
  restores.push(() => {
    if (!cachesHad) delete g['caches'];
    else if (cachesOriginal !== undefined)
      Object.defineProperty(globalThis, 'caches', cachesOriginal);
  });

  // navigator.serviceWorker.register, only when present.
  const sw: unknown = (navigator as unknown as Writable)['serviceWorker'];
  if (typeof sw === 'object' && sw !== null) {
    recordMethod(sw, 'register', 'serviceWorker.register', calls, restores);
  }

  return {
    calls,
    restore() {
      for (const fn of restores.reverse()) fn();
    },
  };
}

// ---- Fake client over the real handler -------------------------------------------------------

function harness(): { createClient: typeof createWorkerClient } {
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
  const createClient: typeof createWorkerClient = (onMessage) => {
    deliver = onMessage;
    return fake;
  };
  return { createClient };
}

async function startRun(): Promise<void> {
  const start = screen.getByRole<HTMLButtonElement>('button', { name: strings.intake.startButton });
  await waitFor(() => expect(start.disabled).toBe(false));
  fireEvent.click(start);
  await screen.findByRole('button', { name: strings.intake.startOverButton });
}

function downloadButtons(): HTMLElement[] {
  return screen.getAllByRole('button').filter((b) => (b.textContent ?? '').startsWith('Download '));
}

// ---- Dynamic part ----------------------------------------------------------------------------

describe('no persistent storage writes during a full run', () => {
  let spies: Spies;
  let downloads: DownloadHarness;

  beforeEach(() => {
    downloads = installDownloadHarness();
    spies = installSpies();
  });

  afterEach(() => {
    cleanup();
    spies.restore();
    downloads.restore();
    vi.restoreAllMocks();
  });

  it('calls no storage, cookie, indexedDB, Cache API or service worker function', async () => {
    const h = harness();
    render(createElement(App, { createClient: h.createClient }));

    // DBF with a memo sidecar.
    fireFileChange(screen.getByLabelText(strings.a11y.intakeFile), [
      sampleFile('dbf', 'codebase', 'PEOPLE.DBF'),
    ]);
    fireFileChange(await screen.findByLabelText(strings.a11y.intakeMemo), [
      sampleFile('dbf', 'codebase', 'PEOPLE.FPT'),
    ]);
    await startRun();
    const single = downloadButtons().find((b) => !(b.textContent ?? '').includes('.exhumed.zip'));
    expect(single).toBeDefined();
    if (single !== undefined) fireEvent.click(single);
    const zip = downloadButtons().find((b) => (b.textContent ?? '').includes('.exhumed.zip'));
    expect(zip).toBeDefined();
    if (zip !== undefined) fireEvent.click(zip);
    await waitFor(() => expect(downloads.clicks.length).toBe(2));

    // Start over, then an Access file with table selection.
    fireEvent.click(screen.getByRole('button', { name: strings.intake.startOverButton }));
    fireFileChange(screen.getByLabelText(strings.a11y.intakeFile), [
      sampleFile('access', 'jackcess', 'testV2007.accdb'),
    ]);
    await startRun();
    const list = screen.getByRole('list', { name: strings.preview.tablePicker });
    const entries = list.querySelectorAll('button');
    const second = entries[1];
    expect(second).toBeDefined();
    if (second !== undefined) {
      fireEvent.click(second);
      await waitFor(() => expect(second.getAttribute('aria-pressed')).toBe('true'));
    }
    const file = downloadButtons().find((b) => !(b.textContent ?? '').includes('.exhumed.zip'));
    if (file !== undefined) fireEvent.click(file);
    await waitFor(() => expect(downloads.clicks.length).toBe(3));

    fireEvent.click(screen.getByRole('button', { name: strings.intake.startOverButton }));

    expect(spies.calls).toEqual([]);
  });
});

// ---- Static part -----------------------------------------------------------------------------

/** Blanks line and block comments, keeping string literals and line structure. */
function blankComments(src: string): string {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const ch = src.charAt(i);
    const next = src.charAt(i + 1);
    if (ch === '/' && next === '/') {
      while (i < src.length && src.charAt(i) !== '\n') i += 1;
    } else if (ch === '/' && next === '*') {
      i += 2;
      while (i < src.length && !(src.charAt(i) === '*' && src.charAt(i + 1) === '/')) {
        out += src.charAt(i) === '\n' ? '\n' : ' ';
        i += 1;
      }
      i += 2;
    } else if (ch === "'" || ch === '"' || ch === '`') {
      out += ch;
      i += 1;
      while (i < src.length && src.charAt(i) !== ch) {
        if (src.charAt(i) === '\\') {
          out += src.charAt(i);
          i += 1;
        }
        out += src.charAt(i);
        i += 1;
      }
      out += ch;
      i += 1;
    } else {
      out += ch;
      i += 1;
    }
  }
  return out;
}

function sourceFiles(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) found.push(...sourceFiles(full));
    else if (/\.(ts|tsx)$/.test(entry.name)) found.push(full);
  }
  return found;
}

const FORBIDDEN: ReadonlyArray<readonly [string, RegExp]> = [
  ['localStorage', /\blocalStorage\b/],
  ['sessionStorage', /\bsessionStorage\b/],
  ['indexedDB', /\bindexedDB\b/],
  ['document.cookie', /\bdocument\s*\.\s*cookie\b/],
  ['caches.', /\bcaches\s*\./],
  ['serviceWorker', /\bserviceWorker\b/],
];

describe('no persistence API names in packages/web/src', () => {
  const files = sourceFiles(srcDir);

  it('finds source files to scan', () => {
    expect(files.length).toBeGreaterThan(10);
  });

  it('blanks comments before matching', () => {
    const blanked = blankComments("// localStorage\n/* caches.open */ const a = 'x';");
    expect(FORBIDDEN.some(([, re]) => re.test(blanked))).toBe(false);
    expect(/\blocalStorage\b/.test(blankComments('localStorage.setItem()'))).toBe(true);
  });

  it('uses none of the persistence APIs outside comments', () => {
    const findings: string[] = [];
    for (const file of files) {
      const code = blankComments(readFileSync(file, 'utf8'));
      for (const [name, re] of FORBIDDEN) {
        if (re.test(code)) findings.push(`${file}: ${name}`);
      }
    }
    expect(findings).toEqual([]);
  });
});
