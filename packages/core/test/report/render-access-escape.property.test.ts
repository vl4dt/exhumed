import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { renderAccessFileReportText } from '../../src/report/render-access.js';
import type { AccessFileReport } from '../../src/report/types.js';
import { arbAccessFileReport, arbHostileAccessFileReport } from './access-report-arbitraries.js';

// Feature: access-surfaces, Property 3: Access report rendering escapes hostile text and never throws
// Validates: Requirements 1.6, 1.7

const RUNS = { numRuns: 100 };

const FORBIDDEN_CONTROL = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/;
const UNPAIRED_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

const hex = (n: number, width: number): string => n.toString(16).toUpperCase().padStart(width, '0');

/** Reference escaper, written over code points instead of code units. */
function expectedEscape(text: string): string {
  let out = '';
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp <= 0x1f || (cp >= 0x7f && cp <= 0x9f)) out += `\\u{${hex(cp, 2)}}`;
    else if (cp >= 0xd800 && cp <= 0xdfff) out += `\\u{${hex(cp, 4)}}`;
    else out += ch;
  }
  return out;
}

const arbAnyUnits: fc.Arbitrary<string> = fc
  .array(fc.integer({ min: 0, max: 0xffff }), { maxLength: 24 })
  .map((units) => String.fromCharCode(...units));

/** Plain malformed JSON-like values, including strings with lone surrogates. */
const arbJsonLike: fc.Arbitrary<unknown> = fc.oneof(
  fc.anything(),
  fc.jsonValue(),
  arbAnyUnits,
  fc.constantFrom(undefined, null, NaN, Infinity, -Infinity, 0, -0, '', true, false),
  fc.array(fc.anything(), { maxLength: 4 }),
  fc.dictionary(fc.string(), fc.anything(), { maxKeys: 4 }),
);

const TOP_KEYS = [
  'schemaVersion',
  'statement',
  'outcome',
  'source',
  'encoding',
  'tables',
  'skippedObjects',
  'diagnostics',
  'summary',
] as const;

const arbDamaged: fc.Arbitrary<unknown> = fc
  .record({
    base: arbHostileAccessFileReport,
    key: fc.constantFrom(...TOP_KEYS),
    action: fc.constantFrom('delete', 'replace'),
    replacement: arbJsonLike,
    nested: fc.boolean(),
    nestedReplacement: arbJsonLike,
  })
  .map(({ base, key, action, replacement, nested, nestedReplacement }): unknown => {
    const copy: Record<string, unknown> = { ...base };
    if (action === 'delete') delete copy[key];
    else copy[key] = replacement;
    if (nested) {
      // Replace the first element of a list field, or a field of `source`, with junk.
      const tables = copy['tables'];
      if (Array.isArray(tables) && tables.length > 0) {
        copy['tables'] = [nestedReplacement, ...tables.slice(1)];
      }
      const source = copy['source'];
      if (typeof source === 'object' && source !== null && !Array.isArray(source)) {
        copy['source'] = { ...source, input: nestedReplacement };
      }
    }
    return copy;
  });

const arbMalformed: fc.Arbitrary<unknown> = fc.oneof(arbJsonLike, arbDamaged);

function render(value: unknown): string {
  // The renderer takes any value at runtime; the cast narrows nothing it relies on.
  return renderAccessFileReportText(value as AccessFileReport);
}

function expectSafeText(text: string): void {
  expect(typeof text).toBe('string');
  expect(FORBIDDEN_CONTROL.test(text)).toBe(false);
  expect(text.includes('\r')).toBe(false);
  expect(text.includes('\u001b')).toBe(false);
  expect(UNPAIRED_SURROGATE.test(text)).toBe(false);
}

describe('renderAccessFileReportText escaping and totality', () => {
  it('returns a string without raw controls or unpaired surrogates for any report', () => {
    fc.assert(
      fc.property(arbAccessFileReport, (report) => {
        expectSafeText(renderAccessFileReportText(report));
      }),
      RUNS,
    );
  });

  it('writes the escape form of each hostile table and skipped-object name', () => {
    fc.assert(
      fc.property(arbHostileAccessFileReport, (report) => {
        const text = renderAccessFileReportText(report);
        for (const t of report.tables) {
          expect(text).toContain(expectedEscape(t.name));
        }
        for (const s of report.skippedObjects) {
          expect(text).toContain(expectedEscape(s.name));
        }
      }),
      RUNS,
    );
  });

  it('does not mutate the report it renders', () => {
    fc.assert(
      fc.property(arbHostileAccessFileReport, (report) => {
        const before = structuredClone(report);
        renderAccessFileReportText(report);
        expect(report).toEqual(before);
      }),
      RUNS,
    );
  });

  it('returns a safe string for malformed and unrelated values', () => {
    fc.assert(
      fc.property(arbMalformed, (value) => {
        let text: unknown;
        expect(() => {
          text = render(value);
        }).not.toThrow();
        expect(typeof text).toBe('string');
        expectSafeText(text as string);
      }),
      RUNS,
    );
  });

  it('returns a string for the fixed degenerate inputs', () => {
    for (const value of [undefined, null, 0, NaN, '', 'x', true, [], {}, [null], { tables: 1 }]) {
      let text: unknown;
      expect(() => {
        text = render(value);
      }).not.toThrow();
      expect(typeof text).toBe('string');
    }
  });
});
