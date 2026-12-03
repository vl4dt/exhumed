import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { CODES } from '../../src/codes.js';
import type { DbfTable } from '../../src/dbf/types.js';
import { buildReport } from '../../src/report/build.js';
import { escapeControlAndSurrogates } from '../../src/report/escape.js';
import { renderReportText } from '../../src/report/render.js';
import { BANNED_TERMS, STATEMENT } from '../../src/report/statement.js';
import type { ReportInput } from '../../src/report/types.js';
import type { Diagnostic, ParseResult } from '../../src/result.js';
import {
  arbHostileDiagnostic,
  arbHostileText,
  arbInconsistentParseResult,
  arbSafeAlphabetString,
} from './arbitraries.js';

// Validates: Requirements 14.3, 14.9, 14.13, 14.14

const RUNS = { numRuns: 100 };

const FORBIDDEN_CONTROL = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/;
const UNPAIRED_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3|\ufe0f/u;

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

const arbEscapeInput: fc.Arbitrary<string> = fc.oneof(
  arbHostileText,
  arbAnyUnits,
  arbSafeAlphabetString,
);

describe('escapeControlAndSurrogates', () => {
  // Feature: verification-report, Property 15: Rendering escapes hostile characters and stays within a safe character set
  it('removes controls and unpaired surrogates and uses the exact uppercase-hex form', () => {
    fc.assert(
      fc.property(arbEscapeInput, (text) => {
        const out = escapeControlAndSurrogates(text);
        expect(FORBIDDEN_CONTROL.test(out)).toBe(false);
        expect(out.includes('\n')).toBe(false);
        expect(UNPAIRED_SURROGATE.test(out)).toBe(false);
        expect(out).toBe(expectedEscape(text));
      }),
      RUNS,
    );
  });

  // Feature: verification-report, Property 15: Rendering escapes hostile characters and stays within a safe character set
  it('copies valid surrogate pairs and other characters through unchanged', () => {
    const arbPassThrough: fc.Arbitrary<string> = fc
      .array(
        fc.oneof(
          fc.integer({ min: 0x20, max: 0x7e }).map((c) => String.fromCharCode(c)),
          fc.integer({ min: 0xa0, max: 0xd7ff }).map((c) => String.fromCharCode(c)),
          fc.integer({ min: 0xe000, max: 0xffff }).map((c) => String.fromCharCode(c)),
          fc.integer({ min: 0x10000, max: 0x10ffff }).map((c) => String.fromCodePoint(c)),
        ),
        { maxLength: 24 },
      )
      .map((parts) => parts.join(''));
    fc.assert(
      fc.property(arbPassThrough, (text) => {
        expect(escapeControlAndSurrogates(text)).toBe(text);
      }),
      RUNS,
    );
  });
});

interface Case {
  result: ParseResult<DbfTable>;
  input: ReportInput;
}

const arbLengths: fc.Arbitrary<ReportInput> = fc
  .record({
    dbfByteLength: fc.integer({ min: 0, max: 4096 }),
    memoByteLength: fc.option(fc.integer({ min: 0, max: 4096 }), { nil: undefined }),
  })
  .map(({ dbfByteLength, memoByteLength }): ReportInput => {
    const input: ReportInput = { dbfByteLength };
    if (memoByteLength !== undefined) input.memoByteLength = memoByteLength;
    return input;
  });

const arbUnreadableHostile: fc.Arbitrary<ParseResult<DbfTable>> = fc
  .record({
    error: arbHostileDiagnostic,
    warnings: fc.array(arbHostileDiagnostic, { maxLength: 6 }),
  })
  .map(({ error, warnings }): ParseResult<DbfTable> => ({ ok: false, error, warnings }));

const arbHostileCase: fc.Arbitrary<Case> = fc.record({
  result: fc.oneof(arbInconsistentParseResult, arbUnreadableHostile),
  input: arbLengths,
});

const arbSafeCode: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom(...Object.keys(CODES)),
  arbSafeAlphabetString,
);

