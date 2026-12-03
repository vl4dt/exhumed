// Feature: web-app, Property 25: The row preview distinguishes null, 0, "", bytes, and booleans
//
// Validates: Requirements 11.2, 11.3, 11.4.
//
// Test-first for task 30.4. The RowPreview import fails until
// packages/web/src/components/RowPreview.tsx exists (named exports `RowPreview` with props
// `{ preview: TablePreview; tableName?: string }` and `CELL_DISPLAY_LIMIT`).
//
// Layout assumed: each row of the table body has the deleted-marker cell first (Requirement
// 11.2), then one cell per column, in column order. Text is read with textContent, so no
// whitespace normalizing is applied. The kind of a cell is the set of its `cell--*` classes.
//
// Kind classes expected: null `cell--null`, "" `cell--empty`, true and false `cell--boolean`.
// Every other value (numbers, bytes, non-empty strings) carries no `cell--*` class.
//
// Long strings: truncation is covered by Property 26. Strings whose code point count, raw or
// after printable(), exceeds CELL_DISPLAY_LIMIT are cut to their first 20 code points here, so
// this property does not depend on the truncation marker or on the order of the two steps.
import { cleanup, render } from '@testing-library/react';
import { encodeRawToken } from '@exhumed/core';
import type { DbfValue } from '@exhumed/core';
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import { RowPreview } from '../../src/components/RowPreview.js';
import { printable } from '../../src/model/printable.js';
import type { TablePreview } from '../../src/model/table-preview.js';
import { strings } from '../../src/strings.js';
import { CELL_DISPLAY_LIMIT, arbTablePreview } from './arbitraries.js';

afterEach(cleanup);

const NUM_RUNS = 100;

// The keys are added by task 30.4. They are read by key so this file compiles before then.
const previewStrings = strings.preview as unknown as Record<string, string>;
const text = (key: string): string => previewStrings[key] ?? `<missing strings.preview.${key}>`;

interface Display {
  text: string;
  kind: string;
}

const codePoints = (s: string): string[] => Array.from(s);

/** The reference display of one value, restating the Requirement 11.2 to 11.4 rules. */
function expectedDisplay(value: DbfValue): Display {
  if (value === null) return { text: text('nullValue'), kind: 'cell--null' };
  if (value instanceof Uint8Array) return { text: encodeRawToken(value), kind: '' };
  if (typeof value === 'boolean') {
    return { text: value ? text('trueValue') : text('falseValue'), kind: 'cell--boolean' };
  }
  if (typeof value === 'number') {
    // Same as core tableToCsv: -0 is written as 0, NaN and the infinities as String() gives.
    return { text: Object.is(value, -0) ? '0' : String(value), kind: '' };
  }
  if (value === '') return { text: text('emptyString'), kind: 'cell--empty' };
  return { text: printable(value), kind: '' };
}

/** Keeps long strings out of this property; see the header comment. */
function shortenValue(value: DbfValue): DbfValue {
  if (typeof value !== 'string') return value;
  const over =
    codePoints(value).length > CELL_DISPLAY_LIMIT ||
    codePoints(printable(value)).length > CELL_DISPLAY_LIMIT;
  return over ? codePoints(value).slice(0, 20).join('') : value;
}

function shorten(preview: TablePreview): TablePreview {
  return {
    ...preview,
    rows: preview.rows.map((row) => ({ ...row, values: row.values.map(shortenValue) })),
  };
}

/** The `cell--*` classes of an element, sorted and joined. */
function kindOf(el: Element): string {
  return Array.from(el.classList)
    .filter((c) => c.startsWith('cell--'))
    .sort()
    .join(' ');
}

/** The (text, kind) of every value cell, by row. The first cell of a row is the deleted marker. */
function renderedCells(container: Element): Display[][] {
  const rows = Array.from(container.querySelectorAll('tbody tr'));
  return rows.map((row) =>
    Array.from((row as HTMLTableRowElement).cells)
      .slice(1)
      .map((cell) => ({ text: cell.textContent ?? '', kind: kindOf(cell) })),
  );
}

describe('Property 25: the row preview distinguishes null, 0, "", bytes and booleans', () => {
  it('shows each cell with the expected text and kind class', () => {
    // Feature: web-app, Property 25: The row preview distinguishes null, 0, "", bytes, and booleans
    // **Validates: Requirements 11.2, 11.3, 11.4**
    fc.assert(
      fc.property(arbTablePreview, (generated) => {
        const preview = shorten(generated);
        try {
          const view = render(<RowPreview preview={preview} />);
          const expected = preview.rows.map((row) => row.values.map(expectedDisplay));
          expect(renderedCells(view.container)).toEqual(expected);
        } finally {
          cleanup();
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('gives null, 0, "", empty bytes and the literal strings "null" and "NULL" distinct forms', () => {
    // Feature: web-app, Property 25: The row preview distinguishes null, 0, "", bytes, and booleans
    // **Validates: Requirements 11.2, 11.3, 11.4**
    //
    // The number 0 and the string "0" are both written `0` by core's CSV, so the string "0" is
    // required to differ from every value except the number 0.
    const arbLiteralNull = fc.constantFrom('null', 'NULL', text('nullValue'));
    fc.assert(
      fc.property(
        arbLiteralNull,
        fc.constantFrom<DbfValue>(0, -0),
        fc.boolean(),
        fc.uint8Array({ minLength: 0, maxLength: 0 }),
        (literal, zero, flag, empty) => {
          const distinct: DbfValue[] = [null, zero, '', empty, literal, flag, true, false];
          // The literal text of the markers must stay distinct from the markers themselves.
          const values: DbfValue[] = [...new Set(distinct.map((v) => v))];
          const stringZero: DbfValue = '0';
          const preview: TablePreview = {
            tableIndex: null,
            columns: [...values, stringZero].map((_, i) => ({ name: `c${i}` })),
            rows: [{ deleted: false, values: [...values, stringZero] }],
            totalRowCount: 1,
            truncated: false,
          };
          try {
            const view = render(<RowPreview preview={preview} />);
            const cells = (renderedCells(view.container)[0] ?? []).map(
              (c) => `${c.kind}|${c.text}`,
            );
            expect(cells).toHaveLength(values.length + 1);
            const forValues = cells.slice(0, values.length);
            // Every value, the string "0" excluded, has its own (text, kind) pair.
            expect(new Set(forValues).size).toBe(values.length);
            // The string "0" differs from everything but the number 0.
            const zeroIndex = values.findIndex((v) => typeof v === 'number');
            const stringZeroForm = cells[values.length];
            values.forEach((_, i) => {
              if (i !== zeroIndex) expect(cells[i]).not.toBe(stringZeroForm);
            });
          } finally {
            cleanup();
          }
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});
