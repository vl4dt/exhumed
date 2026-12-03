import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { parseDbf } from '../../src/dbf-parse.js';
import type { DbfTable } from '../../src/dbf/types.js';
import { buildReport } from '../../src/report/build.js';
import { escapeControlAndSurrogates } from '../../src/report/escape.js';
import { renderReportText } from '../../src/report/render.js';
import type { Report } from '../../src/report/types.js';
import type { Diagnostic, ParseResult } from '../../src/result.js';
import { arbDamagedFile, arbHeaderPlusBody, arbRandomBytes, arbValidFile } from '../arbitraries.js';
import { arbInconsistentParseResult } from './arbitraries.js';

// Validates: Requirements 14.2, 14.4, 14.5, 14.6, 14.7, 14.8, 14.10, 14.11, 14.12

const RUNS = { numRuns: 100 };

/** Section headings as render.ts writes them, each on a line of its own, in render order. */
const HEADINGS = ['SOURCE', 'ROWS', 'COLUMNS', 'CHECKS', 'DIAGNOSTIC SUMMARY', 'DIAGNOSTICS'];

const OMISSION =
  /^ {2}(\d+) further entries for this code are omitted here\. The JSON report lists all of them\.$/;
const GROUP = /^(.*): (\d+) raised$/;

// ---- Generators ------------------------------------------------------------------------------

const arbBase: fc.Arbitrary<ParseResult<DbfTable>> = fc.oneof(
  arbValidFile.map((f) => parseDbf(f.dbf, f.memo)),
  arbDamagedFile.map((f) => parseDbf(f.dbf, f.memo)),
  arbRandomBytes.map((bytes) => parseDbf(bytes)),
  arbHeaderPlusBody.map((bytes) => parseDbf(bytes)),
  arbInconsistentParseResult,
);

/** Codes outside the registry, so that they are never produced by a parser and never collide. */
const REPEAT_CODES = ['DBF_REPEAT_A', 'DBF_REPEAT_B', 'MEMO_REPEAT_C'];

const arbRepeats: fc.Arbitrary<Diagnostic[]> = fc
  .array(
    fc.record({
      code: fc.constantFrom(...REPEAT_CODES),
      count: fc.oneof(fc.integer({ min: 0, max: 3 }), fc.integer({ min: 15, max: 45 })),
    }),
    { maxLength: 4 },
  )
  .map((groups) => {
    const out: Diagnostic[] = [];
    let offset = 0;
    for (const g of groups) {
      for (let i = 0; i < g.count; i++) {
        out.push({
          code: g.code,
          message: `repeat ${offset}`,
          offset: offset++,
          expected: 'one',
          found: 'many',
        });
      }
    }
    return out;
  });

/** A parse result with many repeated codes added to its warnings (to its error case as well). */
const arbWithRepeats: fc.Arbitrary<ParseResult<DbfTable>> = fc
  .tuple(arbBase, arbRepeats)
  .map(([base, extra]): ParseResult<DbfTable> => ({
    ...base,
    warnings: [...base.warnings, ...extra],
  }));

const arbMax: fc.Arbitrary<number | undefined> = fc.oneof(
  fc.constant(undefined),
  fc.constantFrom(0, 1, 2, 5, 20),
  fc.integer({ min: 0, max: 60 }),
);

const arbCase = fc.record({
  result: arbWithRepeats,
  max: arbMax,
  length: fc.integer({ min: 0, max: 100_000 }),
});

// ---- Helpers ---------------------------------------------------------------------------------

function renderCase(
  result: ParseResult<DbfTable>,
  max: number | undefined,
  length: number,
): { report: Report; text: string; lines: string[] } {
  const report = buildReport(result, { dbfByteLength: length });
  const text = renderReportText(report, max === undefined ? undefined : { maxPerCode: max });
  return { report, text, lines: text.split('\n') };
}

function headingIndexes(lines: string[]): number[] {
  return HEADINGS.map((h) => lines.indexOf(h));
}

