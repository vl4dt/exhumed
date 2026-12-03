// Feature: web-app, Property 23: Diagnostic paging always reaches every diagnostic, with an
// accurate count.
// Validates: Requirements 10.7, 10.11.
//
// Test-first for src/components/DiagnosticList.tsx (task 28.6). Contract relied on:
//   - `DiagnosticList` and `DIAGNOSTIC_PAGE_SIZE` (100) are named exports; props are
//     `{ diagnostics }`.
//   - The page indicator is `strings.report.pageStatus(page, pages, total)`.
//   - Buttons named `strings.report.previousPage` / `nextPage` are disabled (not hidden) at the
//     first / last page. A list of zero entries shows `strings.report.noDiagnostics`.
//   - Each entry shows its code in a <code> element, and no other <code> element is rendered
//     inside the list. Entries carry no data attribute, so an entry is identified by its
//     position in the ordered <code> texts, compared against the input slice.
//   - Code text is shown with control characters, unpaired surrogates and bidirectional marks
//     as `\u{XXXX}` (Requirement 10.8). `shownCode` below is the shared `printable` helper.
import { cleanup, fireEvent, render } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import { DiagnosticList, DIAGNOSTIC_PAGE_SIZE } from '../../src/components/DiagnosticList.js';
import { printable } from '../../src/model/printable.js';
import { strings } from '../../src/strings.js';
import {
  arbPagingDiagnosticList,
  DIAGNOSTIC_PAGE_SIZE as EXPECTED_PAGE_SIZE,
} from './arbitraries.js';

const NUM_RUNS = 100;
afterEach(cleanup);

/** Exact text matching: generated text may hold runs of spaces the default matcher folds. */
const verbatim = { exact: true, normalizer: (s: string): string => s } as const;

/** The visible form of a code under Requirement 10.8: the web escaping rule, `printable`. */
const shownCode = printable;

describe('Property 23: diagnostic paging reaches every diagnostic with an accurate count', () => {
  it('uses the page size the generators assume', () => {
    expect(DIAGNOSTIC_PAGE_SIZE).toBe(EXPECTED_PAGE_SIZE);
  });

  it('visits every page in order, shows each diagnostic once, and reports the count', () => {
    fc.assert(
      fc.property(arbPagingDiagnosticList, (diagnostics) => {
        try {
          const total = diagnostics.length;
          const pages = Math.max(1, Math.ceil(total / DIAGNOSTIC_PAGE_SIZE));
          const view = render(<DiagnosticList diagnostics={diagnostics} />);
          const codesShown = (): string[] =>
            Array.from(view.container.querySelectorAll('code')).map((c) => c.textContent ?? '');
          const previous = (): HTMLButtonElement | null =>
            view.queryByRole('button', {
              name: strings.report.previousPage,
            }) as HTMLButtonElement | null;
          const next = (): HTMLButtonElement | null =>
            view.queryByRole('button', {
              name: strings.report.nextPage,
            }) as HTMLButtonElement | null;

          if (total === 0) {
            expect(view.queryAllByText(strings.report.noDiagnostics, verbatim).length).toBe(1);
            expect(codesShown()).toEqual([]);
            for (const b of [previous(), next()]) if (b !== null) expect(b.disabled).toBe(true);
            return;
          }

          const expectedPage = (page: number): string[] =>
            diagnostics
              .slice((page - 1) * DIAGNOSTIC_PAGE_SIZE, page * DIAGNOSTIC_PAGE_SIZE)
              .map((d) => shownCode(d.code));
          const assertPage = (page: number): void => {
            expect(codesShown()).toEqual(expectedPage(page));
            expect(
              view.queryAllByText(strings.report.pageStatus(page, pages, total), verbatim).length,
            ).toBeGreaterThanOrEqual(1);
            expect(view.queryByText(strings.report.noDiagnostics, verbatim)).toBeNull();
            const prev = previous();
            const nxt = next();
            expect(prev).not.toBeNull();
            expect(nxt).not.toBeNull();
            expect(prev?.disabled).toBe(page === 1);
            expect(nxt?.disabled).toBe(page === pages);
          };

          // Forward: click Next until it is disabled.
          const forward: string[][] = [];
          let page = 1;
          assertPage(page);
          forward.push(codesShown());
          for (let guard = 0; guard <= pages && next()?.disabled === false; guard += 1) {
            fireEvent.click(next() as HTMLButtonElement);
            page += 1;
            assertPage(page);
            forward.push(codesShown());
          }
          expect(page).toBe(pages);
          expect(forward.length).toBe(pages);
          // The union of the pages is the input, each diagnostic once, in order.
          expect(forward.flat()).toEqual(diagnostics.map((d) => shownCode(d.code)));

          // Backward: Previous retraces the same pages.
          for (let guard = 0; guard <= pages && previous()?.disabled === false; guard += 1) {
            fireEvent.click(previous() as HTMLButtonElement);
            page -= 1;
            assertPage(page);
            expect(codesShown()).toEqual(forward[page - 1]);
          }
          expect(page).toBe(1);
        } finally {
          cleanup();
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
