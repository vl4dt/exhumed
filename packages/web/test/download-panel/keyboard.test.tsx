// Keyboard operability of the download controls (web-app, task 34.6).
// **Validates: Requirements 8.5**
//
// Limitation: jsdom does not move focus on Tab and does not synthesise a click from Enter or
// Space on a button. The tab sequence is therefore computed from the DOM (focusable elements in
// document order, excluding disabled and tabindex < 0), and for Enter and Space the test
// dispatches the key events and then the click that a browser's default action would produce.
// Real-browser keyboard checks happen in the Playwright e2e (task 44).
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { OutputFile, OutputFileKind } from '@exhumed/core';
import { DownloadPanel } from '../../src/components/DownloadPanel.js';
import { strings } from '../../src/strings.js';
import { buildRealFiles, installDownloadHarness } from './arbitraries.js';
import type { DownloadHarness } from './arbitraries.js';

const STEM = 'ledger';
const encoder = new TextEncoder();

const FOCUSABLE =
  'a[href], button, input, select, textarea, [tabindex], [contenteditable="true"], summary';

const KIND_RANK: Readonly<Record<OutputFileKind, number>> = {
  REPORT_JSON: 0,
  REPORT_TEXT: 1,
  CSV: 2,
};

/** Elements a Tab key would visit, in DOM order: focusable, enabled, not tabindex < 0. */
function tabSequence(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => {
    if (el.hasAttribute('disabled')) return false;
    const attr = el.getAttribute('tabindex');
    return attr === null || Number(attr) >= 0;
  });
}

function collapse(text: string | null): string {
  return (text ?? '').replace(/\s+/g, ' ').trim();
}

/** File-level group first, then tables by index; reports before the CSV inside each group. */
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

const files = buildRealFiles(STEM, 'access-many-tables');
const expectedLabels = [
  ...groupOrder(files).map((f) =>
    strings.download.fileLabel(f.name, encoder.encode(f.text).length),
  ),
  strings.download.zipLabel(`${STEM}.exhumed.zip`, files.length),
].map(collapse);

describe('download controls keyboard operability (a multi-table Access file)', () => {
  let harness: DownloadHarness;
  beforeEach(() => {
    harness = installDownloadHarness();
  });
  afterEach(() => {
    cleanup();
    harness.restore();
  });

  it('uses a real case with a file-level group and several table groups', () => {
    const tables = new Set(files.map((f) => f.tableIndex).filter((t) => t !== null));
    expect(files.some((f) => f.tableIndex === null)).toBe(true);
    expect(tables.size).toBeGreaterThanOrEqual(2);
  });

  it('renders every file control and the ZIP control as an enabled native button in the tab order', () => {
    const { container } = render(<DownloadPanel files={files} stem={STEM} />);
    const buttons = Array.from(container.querySelectorAll('button'));
    expect(buttons).toHaveLength(files.length + 1);
    for (const el of buttons) {
      expect(el.tagName).toBe('BUTTON');
      expect(el.getAttribute('type')).toBe('button');
      expect(el.hasAttribute('disabled')).toBe(false);
      expect(el.tabIndex).toBeGreaterThanOrEqual(0);
    }
  });

  it('visits every control in document order: file-level group, table groups, then ZIP', () => {
    const { container } = render(<DownloadPanel files={files} stem={STEM} />);
    const sequence = tabSequence(container);
    expect(sequence).toEqual(Array.from(container.querySelectorAll('button')));
    expect(sequence.map((el) => collapse(el.textContent))).toEqual(expectedLabels);
  });

  it('accepts focus on each control', () => {
    const { container } = render(<DownloadPanel files={files} stem={STEM} />);
    for (const el of tabSequence(container)) {
      el.focus();
      expect(document.activeElement).toBe(el);
    }
  });

  it.each([
    ['Enter', 'Enter'],
    ['Space', ' '],
  ])('triggers exactly one download per activation with %s', (_label, key) => {
    const { container } = render(<DownloadPanel files={files} stem={STEM} />);
    const controls = tabSequence(container);
    expect(controls).toHaveLength(files.length + 1);
    for (const el of controls) {
      harness.reset();
      el.focus();
      expect(document.activeElement).toBe(el);
      fireEvent.keyDown(el, { key, code: key === ' ' ? 'Space' : 'Enter' });
      // Browser default action for a button: Enter clicks on keydown, Space on keyup.
      if (key === ' ') fireEvent.keyUp(el, { key, code: 'Space' });
      fireEvent.click(el);
      expect(harness.createdUrls).toHaveLength(1);
      expect(harness.clicks).toHaveLength(1);
    }
  });
});
