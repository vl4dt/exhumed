import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { renderAccessFileReportOutput } from '../../src/report/access-output.js';
import { renderReportText } from '../../src/report/render.js';
import { slugifyTableNames } from '../../src/report/table-naming.js';
import { tableToCsv } from '../../src/csv/write-csv.js';
import { buildOutputSet, outputStem } from '../../src/output-set.js';
import type { OutputFile, OutputSetInput } from '../../src/output-set.js';
import { arbOutputSetCase } from './arbitraries.js';
import { arbMatchedAccessExhumation, arbHostileOkDbfExhumation } from './hostile-arbitraries.js';

/**
 * Property 3 compares against the direct calls the CLI makes today:
 *   write.ts         JSON.stringify(report) (no spacing, no trailing newline),
 *                    renderReportText(report), tableToCsv(table)
 *   access-write.ts  renderAccessFileReportOutput(fileReport, naming, csvNames).json/.text,
 *                    then the same three calls per table
 * The CLI hands each string to writeFileSync as-is, which encodes it as UTF-8 with no BOM.
 * The reference below restates that; it does not call buildOutputSet.
 */

/**
 * UTF-8 encoder written out here because core tests may not use TextEncoder. A lone surrogate
 * becomes U+FFFD, as TextEncoder does. Both sides of every comparison use it.
 */
function utf8(text: string): number[] {
  const out: number[] = [];
  for (const ch of text) {
    let cp = ch.codePointAt(0) ?? 0xfffd;
    if (cp >= 0xd800 && cp <= 0xdfff) cp = 0xfffd;
    if (cp < 0x80) out.push(cp);
    else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    else if (cp < 0x10000) {
      out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    } else {
      out.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f),
      );
    }
  }
  return out;
}

interface Expected {
  kind: OutputFile['kind'];
  tableIndex: number | null;
  text: string;
}

function expectedFiles(stem: string, input: OutputSetInput): Expected[] | null {
  if (input.format === 'DBF') {
    const { exhumation } = input;
    const out: Expected[] = [
      { kind: 'REPORT_JSON', tableIndex: null, text: JSON.stringify(exhumation.report) },
      { kind: 'REPORT_TEXT', tableIndex: null, text: renderReportText(exhumation.report) },
    ];
    if (exhumation.ok) {
      out.push({ kind: 'CSV', tableIndex: null, text: tableToCsv(exhumation.table) });
    }
    return out;
  }
  const { exhumation } = input;
  const naming = slugifyTableNames(exhumation.fileReport.tables.map((t) => t.name));
  const csvNames = naming.map((n) => `${stem}.${n.slug}.csv`);
  const fileOutput = renderAccessFileReportOutput(exhumation.fileReport, naming, csvNames);
  const out: Expected[] = [
    { kind: 'REPORT_JSON', tableIndex: null, text: fileOutput.json },
    { kind: 'REPORT_TEXT', tableIndex: null, text: fileOutput.text },
  ];
  const database = exhumation.database;
  if (database !== null) {
    if (database.tables.length !== exhumation.tableReports.length) return null;
    exhumation.tableReports.forEach((report, i) => {
      const table = database.tables[i];
      if (table === undefined) return;
      out.push({ kind: 'REPORT_JSON', tableIndex: i, text: JSON.stringify(report) });
      out.push({ kind: 'REPORT_TEXT', tableIndex: i, text: renderReportText(report) });
      out.push({ kind: 'CSV', tableIndex: i, text: tableToCsv(table) });
    });
  }
  return out;
}

function hasBom(bytes: readonly number[]): boolean {
  return bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
}

function assertContentEqual(stem: string, input: OutputSetInput): void {
  const expected = expectedFiles(stem, input);
  fc.pre(expected !== null);
  if (expected === null) return;
  const result = buildOutputSet(stem, input);
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.files.length).toBe(expected.length);
  for (const want of expected) {
    const got = result.files.filter(
      (f) => f.kind === want.kind && f.tableIndex === want.tableIndex,
    );
    expect(got.length).toBe(1);
    const file = got[0];
    if (file === undefined) return;
    expect(file.text).toBe(want.text);
    const gotBytes = utf8(file.text);
    const wantBytes = utf8(want.text);
    expect(gotBytes).toEqual(wantBytes);
    expect(hasBom(gotBytes) && !hasBom(wantBytes)).toBe(false);
  }
}

describe('buildOutputSet content', () => {
  // Feature: web-app, Property 3: buildOutputSet content equals direct calls to the underlying functions
  // **Validates: Requirements 6.5, 6.6**
  it('equals the direct calls the CLI makes, for generated and damaged files', () => {
    fc.assert(
      fc.property(arbOutputSetCase, (c) => {
        assertContentEqual(outputStem(c.fileName), c.input);
      }),
      { numRuns: 100 },
    );
  });

  // Feature: web-app, Property 3: buildOutputSet content equals direct calls to the underlying functions
  // **Validates: Requirements 6.5, 6.6**
  it('equals the direct calls the CLI makes, for hostile dBase exhumations', () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[A-Za-z0-9_-]{0,8}$/),
        arbHostileOkDbfExhumation,
        (stem, e) => {
          assertContentEqual(stem, { format: 'DBF', exhumation: e });
        },
      ),
      { numRuns: 100 },
    );
  });

  // Feature: web-app, Property 3: buildOutputSet content equals direct calls to the underlying functions
  // **Validates: Requirements 6.5, 6.6**
  it('equals the direct calls the CLI makes, for hostile Access exhumations', () => {
    fc.assert(
      fc.property(
        fc.stringMatching(/^[A-Za-z0-9_-]{0,8}$/),
        arbMatchedAccessExhumation,
        (stem, e) => {
          assertContentEqual(stem, { format: 'ACCESS', exhumation: e });
        },
      ),
      { numRuns: 100 },
    );
  });
});
