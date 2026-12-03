// Report assembly (verification-report R1-R3, R9-R11; design.md "Report assembly").
//
// `buildReport` is pure and does not mutate its arguments. Every array it
// returns is freshly allocated. Object keys are created in the field order of
// the interfaces in `types.ts` so that JSON.stringify of equal inputs is
// identical (R2.4).
//
// Structure for later tasks:
//   - 13.1 (this file): the ok:false path and the shared helpers below.
//   - 13.2, 13.3: `buildRecoveredReport` (source, rows, columns, checks,
//     diagnostics, summary).
//   - 13.4: wrap the body of `buildReport` in the defect guard (R1.6).

import { CODES, isDiagnosticCode, severityOf } from '../codes.js';
import type { DbfTable } from '../dbf/types.js';
import type { Diagnostic, ParseResult } from '../result.js';
import {
  checkDeletedRowsRetained,
  checkDiagnosticCodesRegistered,
  checkDiagnosticOffsetsWithinBuffer,
  checkEveryRowHasOneValuePerColumn,
  checkRowsDeclaredEqualsComputed,
  checkRowsReturnedEqualsComputed,
  checkValuesMatchNormalizedType,
  type CheckResult,
} from './checks.js';
import { CANONICAL_ENCODING_NOTE } from './canonical.js';
import { columnChecksum, deletionFlagsChecksum } from './checksum.js';
import { dbfTableToGeneric } from './dbf-adapter.js';
import { explanationFor } from './explanations.js';
import type { GenericColumn, GenericTable } from './generic-table.js';
import { computeLossReasons } from './loss.js';
import { STATEMENT } from './statement.js';
import type {
  CodepageSelection,
  Report,
  ReportCheck,
  ReportColumn,
  ReportSourceCodepage,
  ReportSourceVersion,
  ReportDiagnosticEntry,
  ReportDiagnosticSummaryEntry,
  ReportInput,
  ReportRows,
  ReportSource,
  ReportSourceInputs,
  ReportSummary,
  SourceFormat,
} from './types.js';

export type { ReportInput } from './types.js';

// ---------------------------------------------------------------------------
// Check list (R9.1: fixed order, stable ids)
// ---------------------------------------------------------------------------

interface CheckDefinition {
  readonly id: string;
  readonly description: string;
}

const CHECK_ROWS_RETURNED: CheckDefinition = {
  id: 'ROWS_RETURNED_EQUALS_COMPUTED',
  description:
    'The number of rows returned equals the number of rows computed from the buffer size.',
};
const CHECK_ROWS_DECLARED: CheckDefinition = {
  id: 'ROWS_DECLARED_EQUALS_COMPUTED',
  description:
    'The number of rows declared in the file header equals the number of rows computed from the buffer size.',
};
const CHECK_ROW_VALUES: CheckDefinition = {
  id: 'EVERY_ROW_HAS_ONE_VALUE_PER_COLUMN',
  description: 'Every row returned holds exactly one value for each column.',
};
const CHECK_VALUE_TYPES: CheckDefinition = {
  id: 'VALUES_MATCH_NORMALIZED_TYPE',
  description: 'Every value that is not empty has a type permitted for its column type.',
};
const CHECK_OFFSETS: CheckDefinition = {
  id: 'DIAGNOSTIC_OFFSETS_WITHIN_BUFFER',
  description: 'Every diagnostic offset lies within the buffer the diagnostic refers to.',
};
const CHECK_CODES: CheckDefinition = {
  id: 'DIAGNOSTIC_CODES_REGISTERED',
  description: 'Every diagnostic code is registered in this version of the tool.',
};
const CHECK_DELETED: CheckDefinition = {
  id: 'DELETED_ROWS_RETAINED',
  description: 'Deleted rows plus live rows equal the rows returned.',
};

/** The seven checks in their fixed report order (R9.2-R9.8). */
const CHECK_ORDER: readonly CheckDefinition[] = [
  CHECK_ROWS_RETURNED,
  CHECK_ROWS_DECLARED,
  CHECK_ROW_VALUES,
  CHECK_VALUE_TYPES,
  CHECK_OFFSETS,
  CHECK_CODES,
  CHECK_DELETED,
];

function toCheck(definition: CheckDefinition, result: CheckResult | NotRun): ReportCheck {
  return {
    id: definition.id,
    description: definition.description,
    outcome: result.outcome,
    detail: result.detail,
  };
}

interface NotRun {
  outcome: 'not_run';
  detail: string;
}

