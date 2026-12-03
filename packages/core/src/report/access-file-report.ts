import type { AccessDatabase, AccessTable } from '../access/types.js';
import { CODES, isDiagnosticCode, severityOf } from '../codes.js';
import type { Diagnostic, ParseResult } from '../result.js';
import { STATEMENT } from './statement.js';
import type {
  AccessFileReport,
  AccessFileReportEncoding,
  AccessFileReportSource,
  AccessFileReportTable,
  ReportDiagnosticEntry,
  ReportInput,
  ReportInputFile,
} from './types.js';

/**
 * Builds the file-level section of an Access report (R16.2, R16.3). Per-table `Report`s are
 * built elsewhere. Pure; does not mutate its arguments; never throws.
 *
 * File-level diagnostics rule: `parseAccess` lists every diagnostic in the file-wide `warnings`
 * and also copies each table's subset into `AccessTable.diagnostics`. This section lists only
 * the diagnostics that no table claims, so a diagnostic is counted once, in the report that
 * owns it. Claiming is by multiset: each table diagnostic removes one equal entry (same code,
 * offset, message, expected, found) from the file-wide list, so duplicates are matched
 * one-for-one. When the parse failed, `error` is a file-level diagnostic and comes first.
 */
export function buildAccessFileReport(
  result: ParseResult<AccessDatabase>,
  input: ReportInput,
): AccessFileReport {
  try {
    return result.ok
      ? buildRecovered(result.value, result.warnings, input)
      : buildUnreadable(result, input);
  } catch (e: unknown) {
    return buildDefectReport(input, e);
  }
}

function fileInput(input: ReportInput): ReportInputFile {
  return { byteLength: input.dbfByteLength, sha256: input.dbfSha256 ?? null };
}

function hexByte(n: number): string {
  return (n & 0xff).toString(16).toUpperCase().padStart(2, '0');
}

function diagKey(d: Diagnostic): string {
  return JSON.stringify([d.code, d.offset, d.message, d.expected, d.found]);
}

/** Diagnostics in `all` that no table claims, in their original order. */
export function fileLevelDiagnostics(
  all: readonly Diagnostic[],
  tables: readonly AccessTable[],
): Diagnostic[] {
  const claimed = new Map<string, number>();
  for (const table of tables) {
    for (const d of table.diagnostics) {
      const key = diagKey(d);
      claimed.set(key, (claimed.get(key) ?? 0) + 1);
    }
  }
  const out: Diagnostic[] = [];
  for (const d of all) {
    const key = diagKey(d);
    const n = claimed.get(key) ?? 0;
    if (n > 0) claimed.set(key, n - 1);
    else out.push(d);
  }
  return out;
}

function toEntries(diagnostics: readonly Diagnostic[]): ReportDiagnosticEntry[] {
  return diagnostics.map((d) => ({
    code: d.code,
    registered: isDiagnosticCode(d.code),
    severity: severityOf(d.code),
    buffer: isDiagnosticCode(d.code) ? CODES[d.code].buffer : 'unknown',
    // JSON has no NaN or Infinity. -1 is never a valid offset.
    offset: Number.isFinite(d.offset) ? d.offset : -1,
    record: null,
    message: d.message,
    expected: d.expected,
    found: d.found,
  }));
}

function countSeverities(entries: readonly ReportDiagnosticEntry[]): {
  errorCount: number;
  warningCount: number;
} {
  let errorCount = 0;
  for (const e of entries) if (e.severity === 'error') errorCount += 1;
  return { errorCount, warningCount: entries.length - errorCount };
}

function buildRecovered(
  db: AccessDatabase,
  warnings: readonly Diagnostic[],
  input: ReportInput,
): AccessFileReport {
  const entries = toEntries(fileLevelDiagnostics(warnings, db.tables));
  const source: AccessFileReportSource = {
    format: 'ACCESS',
    engine: db.version.engine,
    formatByte: hexByte(db.version.formatByte),
    pageSize: db.pageSize,
    encrypted: db.encrypted,
    input: fileInput(input),
  };
  const encoding: AccessFileReportEncoding = {
    codepage: db.encoding.codepage,
    textEncoding: db.encoding.textEncoding,
  };
  const tables: AccessFileReportTable[] = db.tables.map((t, index) => ({
    index,
    name: t.name,
    tableDefPage: t.tableDefPage,
    rowCount: t.rows.length,
    diagnosticCount: t.diagnostics.length,
  }));
  const skippedObjects = db.skippedObjects.map((s) => ({ name: s.name, type: s.type }));
  return {
    schemaVersion: 2,
    statement: STATEMENT,
    outcome: 'RECOVERED',
    source,
    encoding,
    tables,
    skippedObjects,
    diagnostics: entries,
    summary: {
      tableCount: tables.length,
      skippedObjectCount: skippedObjects.length,
      ...countSeverities(entries),
    },
  };
}

function unreadable(input: ReportInput, entries: ReportDiagnosticEntry[]): AccessFileReport {
  return {
    schemaVersion: 2,
    statement: STATEMENT,
    outcome: 'UNREADABLE',
    source: {
      format: 'ACCESS',
      engine: 'UNKNOWN',
      formatByte: null,
      pageSize: null,
      encrypted: null,
      input: fileInput(input),
    },
    encoding: null,
    tables: [],
    skippedObjects: [],
    diagnostics: entries,
    summary: { tableCount: 0, skippedObjectCount: 0, ...countSeverities(entries) },
  };
}

function buildUnreadable(
  result: Extract<ParseResult<AccessDatabase>, { ok: false }>,
  input: ReportInput,
): AccessFileReport {
  return unreadable(input, toEntries([result.error, ...result.warnings]));
}

/** Defect guard: a defect in this builder yields an UNREADABLE section naming it. Never throws. */
function buildDefectReport(input: ReportInput, cause: unknown): AccessFileReport {
  let detail = 'a non-Error value was caught';
  try {
    if (cause instanceof Error) detail = cause.message;
  } catch {
    // keep the default detail
  }
  let byteLength = 0;
  let sha256: string | null = null;
  try {
    byteLength = input.dbfByteLength;
    sha256 = input.dbfSha256 ?? null;
  } catch {
    // keep the defaults
  }
  const report = unreadable(
    { dbfByteLength: 0 },
    toEntries([
      {
        code: 'MDB_INTERNAL_ERROR',
        message: 'The file-level report could not be built.',
        offset: 0,
        expected: 'the report builder to complete without an internal defect',
        found: detail,
      },
    ]),
  );
  report.source.input = { byteLength, sha256 };
  return report;
}
