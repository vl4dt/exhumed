// Property 28: choosing a table shows that table alone as selected (web-app, task 32.3).
// Written ahead of TableList.tsx (task 32.4); the component import fails until that task lands.
// Feature: web-app, Property 28: Choosing a table shows that table alone as selected
// **Validates: Requirements 12.2, 12.3**
//
// Contract used by every assertion below:
// - TableList is controlled. Entry i is a <button type="button"> inside one <li> of an <ol>.
// - aria-pressed is "true" only on the entry at selectedIndex and "false" on the others.
// - Activating entry i calls onSelect(i) exactly once.
// - Non-colour cue (for 32.4): the selected entry carries the class `table-list__entry--selected`,
//   and no other entry does. The class goes on the button.
import { cleanup, fireEvent, render } from '@testing-library/react';
import fc from 'fast-check';
import { useState } from 'react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { TableList } from '../../src/components/TableList.js';
import { arbNonEmptyTableListCase } from './arbitraries.js';
import type { TableListCase } from './arbitraries.js';

afterEach(cleanup);

const NUM_RUNS = 100;
const SELECTED_CLASS = 'table-list__entry--selected';

interface HarnessProps {
  tableCase: TableListCase;
  initial: number | null;
  calls: number[];
}

/** Holds selectedIndex in state and records every onSelect call. */
function Harness({ tableCase, initial, calls }: HarnessProps): ReactElement {
  const [selected, setSelected] = useState<number | null>(initial);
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

function entryButtons(container: HTMLElement): HTMLButtonElement[] {
  const items = Array.from(container.querySelectorAll('ol > li'));
  return items.map((li) => {
    const buttons = li.querySelectorAll('button');
    if (buttons.length !== 1)
      throw new Error(`expected one button per entry, found ${buttons.length}`);
    return buttons[0] as HTMLButtonElement;
  });
}

function pressedIndexes(buttons: readonly HTMLButtonElement[]): number[] {
  const out: number[] = [];
  buttons.forEach((b, i) => {
    if (b.getAttribute('aria-pressed') === 'true') out.push(i);
  });
  return out;
}

function markedIndexes(buttons: readonly HTMLButtonElement[]): number[] {
  const out: number[] = [];
  buttons.forEach((b, i) => {
    if (b.classList.contains(SELECTED_CLASS)) out.push(i);
  });
  return out;
}

describe('Property 28: choosing a table shows that table alone as selected', () => {
  it('after each click exactly the clicked entry is pressed, marked, and reported once', () => {
    fc.assert(
      fc.property(
        arbNonEmptyTableListCase.chain((tableCase) =>
          fc.record({
            tableCase: fc.constant(tableCase),
            clicks: fc.array(fc.integer({ min: 0, max: tableCase.tables.length - 1 }), {
              minLength: 1,
              maxLength: 5,
            }),
          }),
        ),
        ({ tableCase, clicks }) => {
          try {
            const calls: number[] = [];
            const { container } = render(
              <Harness tableCase={tableCase} initial={null} calls={calls} />,
            );
            const buttons = entryButtons(container);
            expect(buttons).toHaveLength(tableCase.tables.length);
            expect(pressedIndexes(buttons)).toEqual([]);

            clicks.forEach((index, step) => {
              fireEvent.click(buttons[index] as HTMLButtonElement);
              expect(pressedIndexes(buttons)).toEqual([index]);
              expect(markedIndexes(buttons)).toEqual([index]);
              buttons.forEach((b, i) => {
                expect(b.getAttribute('aria-pressed')).toBe(i === index ? 'true' : 'false');
                expect(b.getAttribute('type')).toBe('button');
              });
              expect(calls).toHaveLength(step + 1);
              expect(calls[step]).toBe(index);
            });
          } finally {
            cleanup();
          }
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });

  it('with selectedIndex null no entry is pressed or marked', () => {
    fc.assert(
      fc.property(arbNonEmptyTableListCase, (tableCase) => {
        try {
          const { container } = render(
            <TableList
              tables={tableCase.tables}
              naming={tableCase.naming}
              selectedIndex={null}
              onSelect={() => undefined}
            />,
          );
          const buttons = entryButtons(container);
          expect(buttons).toHaveLength(tableCase.tables.length);
          expect(pressedIndexes(buttons)).toEqual([]);
          expect(markedIndexes(buttons)).toEqual([]);
          buttons.forEach((b) => expect(b.getAttribute('aria-pressed')).toBe('false'));
        } finally {
          cleanup();
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('shows the selection it is given, without any click', () => {
    fc.assert(
      fc.property(
        arbNonEmptyTableListCase.chain((tableCase) =>
          fc.record({
            tableCase: fc.constant(tableCase),
            selected: fc.integer({ min: 0, max: tableCase.tables.length - 1 }),
          }),
        ),
        ({ tableCase, selected }) => {
          try {
            const { container } = render(
              <TableList
                tables={tableCase.tables}
                naming={tableCase.naming}
                selectedIndex={selected}
                onSelect={() => undefined}
              />,
            );
            const buttons = entryButtons(container);
            expect(pressedIndexes(buttons)).toEqual([selected]);
            expect(markedIndexes(buttons)).toEqual([selected]);
          } finally {
            cleanup();
          }
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});
