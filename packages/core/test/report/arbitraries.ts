// Generators for the verification-report property tests (design.md "New generators").
//
// Composed from fast-check combinators only (record, array, oneof, chain, map, constant,
// constantFrom, primitives), so shrinking works. There are no hand-written random loops.
// Generators that need no dbf-parser writer build their data directly.

import fc from 'fast-check';
import { CODES } from '../../src/codes.js';
import type { DbfColumn, DbfTable, DbfValue } from '../../src/dbf/types.js';
import type { GenericColumn, GenericTable } from '../../src/report/generic-table.js';
import type { Diagnostic, ParseResult } from '../../src/result.js';

// ---- Strings ---------------------------------------------------------------------------------

const LONE_HIGH = '\ud800';
const LONE_LOW = '\udc00';

const arbC0: fc.Arbitrary<string> = fc.integer({ min: 0x00, max: 0x1f }).map(chr);
const arbC1: fc.Arbitrary<string> = fc.integer({ min: 0x80, max: 0x9f }).map(chr);
const arbDel: fc.Arbitrary<string> = fc.constant('\u007f');
const arbLoneSurrogate: fc.Arbitrary<string> = fc.oneof(
  fc.integer({ min: 0xd800, max: 0xdbff }).map(chr),
  fc.integer({ min: 0xdc00, max: 0xdfff }).map(chr),
  fc.constantFrom(LONE_HIGH, LONE_LOW),
);
const arbValidPair: fc.Arbitrary<string> = fc
  .tuple(fc.integer({ min: 0xd800, max: 0xdbff }), fc.integer({ min: 0xdc00, max: 0xdfff }))
  .map(([hi, lo]) => chr(hi) + chr(lo));
const arbReplacement: fc.Arbitrary<string> = fc.constant('\ufffd');
const arbPlainChar: fc.Arbitrary<string> = fc.integer({ min: 0x20, max: 0x7e }).map(chr);

function chr(code: number): string {
  return String.fromCharCode(code);
}

/** Printable ASCII fragments, controls, surrogates (paired and lone), and U+FFFD. */
const arbHostileFragment: fc.Arbitrary<string> = fc.oneof(
  { weight: 4, arbitrary: arbPlainChar },
  { weight: 2, arbitrary: arbC0 },
  { weight: 1, arbitrary: arbDel },
  { weight: 2, arbitrary: arbC1 },
  { weight: 2, arbitrary: arbLoneSurrogate },
  { weight: 1, arbitrary: arbValidPair },
  { weight: 1, arbitrary: arbReplacement },
);

/** A string mixing C0 and C1 controls, lone and paired surrogates, and U+FFFD (Property 15). */
export const arbHostileText: fc.Arbitrary<string> = fc
  .array(arbHostileFragment, { maxLength: 24 })
  .map((parts) => parts.join(''));

/** Banned_Terms from the requirements Glossary, lower case. */
export const BANNED_TERMS: readonly string[] = [
  'correct',
  'accurate',
  'perfect',
  'guaranteed',
  'lossless',
  'magic',
  'seamless',
  'effortless',
  'haunted',
  'grave',
  'necromancy',
  'ghost',
  'spooky',
];

export function containsBannedTerm(text: string): boolean {
  const lower = text.toLowerCase();
  return BANNED_TERMS.some((term) => lower.includes(term));
}

/** Printable ASCII (0x20-0x7E) without '!'. */
const SAFE_CHARS: readonly string[] = Array.from({ length: 0x7f - 0x20 }, (_, i) =>
  chr(0x20 + i),
).filter((ch) => ch !== '!');

/**
 * Printable ASCII with no '!' and no Banned_Term (Properties 13 and 15). A candidate that holds a
 * banned term is replaced by the empty string, which keeps the generator total and its output safe.
 */
export const arbSafeAlphabetString: fc.Arbitrary<string> = fc
  .array(fc.constantFrom(...SAFE_CHARS), { maxLength: 24 })
  .map((chars) => chars.join(''))
  .map((s) => (containsBannedTerm(s) ? '' : s));

// ---- Generic values --------------------------------------------------------------------------

export type NormalizedType = DbfColumn['type'];