/**
 * Builds the check list. `results` maps a check id to its result; any check
 * without a result is `not_run` with `notRunReason` as its detail (R9.9).
 */
function assembleChecks(
  results: ReadonlyMap<string, CheckResult>,
  notRunReason: string,
): ReportCheck[] {
  return CHECK_ORDER.map((definition) =>
    toCheck(definition, results.get(definition.id) ?? { outcome: 'not_run', detail: notRunReason }),
  );
}

/** The two checks that run for every parse result (R9.9 exception). */
function runDiagnosticChecks(
  diagnostics: readonly Diagnostic[],
  input: ReportInput,
): Map<string, CheckResult> {
  const results = new Map<string, CheckResult>();
  results.set(
    CHECK_OFFSETS.id,
    checkDiagnosticOffsetsWithinBuffer(diagnostics, {
      dbf: input.dbfByteLength,
      memo: input.memoByteLength ?? null,
    }),
  );
  results.set(CHECK_CODES.id, checkDiagnosticCodesRegistered(diagnostics));
  return results;
}

// ---------------------------------------------------------------------------
// Diagnostics, diagnostic summary, summary (R9.11, R10, R11)
// ---------------------------------------------------------------------------

/** Every diagnostic of a parse result: the error first when present, then warnings. */
function collectDiagnostics(result: ParseResult<DbfTable>): Diagnostic[] {
  return result.ok ? [...result.warnings] : [result.error, ...result.warnings];
}

/**
 * One entry per diagnostic, in the order given, with no omission or
 * deduplication (R10.1, R10.2). `recordOf` supplies the 1-based record number
 * for a diagnostic, or null (R10.6).
 */
function buildDiagnosticEntries(
  diagnostics: readonly Diagnostic[],
  recordOf: (diagnostic: Diagnostic) => number | null,
): ReportDiagnosticEntry[] {
  return diagnostics.map((d) => {
    const registered = isDiagnosticCode(d.code);
    return {
      code: d.code,
      registered,
      severity: severityOf(d.code),
      buffer: isDiagnosticCode(d.code) ? CODES[d.code].buffer : 'unknown',
      // JSON has no NaN or Infinity (R2.2). A non-finite offset is written as -1, which is never
      // a valid offset; DIAGNOSTIC_OFFSETS_WITHIN_BUFFER fails on the original value.
      offset: Number.isFinite(d.offset) ? d.offset : -1,
      record: recordOf(d),
      message: d.message,
      expected: d.expected,
      found: d.found,
    };
  });
}

