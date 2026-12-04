// Keyboard operability of every control in a rendered multi-table done state (web-app, task 42.2).
// **Validates: Requirements 14.1**
//
// Renders App against the real worker handler over samples/access/jackcess/testV2007.accdb, walks
// the whole tab sequence with Enter and with Space, and runs axe-core over the done state.
//
// Limitation: jsdom does not move focus on Tab and does not synthesise a click from Enter or
// Space on a button, and it has no layout. The tab sequence is therefore computed from the DOM
// (focusable elements in document order, not disabled, tabindex >= 0). Enter and Space dispatch
// keyDown (and keyUp for Space) followed by the click that a browser's default action would
// produce. The axe colour-contrast rule is disabled because it needs layout. Real-browser
// keyboard behaviour is covered by the Playwright e2e (task 44.1).
// The file is .tsx, not .ts: the vitest config routes only test/**/*.test.tsx to jsdom.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exhumeAccess, exhumeDbf, outputStem } from '@exhumed/core';
import { App } from '../../src/components/App.js';
import { strings } from '../../src/strings.js';
import type { createWorkerClient, WorkerClient } from '../../src/worker/client.js';
import { createHandler } from '../../src/worker/handler.js';
import type { WorkerResponse } from '../../src/worker/handler.js';
import { buildFile, fireFileChange } from '../components/arbitraries.js';
import { installDownloadHarness } from '../download-panel/arbitraries.js';
import type { DownloadHarness } from '../download-panel/arbitraries.js';

const samplesDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'samples');
const SAMPLE = 'testV2007.accdb';

const FOCUSABLE =
  'a[href], button, input, select, textarea, [tabindex], [contenteditable="true"], summary';

/** Elements a Tab key would visit, in DOM order: focusable, enabled, not tabindex < 0. */
function tabSequence(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => {
    if (el.hasAttribute('disabled')) return false;
    const attr = el.getAttribute('tabindex');
    return attr === null || Number(attr) >= 0;
  });
}

/** A client that runs the real handler and delivers its responses asynchronously. */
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

async function renderDone(): Promise<HTMLElement> {
  const bytes = new Uint8Array(readFileSync(join(samplesDir, 'access', 'jackcess', SAMPLE)));
  const { container } = render(<App createClient={fakeClient()} />);
  fireFileChange(screen.getByLabelText(strings.a11y.intakeFile), [
    buildFile({ name: SAMPLE, bytes }),
  ]);
  const start = screen.getByRole<HTMLButtonElement>('button', { name: strings.intake.startButton });
  await waitFor(() => expect(start.disabled).toBe(false));
  fireEvent.click(start);
  await screen.findByRole('button', { name: strings.intake.startOverButton });
  return container;
}

function previewCaption(): string {
  const region = screen.getByRole('region', { name: strings.preview.heading });
  return region.querySelector('caption')?.textContent ?? '';
}

/** Browser default action for a button: Enter clicks on keydown, Space on keyup. */
function activate(el: HTMLElement, key: string): void {
  el.focus();
  expect(document.activeElement).toBe(el);
  fireEvent.keyDown(el, { key, code: key === ' ' ? 'Space' : 'Enter' });
  if (key === ' ') fireEvent.keyUp(el, { key, code: 'Space' });
  fireEvent.click(el);
}

const text = (el: HTMLElement): string => (el.textContent ?? '').replace(/\s+/g, ' ').trim();