export const NORMALIZED_TYPES: readonly NormalizedType[] = [
  'string',
  'number',
  'float',
  'boolean',
  'date',
  'datetime',
  'memo',
  'integer',
  'double',
  'currency',
  'unknown',
];

/** Raw descriptor character each normalized type usually comes from (dbf-parser R4). */
const SOURCE_TYPE_OF: Readonly<Record<NormalizedType, string>> = {
  string: 'C',
  number: 'N',
  float: 'F',
  boolean: 'L',
  date: 'D',
  datetime: 'T',
  memo: 'M',
  integer: 'I',
  double: 'O',
  currency: 'Y',
  unknown: '?',
};

const arbBytes: fc.Arbitrary<Uint8Array> = fc.uint8Array({ maxLength: 16 });

/** Strings with unpaired surrogates, U+FFFD, and the empty string all possible. */
const arbAnyString: fc.Arbitrary<string> = fc.oneof(
  { weight: 1, arbitrary: fc.constant('') },
  { weight: 3, arbitrary: arbHostileText },
  { weight: 1, arbitrary: arbReplacement },
);

const arbFinite: fc.Arbitrary<number> = fc.oneof(
  fc.constant(0),
  fc.constant(-0),
  fc.double({ noNaN: true, noDefaultInfinity: true }),
);

const arbDigits = (n: number): fc.Arbitrary<string> =>
  fc.array(fc.integer({ min: 0, max: 9 }), { minLength: n, maxLength: n }).map((a) => a.join(''));

const arbDateString: fc.Arbitrary<string> = fc
  .tuple(arbDigits(4), arbDigits(2), arbDigits(2))
  .map(([y, m, d]) => `${y}-${m}-${d}`);
const arbDateTimeString: fc.Arbitrary<string> = fc
  .tuple(arbDateString, arbDigits(2), arbDigits(2), arbDigits(2))
  .map(([date, h, m, s]) => `${date}T${h}:${m}:${s}.000`);
const arbCurrencyString: fc.Arbitrary<string> = fc
  .tuple(fc.boolean(), fc.nat(), arbDigits(4))
  .map(([neg, whole, frac]) => `${neg ? '-' : ''}${whole}.${frac}`);

function nonNull(type: NormalizedType): fc.Arbitrary<DbfValue> {
  switch (type) {
    case 'string':
      return arbAnyString;
    case 'memo':
      return fc.oneof(arbAnyString, arbBytes);
    case 'number':
    case 'float':
    case 'double':
      return arbFinite;
    case 'integer':
      return fc.integer({ min: -2147483648, max: 2147483647 });
    case 'boolean':
      return fc.boolean();
    case 'date':
      return arbDateString;
    case 'datetime':
      return arbDateTimeString;
    case 'currency':
      return arbCurrencyString;
    case 'unknown':
      return arbBytes;
  }
}

/**
 * A `DbfValue`. With `normalizedType`, the value is valid for that type per dbf-parser R4, or
 * `null`. Without it, any `DbfValue` shape: null, booleans, every number (including -0, NaN and
 * the infinities), strings (unpaired surrogates, U+FFFD, empty) and `Uint8Array`.
 */
export function arbGenericValue(normalizedType?: NormalizedType): fc.Arbitrary<DbfValue> {
  if (normalizedType !== undefined) {
    return fc.oneof(
      { weight: 1, arbitrary: fc.constant<DbfValue>(null) },
      { weight: 5, arbitrary: nonNull(normalizedType) },
    );
  }
  const parts: fc.Arbitrary<DbfValue>[] = [
    fc.constant<DbfValue>(null),
    fc.boolean(),
    fc.double(),
    fc.constantFrom(-0, 0, NaN),
    arbAnyString,
    arbBytes,
  ];
  return fc.oneof(...parts);
}

// ---- Generic columns and tables --------------------------------------------------------------

export interface GenericColumnOptions {
  /** Fix the normalized type. Default: any. */
  normalizedType?: NormalizedType;
  /** Fix the source type character. Default: the usual one for the normalized type. */
  sourceType?: string;
  /** Fix the number of values. Default: 0-8. */
  rowCount?: number;
  /** Fix the declared length. Default: biased toward the 15/16 precision boundary. */
  length?: number;
  /** Fix the declared decimals. Default: 0-8. */
  decimals?: number;
}

