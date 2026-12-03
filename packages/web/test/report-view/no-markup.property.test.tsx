// Feature: web-app, Property 24: Hostile report text is never parsed as markup
//
// Validates: Requirements 10.9.
//
// Test-first for tasks 28.6 and 28.7. The ReportView import fails until
// packages/web/src/components/ReportView.tsx exists (named export `ReportView`, props
// `{ report: Report | AccessFileReport }`).
//
// Method: each generated report is rendered twice. The hostile render replaces the string
// fields with hostile markup; the benign render replaces the same fields with plain text.
// The benign render gives the component's own element set, so any extra element, any
// "on*" attribute, or any side effect in the hostile render comes from the data.
//
// Strings are stripped of control characters, lone surrogates and bidirectional marks
// before use: Requirement 10.8 makes the component show those as visible \uXXXX forms, so
// they are not expected verbatim in textContent. Everything else, markup and entities
// included, must appear exactly as written.
import { cleanup, render } from '@testing-library/react';
import type { AccessFileReport, Report } from '@exhumed/core';
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import { ReportView } from '../../src/components/ReportView.js';
import { arbAccessFileReport, arbHostileText, arbReport } from './arbitraries.js';

afterEach(cleanup);

const NUM_RUNS = 100;
const BENIGN = 'benign text';

interface Pwned {
  __pwned?: unknown;
}
const spy = globalThis as unknown as Pwned;

/** Removes the characters that 10.8 renders as escapes, keeping markup and entities. */
const printable = (s: string): string =>
  s.replace(
    /[\u0000-\u001f\u007f-\u009f\ud800-\udfff\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufffd]/g,
    '',
  );

const PAYLOADS: readonly string[] = [
  '<script>globalThis.__pwned = 1</script>',
  '<img src=x onerror="globalThis.__pwned = 1">',
  '<b>bold</b>',
  '&lt;',
  '&lt;script&gt;',
  '"><svg onload="globalThis.__pwned = 1">',
  '<svg/onload=globalThis.__pwned=1>',
  "'><img src=x onerror='globalThis.__pwned=1'>",
  '</td></tr></table><b>',
  '<a href="javascript:globalThis.__pwned=1">x</a>',
];

const arbHostile: fc.Arbitrary<string> = fc
  .oneof(
    { weight: 2, arbitrary: fc.constantFrom(...PAYLOADS) },
    { weight: 2, arbitrary: arbHostileText.map(printable) },
    {
      weight: 2,
      arbitrary: fc
        .tuple(
          arbHostileText.map(printable),
          fc.constantFrom(...PAYLOADS),
          arbHostileText.map(printable),
        )
        .map(([a, p, b]) => `${a}${p}${b}`),
    },
  )
  .map((s) => (s === '' ? (PAYLOADS[0] ?? BENIGN) : s));

/** Supplies the replacement for each string field, in a fixed order. */
type Pick = (original: string, asserted: boolean) => string;

function reshapeReport(r: Report, pick: Pick): Report {
  const p = (s: string): string => pick(s, false);
  const a = (s: string): string => pick(s, true);
  return {
    ...r,
    statement: a(r.statement),
    source: {
      ...r.source,
      version: r.source.version
        ? {
            ...r.source.version,
            family: p(r.source.version.family),
            note: r.source.version.note === null ? null : p(r.source.version.note),
          }
        : null,
      codepage: r.source.codepage
        ? {
            ...r.source.codepage,
            name: p(r.source.codepage.name),
            note: r.source.codepage.note === null ? null : p(r.source.codepage.note),
          }
        : null,
    },
    columns: r.columns.map((c) => ({
      ...c,
      name: a(c.name),
      sourceType: p(c.sourceType),
      normalizedType: p(c.normalizedType),
      lossReasons: c.lossReasons.map(p),
      checksum: { ...c.checksum, encodingNote: p(c.checksum.encodingNote) },
    })),
    checks: r.checks.map((c) => ({ ...c, description: p(c.description), detail: p(c.detail) })),
    diagnosticSummary: r.diagnosticSummary.map((d) => ({
      ...d,
      meaning: p(d.meaning),
      effect: p(d.effect),
      action: p(d.action),
    })),
    diagnostics: r.diagnostics.map((d) => ({
      ...d,
      message: a(d.message),
      expected: a(d.expected),
      found: a(d.found),
    })),
  };
}

function reshapeAccess(r: AccessFileReport, pick: Pick): AccessFileReport {
  const a = (s: string): string => pick(s, true);
  return {
    ...r,
    statement: a(r.statement),
    encoding: r.encoding
      ? { ...r.encoding, textEncoding: pick(r.encoding.textEncoding, false) }
      : null,
    tables: r.tables.map((t) => ({ ...t, name: a(t.name) })),
    skippedObjects: r.skippedObjects.map((s) => ({ ...s, name: a(s.name) })),
    diagnostics: r.diagnostics.map((d) => ({
      ...d,
      message: a(d.message),
      expected: a(d.expected),
      found: a(d.found),
    })),
  };
}

function reshape(r: Report | AccessFileReport, pick: Pick): Report | AccessFileReport {
  return r.schemaVersion === 1 ? reshapeReport(r, pick) : reshapeAccess(r, pick);
}

function tagCounts(root: Element): Map<string, number> {
  const counts = new Map<string, number>();
  for (const el of Array.from(root.querySelectorAll('*'))) {
    const tag = el.tagName.toLowerCase();
    counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  return counts;
}

function onAttributes(root: Element): string[] {
  const found: string[] = [];
  for (const el of [root, ...Array.from(root.querySelectorAll('*'))]) {
    for (const attr of Array.from(el.attributes)) {
      if (attr.name.toLowerCase().startsWith('on')) found.push(`${el.tagName}[${attr.name}]`);
    }
  }
  return found;
}

const verbatimTextContent = (container: Element, values: string[]): string[] => {
  const text = container.textContent ?? '';
  return values.filter((v) => !text.includes(v));
};

describe('Property 24: hostile report text is never parsed as markup', () => {
  it('creates no element, attribute or side effect from report text, and shows it verbatim', async () => {
    // Feature: web-app, Property 24: Hostile report text is never parsed as markup
    // **Validates: Requirements 10.9**
    await fc.assert(
      fc.asyncProperty(
        fc.oneof(arbReport, arbAccessFileReport),
        fc.array(arbHostile, { minLength: 1, maxLength: 12 }),
        async (report, pool) => {
          spy.__pwned = undefined;
          try {
            const benign = render(<ReportView report={reshape(report, () => BENIGN)} />);
            const ownTags = tagCounts(benign.container);
            cleanup();

            let i = 0;
            const asserted: string[] = [];
            const hostileReport = reshape(report, (_orig, mustShow) => {
              const value = pool[i++ % pool.length] ?? BENIGN;
              if (mustShow) asserted.push(value);
              return value;
            });
            const view = render(<ReportView report={hostileReport} />);

            expect(tagCounts(view.container)).toEqual(ownTags);
            expect(onAttributes(view.container)).toEqual([]);
            expect(verbatimTextContent(view.container, asserted)).toEqual([]);

            // An onerror or onload payload would run on a later task.
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
            expect(spy.__pwned).toBeUndefined();
          } finally {
            cleanup();
            spy.__pwned = undefined;
          }
        },
      ),
      { numRuns: NUM_RUNS },
    );
  });
});
