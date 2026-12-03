// Property 26: long preview cells are truncated with an accurate remainder count
// (web-app, task 30.3). Written ahead of RowPreview.tsx (task 30.4); the component import fails
// until that task lands.
// Feature: web-app, Property 26: Long preview cells are truncated with an accurate remainder count
// **Validates: Requirements 11.5**
//
// Reading of Requirement 11.5, used by every assertion below:
// - The unit is the Unicode code point. The requirement says "characters"; the Glossary and
//   design Property 26 define Cell_Display_Limit in code points, and a surrogate pair is one.
//   The text is never cut between the two halves of a pair.
// - The limit applies to the source string, before printable(). The first CELL_DISPLAY_LIMIT
//   code points are taken, then printable() is applied to them. Escape expansion (`\u{000A}`)
//   does not count against the limit and does not change the remainder count.
// - The marker is strings.preview.truncatedCell(n), n being the code points left out.
// - A string of CELL_DISPLAY_LIMIT code points or fewer is shown whole, with no marker.
// - `=RAW:` tokens are not asserted here. The requirement and the design speak of a string or a
//   cell's text, and Property 25 covers the token. A byte value of at most 64 bytes is far
//   under the limit in any case.
// - The cell text is read from textContent, so no whitespace normalizer applies.
import { cleanup, render } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import { RowPreview } from '../../src/components/RowPreview.js';
import { printable } from '../../src/model/printable.js';
import { sliceTablePreview } from '../../src/model/table-preview.js';
import { strings } from '../../src/strings.js';
import { arbBoundaryString, arbLongString, CELL_DISPLAY_LIMIT } from './arbitraries.js';

afterEach(cleanup);

const NUM_RUNS = 100;
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

/** Long text with characters that printable() expands, so expansion is exercised. */
const arbEscapingLong: fc.Arbitrary<string> = fc
  .array(fc.constantFrom('a', '\n', '\t', '\u202e', '\u0001', '\u{1f600}', '\u00e9'), {
    minLength: CELL_DISPLAY_LIMIT - 10,
    maxLength: CELL_DISPLAY_LIMIT + 60,
  })
  .map((parts) => parts.join(''));

/** Renders one string in a one-column, one-row table and returns the value cell's text. */
function cellText(value: string): string {
  const preview = sliceTablePreview(
    { columns: [{ name: 'v' }], rows: [{ deleted: false, values: [value] }] },
    null,
  );
  const { container } = render(<RowPreview preview={preview} />);
  const row = container.querySelector('tbody tr');
  if (row === null) throw new Error('no body row rendered');
  const cell = row.lastElementChild;
  if (cell === null) throw new Error('no cell rendered');
  return cell.textContent ?? '';
}

/** Checks one string against the contract and cleans up the render. */
function check(value: string): void {
  try {
    const text = cellText(value);
    const points = Array.from(value);
    expect(text).not.toMatch(LONE_SURROGATE);
    if (points.length <= CELL_DISPLAY_LIMIT) {
      expect(text).toBe(printable(value));
      return;
    }
    const shown = points.slice(0, CELL_DISPLAY_LIMIT).join('');
    const hidden = points.slice(CELL_DISPLAY_LIMIT).join('');
    const remaining = points.length - CELL_DISPLAY_LIMIT;
    const prefix = printable(shown);
    expect(text.startsWith(prefix)).toBe(true);
    expect(text.slice(prefix.length).trim()).toBe(strings.preview.truncatedCell(remaining));
    expect(Array.from(hidden)).toHaveLength(remaining);
    expect(shown + hidden).toBe(value);
  } finally {
    cleanup();
  }
}

describe('Property 26: cell truncation', () => {
  it('shows the first limit code points and the exact remainder for a long string', () => {
    fc.assert(fc.property(arbLongString, check), { numRuns: NUM_RUNS });
  });

  it('shows a string at or under the limit whole, and one over it truncated by one', () => {
    fc.assert(fc.property(arbBoundaryString, check), { numRuns: NUM_RUNS });
  });

  it('counts the limit before escaping, so escape expansion does not shorten the prefix', () => {
    fc.assert(fc.property(arbEscapingLong, check), { numRuns: NUM_RUNS });
  });
});