const arbLength: fc.Arbitrary<number> = fc.oneof(
  fc.constantFrom(0, 1, 14, 15, 16, 17, 20),
  fc.integer({ min: 0, max: 254 }),
);

const arbColumnName: fc.Arbitrary<string> = fc.oneof(
  { weight: 3, arbitrary: arbSafeAlphabetString },
  { weight: 1, arbitrary: arbHostileText },
);

/** A column whose `values` all suit its normalized type, one per row. */
export function arbGenericColumn(opts: GenericColumnOptions = {}): fc.Arbitrary<GenericColumn> {
  const arbType =
    opts.normalizedType === undefined
      ? fc.constantFrom(...NORMALIZED_TYPES)
      : fc.constant(opts.normalizedType);
  const arbRows =
    opts.rowCount === undefined ? fc.integer({ min: 0, max: 8 }) : fc.constant(opts.rowCount);
  return fc.tuple(arbType, arbRows).chain(([normalizedType, rows]) =>
    fc
      .record({
        name: arbColumnName,
        sourceType:
          opts.sourceType === undefined
            ? fc.constant(SOURCE_TYPE_OF[normalizedType])
            : fc.constant(opts.sourceType),
        normalizedType: fc.constant(normalizedType),
        length: opts.length === undefined ? arbLength : fc.constant(opts.length),
        decimals:
          opts.decimals === undefined ? fc.integer({ min: 0, max: 8 }) : fc.constant(opts.decimals),
        values: fc.array(arbGenericValue(normalizedType), { minLength: rows, maxLength: rows }),
      })
      .map((column): GenericColumn => column),
  );
}

export interface GenericTableOptions {
  /** Default 5. */
  maxColumns?: number;
  /** Default 8. */
  maxRows?: number;
  /** Fix `hasDeletionConcept`. Default: arbitrary. */
  hasDeletionConcept?: boolean;
}

/** A count that is absent, equal to the real row count, or off from it. */
function arbCountNear(rows: number): fc.Arbitrary<number | null> {
  return fc.oneof(
    fc.constant<number | null>(null),
    fc.constant<number | null>(rows),
    fc.integer({ min: 0, max: rows + 10 }),
  );
}

/** Columns sharing one row count, with `deleted` flags aligned to the rows. */
export function arbGenericTable(opts: GenericTableOptions = {}): fc.Arbitrary<GenericTable> {
  return fc.integer({ min: 0, max: opts.maxRows ?? 8 }).chain((rows) =>
    fc
      .record({
        columns: fc.array(arbGenericColumn({ rowCount: rows }), {
          maxLength: opts.maxColumns ?? 5,
        }),
        hasDeletionConcept:
          opts.hasDeletionConcept === undefined
            ? fc.boolean()
            : fc.constant(opts.hasDeletionConcept),
        flags: fc.array(fc.boolean(), { minLength: rows, maxLength: rows }),
        declaredRowCount: arbCountNear(rows),
        computedRowCount: arbCountNear(rows),
      })
      .map(
        ({
          columns,
          hasDeletionConcept,
          flags,
          declaredRowCount,
          computedRowCount,
        }): GenericTable => ({
          columns,
          // A format without deletion flags carries none that are set.
          deleted: hasDeletionConcept ? flags : flags.map(() => false),
          declaredRowCount,
          computedRowCount,
          hasDeletionConcept,
        }),
      ),
  );
}

// ---- Diagnostics -----------------------------------------------------------------------------

const REGISTERED_CODES: readonly string[] = Object.keys(CODES);

const arbCode: fc.Arbitrary<string> = fc.oneof(
  { weight: 3, arbitrary: fc.constantFrom(...REGISTERED_CODES) },
  { weight: 1, arbitrary: fc.constantFrom('DBF_NOT_A_CODE', 'MDB_UNREGISTERED', 'X', '') },
  { weight: 1, arbitrary: fc.array(arbPlainChar, { maxLength: 12 }).map((a) => a.join('')) },
  { weight: 1, arbitrary: arbHostileText },
);

const arbOffset: fc.Arbitrary<number> = fc.oneof(
  { weight: 3, arbitrary: fc.integer({ min: 0, max: 4096 }) },
  {
    weight: 2,
    arbitrary: fc.constantFrom(
      -1,
      Number.MAX_SAFE_INTEGER,
      Number.MIN_SAFE_INTEGER,
      2 ** 32,
      0xffffffff,
      Infinity,
      -Infinity,
      NaN,
      1.5,
    ),
  },
  { weight: 1, arbitrary: fc.integer() },
);

