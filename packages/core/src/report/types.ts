import type { AccessDatabase, AccessEngine, SkippedObject } from '../access/types.js';
import type { DbfTable } from '../dbf/types.js';

/**
 * Verification report schema, version 1.
 *
 * Every type here is JSON-representable. Property order in each interface is
 * the emission order; the report builder must construct objects in this order
 * so that JSON.stringify of equal inputs yields identical strings.
 *
 * Adding a field leaves schemaVersion unchanged. Removing, renaming, or
 * changing the meaning of a field increases it.
 */

/** Source formats. */
export type SourceFormat = 'DBF' | 'ACCESS';

export type ReportOutcome = 'RECOVERED' | 'UNREADABLE';

/**
 * How the text encoding was chosen. The first three are DBF language-driver outcomes.
 * ACCESS_HEADER: Jet3 text; the code page number was read from the Access header (offset 0x3C).
 * ACCESS_UCS2: Jet4/ACE text; stored as UCS-2, no code page applies.
 */
export type CodepageSelection =
  | 'LANGUAGE_DRIVER'
  | 'DEFAULT_DRIVER_ABSENT'
  | 'DEFAULT_DRIVER_UNSUPPORTED'
  | 'ACCESS_HEADER'
  | 'ACCESS_UCS2';

export type CheckOutcome = 'passed' | 'failed' | 'not_run';

export type DiagnosticSeverity = 'error' | 'warning';

export type DiagnosticBuffer = 'dbf' | 'memo' | 'unknown';

export interface ReportInputFile {
  byteLength: number;
  sha256: string | null;
}

export interface ReportSourceInputs {
  dbf: ReportInputFile;
  memo: ReportInputFile | null;
}

export interface ReportSourceVersion {
  /** Raw version byte as two uppercase hexadecimal digits. */
  byte: string;
  family: string;
  note: string | null;
}

export interface ReportSourceCodepage {
  /** The encoding used: a Codepage name, or 'UCS-2' for Jet4/ACE text. */
  name: string;
  /** Null when the format has no language driver byte (Access). */
  languageDriverByte: number | null;
  selection: CodepageSelection;
  note: string | null;
}

export interface ReportSource {
  format: SourceFormat;
  inputs: ReportSourceInputs;
  /** Null when the parse failed. */
  version: ReportSourceVersion | null;
  /** Null when the parse failed. */
  codepage: ReportSourceCodepage | null;
}

export interface ReportRows {
  declared: number | null;
  computed: number | null;
  returned: number;
  deleted: number | null;
  live: number | null;
  declaredMatchesComputed: boolean | null;
  deletionFlagsChecksum: string | null;
}

export interface ReportColumnChecksum {
  algorithm: 'SHA-256/exhumed-column-v1';
  /** 64 lowercase hexadecimal characters. */
  value: string;
  encodingNote: string;
}

export interface ReportColumn {
  index: number;
  name: string;
  sourceType: string;
  normalizedType: string;
  length: number;
  decimals: number;
  lossy: boolean;
  lossReasons: string[];
  replacementCharacterValues: number;
  valueCount: number;
  nullCount: number;
  emptyCount: number;
  presentCount: number;
  checksum: ReportColumnChecksum;
}

export interface ReportCheck {
  id: string;
  description: string;
  outcome: CheckOutcome;
  detail: string;
}

export interface ReportDiagnosticSummaryEntry {
  code: string;
  severity: DiagnosticSeverity;
  count: number;
  meaning: string;
  effect: string;
  action: string;
}

export interface ReportDiagnosticEntry {
  code: string;
  registered: boolean;
  severity: DiagnosticSeverity;
  buffer: DiagnosticBuffer;
  offset: number;
  /** 1-based record number, or null when the offset is not inside a record. */
  record: number | null;
  message: string;
  expected: string;
  found: string;
}

export interface ReportSummary {
  checksPassed: number;
  checksFailed: number;
  checksNotRun: number;
  errorCount: number;
  warningCount: number;
}

export interface Report {
  schemaVersion: 1;
  statement: string;
  outcome: ReportOutcome;
  source: ReportSource;
  rows: ReportRows;
  columns: ReportColumn[];
  lossyColumnCount: number;
  checks: ReportCheck[];
  diagnosticSummary: ReportDiagnosticSummaryEntry[];
  diagnostics: ReportDiagnosticEntry[];
  summary: ReportSummary;
}

/**
 * Facts about the original inputs that the parse result does not carry.
 * Lengths are original byte lengths. memoByteLength is absent when no memo
 * sidecar was supplied. Digests are optional lowercase hexadecimal SHA-256.
 */
export interface ReportInput {
  dbfByteLength: number;
  memoByteLength?: number;
  dbfSha256?: string;
  memoSha256?: string;
}

/**
 * File-level section of an Access report, schema version 2. It is a separate type from
 * `Report` (schemaVersion 1), which is unchanged. Property order is the emission order.
 *
 * `source.engine`, `formatByte`, `pageSize`, `encrypted` and `encoding` are null or 'UNKNOWN'
 * when the parse failed, because the parse result then carries no database facts.
 */
export interface AccessFileReportSource {
  format: 'ACCESS';
  engine: AccessEngine;
  /** Two uppercase hexadecimal digits, or null when the parse failed. */
  formatByte: string | null;
  pageSize: 2048 | 4096 | null;
  encrypted: boolean | null;
  input: ReportInputFile;
}

export interface AccessFileReportEncoding {
  /** Raw codepage number from the header; null when the file declares none. */
  codepage: number | null;
  /** The text encoding actually used to decode text values. */
  textEncoding: string;
}

export interface AccessFileReportTable {
  /** Position in `database.tables` and in `tableReports`. */
  index: number;
  name: string;
  tableDefPage: number;
  rowCount: number;
  /** Number of diagnostics attributed to this table; listed in that table's own report. */
  diagnosticCount: number;
}

export interface AccessFileReportSummary {
  tableCount: number;
  skippedObjectCount: number;
  errorCount: number;
  warningCount: number;
}

export interface AccessFileReport {
  schemaVersion: 2;
  statement: string;
  outcome: ReportOutcome;
  source: AccessFileReportSource;
  /** Null when the parse failed. */
  encoding: AccessFileReportEncoding | null;
  tables: AccessFileReportTable[];
  skippedObjects: SkippedObject[];
  /** File-level diagnostics only: those not attributed to any table. */
  diagnostics: ReportDiagnosticEntry[];
  summary: AccessFileReportSummary;
}

export type AccessExhumation =
  | { ok: true; database: AccessDatabase; fileReport: AccessFileReport; tableReports: Report[] }
  | { ok: false; database: null; fileReport: AccessFileReport; tableReports: [] };

export type Exhumation =
  { ok: true; table: DbfTable; report: Report } | { ok: false; table: null; report: Report };
