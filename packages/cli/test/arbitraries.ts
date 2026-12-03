// Test-only generators for the CLI package. Never shipped.
import * as fc from 'fast-check';
import type { DbfColumn, DbfTable, DbfValue } from '@exhumed/core';

/** Characters that force RFC 4180 quoting, mixed with ordinary ones. */
const arbHostileChar = fc.constantFrom(
  ',',
  '"',
  '\r',
  '\n',
  'a',
  'Z',
  '0',
  ' ',
  '-',
  '=',
  'é',
  '€',
);

/** Strings built mostly from CSV-significant characters; includes the empty string. */
export const arbHostileString: fc.Arbitrary<string> = fc
  .array(arbHostileChar, { maxLength: 12 })
  .map((chars) => chars.join(''));

/** Byte arrays: the empty array, arbitrary arrays, and one array covering every byte 0-255. */
export const arbByteArray: fc.Arbitrary<Uint8Array> = fc.oneof(
  fc.constant(new Uint8Array(0)),
  fc.uint8Array({ maxLength: 32 }),
  fc.shuffledSubarray(Array.from({ length: 256 }, (_, i) => i)).map((a) => Uint8Array.from(a)),
  fc.constant(Uint8Array.from({ length: 256 }, (_, i) => i)),
);

/** One generator over the five `DbfValue` variants. */
export const arbDbfValue: fc.Arbitrary<DbfValue> = fc.oneof(
  fc.constant(null),
  fc.oneof(
    fc.constantFrom(0, -0, 1, -1),
    fc.integer(),
    fc.double({ noNaN: true, noDefaultInfinity: true }),
  ),
  fc.boolean(),
  fc.oneof(arbHostileString, fc.string({ maxLength: 16 })),
  arbByteArray,
);

const arbColumnName: fc.Arbitrary<string> = fc.oneof(
  fc.stringMatching(/^[A-Z_][A-Z0-9_]{0,9}$/),
  arbHostileString,
);

function makeColumn(index: number, name: string): DbfColumn {
  return {
    index,
    name,
    sourceType: 'C',
    type: 'string',
    length: 10,
    decimals: 0,
    nullable: true,
  };
}

/** Arbitrary table: any column count (including zero), any row count, `deleted` flags. */
export const arbDbfTable: fc.Arbitrary<DbfTable> = fc
  .array(arbColumnName, { maxLength: 6 })
  .chain((names) =>
    fc
      .array(
        fc.record({
          deleted: fc.boolean(),
          values: fc.array(arbDbfValue, { minLength: names.length, maxLength: names.length }),
        }),
        { maxLength: 8 },
      )
      .map((rows): DbfTable => ({
        version: { byte: 0x03, family: 'DBASE_III' },
        header: {
          declared: { recordCount: rows.length, headerLength: 32, recordLength: 1 },
          computed: { recordCount: rows.length, headerLength: 32, recordLength: 1 },
          languageDriver: 0,
          codepage: 'CP437',
        },
        columns: names.map((name, i) => makeColumn(i, name)),
        rows,
      })),
  );

/** Characters valid in a file name on every common filesystem. */
const arbNameChar = fc.constantFrom(
  ...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-'.split(''),
);
const arbNameSegment = fc.array(arbNameChar, { minLength: 1, maxLength: 8 }).map((c) => c.join(''));

/**
 * File name with a base name and a final extension. The base may itself contain dots
 * (multi-dot names), so only the final extension is the stem boundary.
 */
export const arbSafeFileNameSegment: fc.Arbitrary<{
  base: string;
  ext: string;
  fileName: string;
}> = fc
  .record({
    parts: fc.array(arbNameSegment, { minLength: 1, maxLength: 3 }),
    ext: arbNameSegment,
  })
  .map(({ parts, ext }) => {
    const base = parts.join('.');
    return { base, ext, fileName: `${base}.${ext}` };
  });

// ---- Exhumation, Report, and run-outcome generators ------------------------------------------

import { buildReport } from '@exhumed/core';
import type { Exhumation, ParseResult, Report, ReportInput } from '@exhumed/core';

const arbReportInput: fc.Arbitrary<ReportInput> = fc.oneof(
  fc.record({ dbfByteLength: fc.nat({ max: 1 << 20 }) }),
  fc.record({
    dbfByteLength: fc.nat({ max: 1 << 20 }),
    memoByteLength: fc.nat({ max: 1 << 20 }),
  }),
);

const arbFailedParse: fc.Arbitrary<ParseResult<DbfTable>> = fc.record({
  ok: fc.constant(false as const),
  error: fc.record({
    code: fc.constantFrom('DBF_HEADER_TRUNCATED', 'DBF_INTERNAL_ERROR'),
    message: fc.string({ maxLength: 16 }),
    offset: fc.nat({ max: 64 }),
    expected: fc.string({ maxLength: 16 }),
    found: fc.string({ maxLength: 16 }),
  }),
  warnings: fc.constant([]),
});

/**
 * A full `Report`, built through core's public `buildReport`: either from a generated
 * recovered table or from a failed parse (outcome UNREADABLE).
 */
export const arbReport: fc.Arbitrary<Report> = fc.oneof(
  fc
    .tuple(arbDbfTable, arbReportInput)
    .map(([table, input]) => buildReport({ ok: true, value: table, warnings: [] }, input)),
  fc.tuple(arbFailedParse, arbReportInput).map(([parse, input]) => buildReport(parse, input)),
);

const stubReport: Report = buildReport(
  {
    ok: false,
    error: { code: 'DBF_HEADER_TRUNCATED', message: '', offset: 0, expected: '', found: '' },
    warnings: [],
  },
  { dbfByteLength: 0 },
);

/**
 * A lightweight `Exhumation`: `ok`, a minimal table or `null`, and a report whose only
 * meaningful field is `summary.warningCount`. `warningCount` is generated independently of `ok`.
 */
export const arbExhumationStub: fc.Arbitrary<Exhumation> = fc
  .tuple(fc.boolean(), fc.nat({ max: 5 }))
  .map(([ok, warningCount]): Exhumation => {
    const report: Report = { ...stubReport, summary: { ...stubReport.summary, warningCount } };
    if (ok) {
      const table: DbfTable = {
        version: { byte: 0x03, family: 'DBASE_III' },
        header: {
          declared: { recordCount: 0, headerLength: 32, recordLength: 1 },
          computed: { recordCount: 0, headerLength: 32, recordLength: 1 },
          languageDriver: 0,
          codepage: 'CP437',
        },
        columns: [],
        rows: [],
      };
      return { ok: true, table, report };
    }
    return { ok: false, table: null, report };
  });

export type RunOutcomeInput =
  { kind: 'usage-error' } | { kind: 'exhumation'; exhumation: Exhumation };

/** The `resolveOutcome` input union; `warningCount` of 0 and above both occur often. */
export const arbRunOutcomeInput: fc.Arbitrary<RunOutcomeInput> = fc.oneof(
  fc.constant<RunOutcomeInput>({ kind: 'usage-error' }),
  arbExhumationStub.map((exhumation): RunOutcomeInput => ({ kind: 'exhumation', exhumation })),
);