const arbSafeDiagnostic: fc.Arbitrary<Diagnostic> = fc.record({
  code: arbSafeCode,
  message: arbSafeAlphabetString,
  offset: fc.oneof(
    fc.integer({ min: 0, max: 4096 }),
    fc.constantFrom(-1, 1.5, Infinity, NaN, 0xffffffff),
  ),
  expected: arbSafeAlphabetString,
  found: arbSafeAlphabetString,
});

/** Every string copied from the file is drawn from the safe alphabet. */
const arbSafeCase: fc.Arbitrary<Case> = fc.record({
  result: fc.oneof(
    arbInconsistentParseResult.chain((r) =>
      r.ok
        ? fc
            .record({
              names: fc.array(arbSafeAlphabetString, {
                minLength: r.value.columns.length,
                maxLength: r.value.columns.length,
              }),
              warnings: fc.array(arbSafeDiagnostic, { maxLength: 4 }),
            })
            .map(({ names, warnings }): ParseResult<DbfTable> => ({
              ok: true,
              warnings,
              value: {
                ...r.value,
                columns: r.value.columns.map((c, i) => ({ ...c, name: names[i] ?? '' })),
              },
            }))
        : fc.constant(r),
    ),
    fc
      .record({ error: arbSafeDiagnostic, warnings: fc.array(arbSafeDiagnostic, { maxLength: 4 }) })
      .map(({ error, warnings }): ParseResult<DbfTable> => ({ ok: false, error, warnings })),
  ),
  input: arbLengths,
});

describe('renderReportText character safety', () => {
  // Feature: verification-report, Property 15: Rendering escapes hostile characters and stays within a safe character set
  it('emits no control other than LF, no tab, no ESC, and no unpaired surrogate for hostile strings', () => {
    fc.assert(
      fc.property(arbHostileCase, ({ result, input }) => {
        const report = buildReport(result, input);
        const text = renderReportText(report);
        expect(FORBIDDEN_CONTROL.test(text)).toBe(false);
        expect(text.includes('\t')).toBe(false);
        expect(text.includes('\u001b')).toBe(false);
        expect(text.includes('\r')).toBe(false);
        expect(UNPAIRED_SURROGATE.test(text)).toBe(false);
        expect(renderReportText(report)).toBe(text);
      }),
      RUNS,
    );
  });

  // Feature: verification-report, Property 15: Rendering escapes hostile characters and stays within a safe character set
  it('writes the escape form of each hostile column name and diagnostic field', () => {
    fc.assert(
      fc.property(arbHostileCase, ({ result, input }) => {
        const report = buildReport(result, input);
        const text = renderReportText(report);
        for (const c of report.columns) {
          expect(text).toContain(`: ${expectedEscape(c.name)}\n`);
        }
        for (const d of report.diagnostics.slice(0, 1)) {
          // The first entry of its code is within the default per-code cap.
          expect(text).toContain(`    Message: ${expectedEscape(d.message)}\n`);
          expect(text).toContain(`    Expected: ${expectedEscape(d.expected)}\n`);
          expect(text).toContain(`    Found: ${expectedEscape(d.found)}\n`);
        }
      }),
      RUNS,
    );
  });

  // Feature: verification-report, Property 15: Rendering escapes hostile characters and stays within a safe character set
  it('keeps text outside the Statement free of "!", emoji, and Banned_Terms for safe-alphabet strings', () => {
    fc.assert(
      fc.property(arbSafeCase, ({ result, input }) => {
        const report = buildReport(result, input);
        const text = renderReportText(report);
        const outside = text.split(STATEMENT).join('');
        expect(outside.includes('!')).toBe(false);
        expect(EMOJI.test(outside)).toBe(false);
        const lower = outside.toLowerCase();
        for (const term of BANNED_TERMS) {
          expect(lower.includes(term), `contains "${term}"`).toBe(false);
        }
      }),
      RUNS,
    );
  });
});