const arbDiagnosticText: fc.Arbitrary<string> = fc.oneof(arbSafeAlphabetString, arbHostileText);

/**
 * A diagnostic with a registered or unregistered code, an in-range, out-of-range, negative,
 * fractional or non-finite offset, and strings holding controls, surrogates and U+FFFD.
 */
export const arbHostileDiagnostic: fc.Arbitrary<Diagnostic> = fc.record({
  code: arbCode,
  message: arbDiagnosticText,
  offset: arbOffset,
  expected: arbDiagnosticText,
  found: arbDiagnosticText,
});

// ---- Inconsistent parse results --------------------------------------------------------------

const arbCount: fc.Arbitrary<number> = fc.oneof(
  fc.integer({ min: 0, max: 20 }),
  fc.constantFrom(0xffffffff, 65535),
);

const arbDbfColumn: fc.Arbitrary<DbfColumn> = fc.record({
  index: fc.integer({ min: -1, max: 12 }),
  name: arbColumnName,
  sourceType: fc.constantFrom('C', 'N', 'F', 'L', 'D', 'M', 'I', 'O', 'Y', 'T', '?', ''),
  type: fc.constantFrom(...NORMALIZED_TYPES),
  length: arbLength,
  decimals: fc.integer({ min: 0, max: 8 }),
  nullable: fc.boolean(),
});

const arbRow = (width: number): fc.Arbitrary<{ deleted: boolean; values: DbfValue[] }> =>
  fc.record({
    deleted: fc.boolean(),
    values: fc.array(arbGenericValue(), { minLength: width, maxLength: width }),
  });

type Flavor = 'counts' | 'width' | 'both';

/**
 * A `ParseResult<DbfTable>` built directly, whose parts disagree:
 * - `counts`: header record counts differ from `rows.length`.
 * - `width`: at least one row holds a different number of values than there are columns.
 * - `both`: the two above together.
 * Warnings are hostile diagnostics.
 */
export const arbInconsistentParseResult: fc.Arbitrary<ParseResult<DbfTable>> = fc
  .record({
    flavor: fc.constantFrom<Flavor[]>('counts', 'width', 'both'),
    columns: fc.array(arbDbfColumn, { maxLength: 4 }),
    rowCount: fc.integer({ min: 1, max: 5 }),
    countOffset: fc.integer({ min: 1, max: 50 }),
    widthOffset: fc.integer({ min: 1, max: 3 }),
    declaredHeaderLength: arbCount,
    declaredRecordLength: arbCount,
    codepage: fc.constantFrom('CP437', 'CP850', 'CP1252', 'CP852', 'CP866'),
    family: fc.constantFrom('DBASE_III', 'DBASE_IV', 'FOXPRO_2', 'VFP', 'UNKNOWN'),
    versionByte: fc.integer({ min: 0, max: 255 }),
    languageDriver: fc.integer({ min: 0, max: 255 }),
    warnings: fc.array(arbHostileDiagnostic, { maxLength: 4 }),
  })
  .chain((p) => {
    const rowWidth = p.flavor === 'counts' ? p.columns.length : p.columns.length + p.widthOffset;
    return fc
      .array(arbRow(rowWidth), { minLength: p.rowCount, maxLength: p.rowCount })
      .map((rows): ParseResult<DbfTable> => {
        const wrongCount = p.flavor === 'width' ? p.rowCount : p.rowCount + p.countOffset;
        // For `width` the counts agree with the rows, so only the row widths are inconsistent.
        return {
          ok: true,
          warnings: p.warnings,
          value: {
            version: { byte: p.versionByte, family: p.family },
            header: {
              declared: {
                recordCount: wrongCount,
                headerLength: p.declaredHeaderLength,
                recordLength: p.declaredRecordLength,
              },
              computed: {
                recordCount: wrongCount + 1,
                headerLength: p.declaredHeaderLength,
                recordLength: p.declaredRecordLength,
              },
              languageDriver: p.languageDriver,
              codepage: p.codepage,
            },
            columns: p.columns,
            rows,
          },
        };
      });
  });