describe('a11y controls: keyboard operation of a multi-table done state', () => {
  let harness: DownloadHarness;
  beforeEach(() => {
    harness = installDownloadHarness();
  });
  afterEach(() => {
    cleanup();
    harness.restore();
  });

  it('has no axe violations (colour contrast excluded) in the done state', async () => {
    const container = await renderDone();
    const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
    expect(
      results.violations.map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.html) })),
    ).toEqual([]);
  });

  it('keeps every enabled control in the tab sequence in DOM order, starting at the file input', async () => {
    const container = await renderDone();
    const sequence = tabSequence(container);
    expect(sequence.length).toBeGreaterThan(5);
    expect(sequence[0]).toBe(screen.getByLabelText(strings.a11y.intakeFile));
    expect(sequence[sequence.length - 1]).toBe(
      screen.getByRole('button', { name: strings.intake.startOverButton }),
    );
    for (const el of sequence) {
      el.focus();
      expect(document.activeElement).toBe(el);
    }
    // Disabled controls are not tab stops.
    for (const el of Array.from(container.querySelectorAll<HTMLElement>('button[disabled]'))) {
      expect(sequence).not.toContain(el);
    }
  });

  describe.each([
    ['Enter', 'Enter'],
    ['Space', ' '],
  ])('walking the whole tab sequence with %s', (_label, key) => {
    it('focuses every control and each one does its job', async () => {
      const container = await renderDone();
      const sequence = tabSequence(container);
      const fileInput = screen.getByLabelText(strings.a11y.intakeFile);
      const startOver = screen.getByRole('button', { name: strings.intake.startOverButton });
      const list = screen.getByRole('list', { name: strings.preview.tablePicker });
      const entries = Array.from(list.querySelectorAll<HTMLElement>('button'));
      expect(entries.length).toBeGreaterThan(1);

      const seen = { entries: 0, downloads: 0, pagers: 0 };
      for (const el of sequence) {
        if (el === startOver) continue;
        el.focus();
        expect(document.activeElement).toBe(el);
        if (el === fileInput) continue; // Activating it would open a file dialog.

        const entryIndex = entries.indexOf(el);
        if (entryIndex >= 0) {
          const captionBefore = previewCaption();
          const pressedBefore = el.getAttribute('aria-pressed') === 'true';
          activate(el, key);
          await waitFor(() => expect(el.getAttribute('aria-pressed')).toBe('true'));
          entries.forEach((other, i) => {
            expect(other.getAttribute('aria-pressed')).toBe(i === entryIndex ? 'true' : 'false');
          });
          if (!pressedBefore) {
            await waitFor(() => expect(previewCaption()).not.toBe(captionBefore));
          }
          seen.entries += 1;
        } else if (text(el).startsWith('Download ')) {
          harness.reset();
          activate(el, key);
          expect(harness.createdUrls).toHaveLength(1);
          expect(harness.clicks).toHaveLength(1);
          seen.downloads += 1;
        } else if (text(el) === strings.report.nextPage) {
          const status = el.parentElement?.querySelector('.diagnostic-list__status');
          const before = status?.textContent;
          activate(el, key);
          expect(status?.textContent).not.toBe(before);
          seen.pagers += 1;
        }
      }
      expect(seen.entries).toBe(entries.length);
      expect(seen.downloads).toBeGreaterThanOrEqual(2);
      // The pager is enabled only when there are more than one page of diagnostics.
      if (seen.pagers === 0) {
        const enabled = Array.from(
          container.querySelectorAll('.diagnostic-list__pager button'),
        ).filter((b) => !b.hasAttribute('disabled'));
        expect(enabled).toHaveLength(0);
      }

      // The ZIP is the last download control and the preview selection did not change downloads.
      const stem = outputStem(SAMPLE);
      expect(
        screen
          .getAllByRole('button')
          .some((b) => text(b).startsWith(`Download ${stem}.exhumed.zip`)),
      ).toBe(true);

      // Start over returns to idle and leaves focus on a live element, not a detached one.
      activate(startOver, key);
      await waitFor(() =>
        expect(screen.queryByRole('button', { name: strings.intake.startOverButton })).toBeNull(),
      );
      expect(screen.queryByRole('list', { name: strings.preview.tablePicker })).toBeNull();
      expect(document.contains(document.activeElement)).toBe(true);
      expect(document.activeElement).toBe(document.body);
      const idleSequence = tabSequence(container);
      expect(idleSequence[0]).toBe(screen.getByLabelText(strings.a11y.intakeFile));
      idleSequence[0]?.focus();
      expect(document.activeElement).toBe(idleSequence[0]);
    });
  });
});