// Feature: verification-report, Property 14: Rendered text is ordered, complete, and capped
describe('renderReportText structure', () => {
  it('writes the section headings in the fixed order', () => {
    fc.assert(
      fc.property(arbCase, ({ result, max, length }) => {
        const { lines } = renderCase(result, max, length);
        const idx = headingIndexes(lines);
        for (const i of idx) expect(i).toBeGreaterThanOrEqual(0);
        for (let i = 1; i < idx.length; i++) expect(idx[i]!).toBeGreaterThan(idx[i - 1]!);
      }),
      RUNS,
    );
  });

  it('puts the outcome and error explanation right after the statement when unreadable', () => {
    fc.assert(
      fc.property(arbCase, ({ result, max, length }) => {
        const { report, text, lines } = renderCase(result, max, length);
        expect(lines[0]).toBe(report.statement);
        const outcomeAt = lines.indexOf(`Outcome: ${report.outcome}`);
        expect(outcomeAt).toBe(2);
        if (report.outcome !== 'UNREADABLE') {
          expect(text).not.toContain('The file could not be read');
          return;
        }
        const first = headingIndexes(lines)[0]!;
        const explained = lines.findIndex((l) => l.startsWith('The file could not be read'));
        expect(explained).toBe(3);
        expect(explained).toBeLessThan(first);
        const err = report.diagnostics.find((d) => d.severity === 'error');
        if (err !== undefined) {
          expect(lines[3]).toBe(
            `The file could not be read. Error code: ${escapeControlAndSurrogates(err.code)}`,
          );
          expect(lines[4]!.startsWith('Meaning: ')).toBe(true);
          expect(lines[5]!.startsWith('Effect: ')).toBe(true);
          expect(lines[6]!.startsWith('Action: ')).toBe(true);
          expect(lines[7]).toBe('');
          expect(first).toBe(8);
        }
      }),
      RUNS,
    );
  });

  it('contains every diagnostic code, check id, column checksum, and per-column field', () => {
    fc.assert(
      fc.property(arbCase, ({ result, max, length }) => {
        const { report, text, lines } = renderCase(result, max, length);
        for (const d of report.diagnostics) {
          expect(text).toContain(escapeControlAndSurrogates(d.code));
        }
        for (const k of report.checks) {
          expect(text).toContain(escapeControlAndSurrogates(k.id));
        }
        for (const c of report.columns) {
          expect(text).toContain(escapeControlAndSurrogates(c.checksum.value));
          expect(text).toContain(`Column ${c.index}: ${escapeControlAndSurrogates(c.name)}`);
        }
        const count = (prefix: string): number => lines.filter((l) => l.startsWith(prefix)).length;
        const n = report.columns.length;
        for (const label of [
          'Source type: ',
          'Normalized type: ',
          'Length: ',
          'Decimals: ',
          'Values: ',
          'Null: ',
          'Empty: ',
          'Present: ',
          'Checksum (',
        ]) {
          expect(count(`  ${label}`)).toBe(n);
        }
        expect(count('  Loss: ')).toBe(n);
      }),
      RUNS,
    );
  });

  it('writes at most maxPerCode entries per code and states the omitted count', () => {
    fc.assert(
      fc.property(arbCase, ({ result, max, length }) => {
        const { report, lines } = renderCase(result, max, length);
        const cap = max ?? 20;
        const expected = new Map<string, number>();
        for (const d of report.diagnostics) {
          const code = escapeControlAndSurrogates(d.code);
          expected.set(code, (expected.get(code) ?? 0) + 1);
        }

        const start = lines.indexOf('DIAGNOSTICS');
        const section = lines.slice(start + 1);
        const seen = new Map<string, { raised: number; entries: number; omitted: number[] }>();
        // A code may itself begin with spaces, so a group header cannot be told apart from an
        // entry line by its indentation. Parse by shape instead: a header is followed by whole
        // four-line entries (Offset, Message, Expected, Found), then an optional omission line.
        for (let i = 0; i < section.length;) {
          const g = GROUP.exec(section[i]!);
          if (g === null) {
            i++;
            continue;
          }
          const current = { raised: Number(g[2]), entries: 0, omitted: [] as number[] };
          seen.set(g[1]!, current);
          i++;
          while (
            i + 3 < section.length &&
            section[i]!.startsWith('  Offset ') &&
            section[i + 1]!.startsWith('    Message: ') &&
            section[i + 2]!.startsWith('    Expected: ') &&
            section[i + 3]!.startsWith('    Found: ')
          ) {
            current.entries++;
            i += 4;
          }
          const o = OMISSION.exec(section[i] ?? '');
          if (o !== null) {
            current.omitted.push(Number(o[1]));
            i++;
          }
        }

        expect([...seen.keys()].sort()).toEqual([...expected.keys()].sort());
        for (const [code, total] of expected) {
          const got = seen.get(code)!;
          expect(got.raised).toBe(total);
          expect(got.entries).toBe(Math.min(total, cap));
          expect(got.entries).toBeLessThanOrEqual(cap);
          if (total > cap) expect(got.omitted).toEqual([total - cap]);
          else expect(got.omitted).toEqual([]);
        }
      }),
      RUNS,
    );
  });

  it('gives identical text when the same report is rendered twice', () => {
    fc.assert(
      fc.property(arbCase, ({ result, max, length }) => {
        const report = buildReport(result, { dbfByteLength: length });
        const options = max === undefined ? undefined : { maxPerCode: max };
        const first = renderReportText(report, options);
        expect(renderReportText(report, options)).toBe(first);
      }),
      RUNS,
    );
  });
});