function compareAscii(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** One element per distinct code, ascending by code, counts summing to the list length (R10.8, R10.9). */
function buildDiagnosticSummary(
  entries: readonly ReportDiagnosticEntry[],
): ReportDiagnosticSummaryEntry[] {
  const counts = new Map<string, number>();
  for (const entry of entries) {
    counts.set(entry.code, (counts.get(entry.code) ?? 0) + 1);
  }
  return [...counts.keys()].sort(compareAscii).map((code) => {
    const explanation = explanationFor(code);
    return {
      code,
      severity: severityOf(code),
      count: counts.get(code) ?? 0,
      meaning: explanation.meaning,
      effect: explanation.effect,
      action: explanation.action,
    };
  });
}

/** Counts derived from the check list and diagnostic entries (R9.11). */
function buildSummary(
  checks: readonly ReportCheck[],
  entries: readonly ReportDiagnosticEntry[],
): ReportSummary {
  return {
    checksPassed: checks.filter((c) => c.outcome === 'passed').length,
    checksFailed: checks.filter((c) => c.outcome === 'failed').length,
    checksNotRun: checks.filter((c) => c.outcome === 'not_run').length,
    errorCount: entries.filter((e) => e.severity === 'error').length,
    warningCount: entries.filter((e) => e.severity === 'warning').length,
  };
}

// ---------------------------------------------------------------------------
// Source inputs (R3.2, R3.3)
// ---------------------------------------------------------------------------

function buildSourceInputs(input: ReportInput): ReportSourceInputs {
  return {
    dbf: { byteLength: input.dbfByteLength, sha256: input.dbfSha256 ?? null },
    memo:
      input.memoByteLength === undefined
        ? null
        : { byteLength: input.memoByteLength, sha256: input.memoSha256 ?? null },
  };
}

// ---------------------------------------------------------------------------
// ok:false path (R1.2, R1.3, R9.9)
// ---------------------------------------------------------------------------

const NOT_RUN_UNREADABLE =
  'Not run because the file could not be read, so no table was produced to check.';

function buildUnreadableReport(
  result: Extract<ParseResult<DbfTable>, { ok: false }>,
  input: ReportInput,
): Report {
  const diagnostics = collectDiagnostics(result);
  const entries = buildDiagnosticEntries(diagnostics, () => null);
  const checks = assembleChecks(runDiagnosticChecks(diagnostics, input), NOT_RUN_UNREADABLE);

  const source: ReportSource = {
    format: 'DBF',
    inputs: buildSourceInputs(input),
    version: null,
    codepage: null,
  };
  const rows: ReportRows = {
    declared: null,
    computed: null,
    returned: 0,
    deleted: null,
    live: null,
    declaredMatchesComputed: null,
    deletionFlagsChecksum: null,
  };

  return {
    schemaVersion: 1,
    statement: STATEMENT,
    outcome: 'UNREADABLE',
    source,
    rows,
    columns: [],
    lossyColumnCount: 0,
    checks,
    diagnosticSummary: buildDiagnosticSummary(entries),
    diagnostics: entries,
    summary: buildSummary(checks, entries),
  };
}

// ---------------------------------------------------------------------------
// ok:true path
// ---------------------------------------------------------------------------

/** Language driver byte to selection (R3.6-R3.8). */
function codepageSelectionFor(languageDriverByte: number): CodepageSelection {
  switch (languageDriverByte) {
    case 0x01:
    case 0x02:
    case 0x03:
    case 0x64:
    case 0x65:
      return 'LANGUAGE_DRIVER';
    case 0x00:
      return 'DEFAULT_DRIVER_ABSENT';
    default:
      return 'DEFAULT_DRIVER_UNSUPPORTED';
  }
}

function isUnknownFamily(family: string): boolean {
  return family === 'UNKNOWN';
}

function hex2(byte: number): string {
  const digits = '0123456789ABCDEF';
  const b = byte & 0xff;
  return (digits[b >> 4] ?? '0') + (digits[b & 0x0f] ?? '0');
}

function buildSourceVersion(table: DbfTable): ReportSourceVersion {
  return {
    byte: hex2(table.version.byte),
    family: table.version.family,
    note: isUnknownFamily(table.version.family)
      ? 'The version byte was not recognized. The file format family could not be determined.'
      : null,
  };
}

function buildSourceCodepage(table: DbfTable): ReportSourceCodepage {
  const languageDriverByte = table.header.languageDriver;
  const selection = codepageSelectionFor(languageDriverByte);
  return {
    name: table.header.codepage,
    languageDriverByte,
    selection,
    note:
      selection === 'LANGUAGE_DRIVER'
        ? null
        : `The code page ${table.header.codepage} was assumed and not read from the file. ` +
          (selection === 'DEFAULT_DRIVER_ABSENT'
            ? 'The file does not state a language driver (byte 0x00).'
            : `The language driver byte 0x${hex2(languageDriverByte)} is not supported.`),
  };
}

function buildRows(generic: GenericTable, returned: number): ReportRows {
  const declared = generic.declaredRowCount;
  const computed = generic.computedRowCount;
  let deleted: number | null = null;
  let live: number | null = null;
  let checksum: string | null = null;
  if (generic.hasDeletionConcept) {
    let count = 0;
    for (const flag of generic.deleted) {
      if (flag) count += 1;
    }
    deleted = count;
    live = returned - count;
    checksum = deletionFlagsChecksum(generic.deleted);
  }
  return {
    declared,
    computed,
    returned,
    deleted,
    live,
    declaredMatchesComputed: declared === null || computed === null ? null : declared === computed,
    deletionFlagsChecksum: checksum,
  };
}

function buildColumn(column: GenericColumn, index: number, hasMemoInput: boolean): ReportColumn {
  const loss = computeLossReasons(column, hasMemoInput);
  let nullCount = 0;
  let emptyCount = 0;
  for (const value of column.values) {
    if (value === null) {
      nullCount += 1;
    } else if (value === '' || (value instanceof Uint8Array && value.length === 0)) {
      emptyCount += 1;
    }
  }
  const valueCount = column.values.length;
  return {
    index,
    name: column.name,
    sourceType: column.sourceType,
    normalizedType: column.normalizedType,
    length: column.length,
    decimals: column.decimals,
    lossy: loss.reasons.length > 0,
    lossReasons: [...loss.reasons],
    replacementCharacterValues: loss.replacementCharacterValues,
    valueCount,
    nullCount,
    emptyCount,
    presentCount: valueCount - nullCount,
    checksum: {
      algorithm: 'SHA-256/exhumed-column-v1',
      value: columnChecksum(column.normalizedType, column.values),
      encodingNote: CANONICAL_ENCODING_NOTE,
    },
  };
}

/**
 * 1-based record number for a diagnostic (R10.6). Only a `dbf` buffer offset
 * at or after the computed header length and before the end of the returned
 * rows maps to a record; anything else is null.
 */
function recordNumberOf(diagnostic: Diagnostic, table: DbfTable): number | null {
  if (!isDiagnosticCode(diagnostic.code) || CODES[diagnostic.code].buffer !== 'dbf') return null;
  const { headerLength, recordLength } = table.header.computed;
  const offset = diagnostic.offset;
  if (!Number.isInteger(offset) || !Number.isInteger(headerLength) || headerLength < 0) {
    return null;
  }
  if (!Number.isInteger(recordLength) || recordLength <= 0) return null;
  const end = headerLength + table.rows.length * recordLength;
  if (offset < headerLength || offset >= end) return null;
  return Math.floor((offset - headerLength) / recordLength) + 1;
}

/** Runs the seven named checks against the generic table (R9.2-R9.8). */
function runAllChecks(
  generic: GenericTable,
  rows: ReportRows,
  diagnostics: readonly Diagnostic[],
  input: ReportInput,
): ReportCheck[] {
  const results = runDiagnosticChecks(diagnostics, input);
  results.set(CHECK_ROWS_RETURNED.id, checkRowsReturnedEqualsComputed(generic, rows.returned));
  results.set(CHECK_ROWS_DECLARED.id, checkRowsDeclaredEqualsComputed(generic));
  results.set(CHECK_ROW_VALUES.id, checkEveryRowHasOneValuePerColumn(generic));
  results.set(CHECK_VALUE_TYPES.id, checkValuesMatchNormalizedType(generic));
  if (rows.deleted !== null && rows.live !== null) {
    results.set(
      CHECK_DELETED.id,
      checkDeletedRowsRetained({
        deleted: rows.deleted,
        live: rows.live,
        returned: rows.returned,
      }),
    );
  }
  return assembleChecks(results, 'Not run because the format has no deleted-row flag to check.');
}

/**
 * What `buildReportFromGeneric` cannot read from a `GenericTable`: where the table came from and
 * the diagnostics raised while reading it. The caller (the DBF path in `buildReport`, or the
 * Access path) supplies these, so no format-specific type enters the builder.
 */
export interface GenericReportContext {
  /** Format, version and codepage as they are written to `Report.source`. */
  readonly source: {
    readonly format: SourceFormat;
    readonly version: ReportSourceVersion | null;
    readonly codepage: ReportSourceCodepage | null;
  };
  /** Every diagnostic of the table, in the order they are listed in the report (R10.1). */
  readonly diagnostics: readonly Diagnostic[];
  /**
   * 1-based record number for a diagnostic, or null (R10.6). Absent means null for every
   * diagnostic.
   */
  readonly recordOf?: (diagnostic: Diagnostic) => number | null;
}

/**
 * Source, rows, columns, checks, diagnostics, and summary for a recovered table. Not guarded:
 * callers wrap it in the defect guard.
 */
function buildRecoveredFromGeneric(
  generic: GenericTable,
  input: ReportInput,
  context: GenericReportContext,
): Report {
  const recordOf = context.recordOf ?? (() => null);
  const entries = buildDiagnosticEntries(context.diagnostics, recordOf);
  const rows = buildRows(generic, generic.deleted.length);
  const checks = runAllChecks(generic, rows, context.diagnostics, input);
  const hasMemoInput = input.memoByteLength !== undefined;
  const columns = generic.columns.map((column, index) => buildColumn(column, index, hasMemoInput));
  return {
    schemaVersion: 1,
    statement: STATEMENT,
    outcome: 'RECOVERED',
    source: {
      format: context.source.format,
      inputs: buildSourceInputs(input),
      version: context.source.version,
      codepage: context.source.codepage,
    },
    rows,
    columns,
    lossyColumnCount: columns.filter((c) => c.lossy).length,
    checks,
    diagnosticSummary: buildDiagnosticSummary(entries),
    diagnostics: entries,
    summary: buildSummary(checks, entries),
  };
}

/** The DBF side of a recovered report: `GenericTable` plus the context only the DBF table knows. */
function buildRecoveredReport(
  result: Extract<ParseResult<DbfTable>, { ok: true }>,
  input: ReportInput,
): Report {
  const table = result.value;
  const generic = dbfTableToGeneric(table);
  return buildRecoveredFromGeneric(generic, input, {
    source: {
      format: 'DBF',
      version: buildSourceVersion(table),
      codepage: buildSourceCodepage(table),
    },
    diagnostics: collectDiagnostics(result),
    recordOf: (d) => recordNumberOf(d, table),
  });
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Defect guard (R1.6)
// ---------------------------------------------------------------------------

const CHECK_CONSTRUCTION_ID = 'REPORT_CONSTRUCTION';
const CHECK_CONSTRUCTION_DESCRIPTION =
  'The report was assembled from the parse result without an internal defect.';

/** A stable, single-line description of a caught value. */
function describeDefect(e: unknown): string {
  return e instanceof Error ? e.message : 'a non-Error value was caught';
}

/**
 * The parse result's diagnostics as report entries, or an empty list when the
 * result is too malformed to read. This is the only place the fallback reads
 * the parse result, and it cannot fail.
 */
function salvageDiagnostics(diagnosticsOf: () => readonly Diagnostic[]): {
  entries: ReportDiagnosticEntry[];
  summary: ReportDiagnosticSummaryEntry[];
} {
  try {
    const entries = buildDiagnosticEntries(diagnosticsOf(), () => null);
    return { entries, summary: buildDiagnosticSummary(entries) };
  } catch {
    return { entries: [], summary: [] };
  }
}

/** The minimal UNREADABLE report returned when assembly hits a defect (R1.6). */
function buildDefectReport(
  diagnosticsOf: () => readonly Diagnostic[],
  format: SourceFormat,
  input: ReportInput,
  defect: unknown,
): Report {
  const { entries, summary } = salvageDiagnostics(diagnosticsOf);
  const checks: ReportCheck[] = [
    {
      id: CHECK_CONSTRUCTION_ID,
      description: CHECK_CONSTRUCTION_DESCRIPTION,
      outcome: 'failed',
      detail: describeDefect(defect),
    },
  ];
  let sourceInputs: ReportSourceInputs = { dbf: { byteLength: 0, sha256: null }, memo: null };
  try {
    sourceInputs = buildSourceInputs(input);
  } catch {
    // The input is unreadable as well; the zero-length default above is kept.
  }
  return {
    schemaVersion: 1,
    statement: STATEMENT,
    outcome: 'UNREADABLE',
    source: { format, inputs: sourceInputs, version: null, codepage: null },
    rows: {
      declared: null,
      computed: null,
      returned: 0,
      deleted: null,
      live: null,
      declaredMatchesComputed: null,
      deletionFlagsChecksum: null,
    },
    columns: [],
    lossyColumnCount: 0,
    checks,
    diagnosticSummary: summary,
    diagnostics: entries,
    summary: buildSummary(checks, entries),
  };
}

/**
 * Builds the verification report for any parse result. Does not mutate its arguments.
 *
 * The try/catch is a defect guard (R1.6), mirroring `parseDbf`. It is not control flow: a
 * defect is reported as a failed `REPORT_CONSTRUCTION` check on an UNREADABLE report instead
 * of being turned into a report that looks complete.
 */
export function buildReport(result: ParseResult<DbfTable>, input: ReportInput): Report {
  try {
    return result.ok ? buildRecoveredReport(result, input) : buildUnreadableReport(result, input);
  } catch (e: unknown) {
    return buildDefectReport(() => collectDiagnostics(result), 'DBF', input, e);
  }
}

/**
 * Builds the report for one recovered table of any format (R16.1). `buildReport` is the DBF
 * wrapper around this function. Does not mutate its arguments.
 *
 * `context` supplies the source metadata and the table's diagnostics, which a `GenericTable`
 * does not carry. The function has the same defect guard as `buildReport` (R1.6): it never
 * throws, and a defect yields an UNREADABLE report with a failed `REPORT_CONSTRUCTION` check.
 */
export function buildReportFromGeneric(
  generic: GenericTable,
  input: ReportInput,
  context: GenericReportContext,
): Report {
  try {
    return buildRecoveredFromGeneric(generic, input, context);
  } catch (e: unknown) {
    return buildDefectReport(() => context.diagnostics, context.source.format, input, e);
  }
}
