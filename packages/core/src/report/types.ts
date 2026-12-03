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

/** Source formats. A later spec extends this union with 'ACCESS'. */
export type SourceFormat = 'DBF';

export type ReportOutcome = 'RECOVERED' | 'UNREADABLE';

export type CodepageSelection =
  'LANGUAGE_DRIVER' | 'DEFAULT_DRIVER_ABSENT' | 'DEFAULT_DRIVER_UNSUPPORTED';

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
  name: string;
  languageDriverByte: number;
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

export type Exhumation =
  { ok: true; table: DbfTable; report: Report } | { ok: false; table: null; report: Report };
