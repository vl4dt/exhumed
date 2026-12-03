// Property 27: the Access table list shows every table's five facts in order (web-app, task 32.2).
// Written ahead of TableList.tsx (task 32.4).
// Feature: web-app, Property 27: The Access table list shows every table's five facts in order
// Validates: Requirements 12.1, 12.5.
//
// Contract: `TableList` renders an <ol> labelled `strings.preview.tablePicker` with one <li> per
// table, in order. Each <li> holds one <button type="button"> that shows, in this order, the
// zero-based index, `printable(name)`, `printable(slug)`, `formatCount(rowCount)` and
// `formatCount(diagnosticCount)`. With no tables, `strings.tableList.noTables` is shown and no
// list is rendered.
import { cleanup, render } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import { TableList } from '../../src/components/TableList.js';
import { printable } from '../../src/model/printable.js';
import { formatCount, strings } from '../../src/strings.js';
import { arbTableListCase, type TableListCase } from './arbitraries.js';

afterEach(cleanup);

const NUM_RUNS = 100;

/** The five facts of requirement 12.1, as the text each is expected to appear as. */
function factsOf(c: TableListCase, i: number): string[] {
  const t = c.tables[i];
  const n = c.naming[i];
  if (t === undefined || n === undefined) throw new Error(`case has no table at ${String(i)}`);
  return [
    formatCount(t.index),
    printable(t.name),
    printable(n.slug),
    formatCount(t.rowCount),
    formatCount(t.diagnosticCount),
  ];
}

/** The text that labels the list, by aria-label or by aria-labelledby. */
function labelOf(list: Element): string {
  const direct = list.getAttribute('aria-label');
  if (direct !== null) return direct;
  const ids = (list.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter((s) => s !== '');
  return ids
    .map((id) => list.ownerDocument.getElementById(id)?.textContent ?? '')
    .join(' ')
    .trim();
}

/** Each fact is found, verbatim, after the end of the previous one. */
function expectInOrder(text: string, facts: readonly string[]): void {
  let from = 0;
  for (const fact of facts) {
    const at = text.indexOf(fact, from);
    expect(at, `fact ${JSON.stringify(fact)} after offset ${String(from)}`).toBeGreaterThanOrEqual(
      0,
    );
    from = at + fact.length;
  }
}

describe('Property 27: table list shape', () => {
  it('lists every table with its five facts in order', () => {
    fc.assert(
      fc.property(arbTableListCase, fc.boolean(), (c, hasSelection) => {
        try {
          const selectedIndex = hasSelection && c.tables.length > 0 ? 0 : null;
          const { container } = render(
            <TableList
              tables={c.tables}
              naming={c.naming}
              selectedIndex={selectedIndex}
              onSelect={() => undefined}
            />,
          );
          const lists = container.querySelectorAll('ol');
          if (c.tables.length === 0) {
            expect(lists.length).toBe(0);
            expect(container.textContent ?? '').toContain(strings.tableList.noTables);
            return;
          }
          expect(lists.length).toBe(1);
          const list = lists[0];
          if (list === undefined) throw new Error('no list');
          expect(labelOf(list)).toBe(strings.preview.tablePicker);

          const items = Array.from(list.children);
          expect(items.length).toBe(c.tables.length);
          items.forEach((item, i) => {
            expect(item.tagName).toBe('LI');
            const buttons = item.querySelectorAll('button');
            expect(buttons.length).toBe(1);
            expect(buttons[0]?.getAttribute('type')).toBe('button');
            expectInOrder(item.textContent ?? '', factsOf(c, i));
          });
        } finally {
          cleanup();
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
