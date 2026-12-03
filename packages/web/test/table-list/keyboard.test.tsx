// Keyboard operability of the table list (web-app, task 32.5).
// **Validates: Requirements 12.4**
//
// Limitation: jsdom does not move focus on Tab and does not synthesise a click from Enter or
// Space on a button. The tab sequence is therefore computed from the DOM (focusable elements in
// document order, excluding tabindex=-1), and for Enter and Space the test dispatches the key
// events and then the click that a browser's default action would produce. Real-browser
// keyboard checks happen in the Playwright e2e (task 44).
import { cleanup, fireEvent, render } from '@testing-library/react';
import fc from 'fast-check';
import { useState } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { TableList } from '../../src/components/TableList.js';
import { arbMixedTableListCase, realTableListCases } from './arbitraries.js';
import type { TableListCase } from './arbitraries.js';

afterEach(cleanup);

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

function seededCase(): TableListCase {
  const sample = fc
    .sample(arbMixedTableListCase, { seed: 3205, numRuns: 50 })
    .find((c) => c.tables.length >= 3);
  if (sample === undefined) throw new Error('no seeded case with three tables');
  return sample;
}

function firstRealCase(): TableListCase {
  const found = Object.values(realTableListCases).find((c) => c.tables.length > 0);
  if (found === undefined) throw new Error('no real case with tables');
  return found;
}

function Harness({
  tableCase,
  calls,
}: {
  tableCase: TableListCase;
  calls: number[];
}): ReactElement {
  const [selected, setSelected] = useState<number | null>(null);
  return (
    <TableList
      tables={tableCase.tables}
      naming={tableCase.naming}
      selectedIndex={selected}
      onSelect={(index: number) => {
        calls.push(index);
        setSelected(index);
      }}
    />
  );
}

const CASES: readonly (readonly [string, () => TableListCase])[] = [
  ['a real Access file', firstRealCase],
  ['a seeded generated case', seededCase],
];

describe.each(CASES)('table list keyboard operability (%s)', (_name, makeCase) => {
  it('renders every entry as a native button that is not removed from the tab order', () => {
    const tableCase = makeCase();
    const { container } = render(<Harness tableCase={tableCase} calls={[]} />);
    const entries = Array.from(container.querySelectorAll('ol > li > button'));
    expect(entries).toHaveLength(tableCase.tables.length);
    for (const el of entries) {
      expect(el.tagName).toBe('BUTTON');
      expect(el.getAttribute('type')).toBe('button');
      expect(el.hasAttribute('disabled')).toBe(false);
      const tabIndex = (el as HTMLButtonElement).tabIndex;
      expect(tabIndex).toBeGreaterThanOrEqual(0);
    }
  });

  it('visits every entry in document order in the tab sequence', () => {
    const tableCase = makeCase();
    const { container } = render(<Harness tableCase={tableCase} calls={[]} />);
    const entries = Array.from(container.querySelectorAll('ol > li > button'));
    expect(tabSequence(container)).toEqual(entries);
  });

  it('accepts focus on each entry', () => {
    const tableCase = makeCase();
    const { container } = render(<Harness tableCase={tableCase} calls={[]} />);
    for (const el of tabSequence(container)) {
      el.focus();
      expect(document.activeElement).toBe(el);
    }
  });

  it.each([
    ['Enter', 'Enter'],
    ['Space', ' '],
  ])('selects the focused entry on %s', (_label, key) => {
    const tableCase = makeCase();
    const calls: number[] = [];
    const { container } = render(<Harness tableCase={tableCase} calls={calls} />);
    const entries = tabSequence(container);
    entries.forEach((el, i) => {
      el.focus();
      expect(document.activeElement).toBe(el);
      fireEvent.keyDown(el, { key, code: key === ' ' ? 'Space' : 'Enter' });
      // Browser default action for a button: Enter clicks on keydown, Space on keyup.
      if (key === ' ') fireEvent.keyUp(el, { key, code: 'Space' });
      fireEvent.click(el);
      expect(calls).toHaveLength(i + 1);
      expect(calls[i]).toBe(i);
      expect(el.getAttribute('aria-pressed')).toBe('true');
    });
    expect(calls).toEqual(entries.map((_el, i) => i));
  });
});
