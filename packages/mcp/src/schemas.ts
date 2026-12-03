import type { AccessFileReport, Report, TableNamingEntry } from '@exhumed/core';
import { z } from 'zod';

/*
 * Structural zod mirror of packages/core/src/report/types.ts (Report, schema
 * version 1). Field order matches the Core interfaces. Core has no runtime
 * dependencies and cannot export zod schemas, so this mirror is maintained
 * here by hand.
 */

const CodepageSelectionSchema = z.enum([
  'LANGUAGE_DRIVER',
  'DEFAULT_DRIVER_ABSENT',
  'DEFAULT_DRIVER_UNSUPPORTED',
  'ACCESS_HEADER',
  'ACCESS_UCS2',
]);

const CheckOutcomeSchema = z.enum(['passed', 'failed', 'not_run']);

const DiagnosticSeveritySchema = z.enum(['error', 'warning']);

const DiagnosticBufferSchema = z.enum(['dbf', 'memo', 'unknown']);

const ReportInputFileSchema = z.object({
  byteLength: z.number(),
  sha256: z.string().nullable(),
});

const ReportSourceInputsSchema = z.object({
  dbf: ReportInputFileSchema,
  memo: ReportInputFileSchema.nullable(),
});

const ReportSourceVersionSchema = z.object({
  byte: z.string(),
  family: z.string(),
  note: z.string().nullable(),
});

const ReportSourceCodepageSchema = z.object({
  name: z.string(),
  languageDriverByte: z.number().nullable(),
  selection: CodepageSelectionSchema,
  note: z.string().nullable(),
});

const ReportSourceSchema = z.object({
  format: z.enum(['DBF', 'ACCESS']),
  inputs: ReportSourceInputsSchema,
  version: ReportSourceVersionSchema.nullable(),
  codepage: ReportSourceCodepageSchema.nullable(),
});

const ReportRowsSchema = z.object({
  declared: z.number().nullable(),
  computed: z.number().nullable(),
  returned: z.number(),
  deleted: z.number().nullable(),
  live: z.number().nullable(),
  declaredMatchesComputed: z.boolean().nullable(),
  deletionFlagsChecksum: z.string().nullable(),
});

const ReportColumnChecksumSchema = z.object({
  algorithm: z.literal('SHA-256/exhumed-column-v1'),
  value: z.string(),
  encodingNote: z.string(),
});

const ReportColumnSchema = z.object({
  index: z.number(),
  name: z.string(),
  sourceType: z.string(),
  normalizedType: z.string(),
  length: z.number(),
  decimals: z.number(),
  lossy: z.boolean(),
  lossReasons: z.array(z.string()),
  replacementCharacterValues: z.number(),
  valueCount: z.number(),
  nullCount: z.number(),
  emptyCount: z.number(),
  presentCount: z.number(),
  checksum: ReportColumnChecksumSchema,
});

const ReportCheckSchema = z.object({
  id: z.string(),
  description: z.string(),
  outcome: CheckOutcomeSchema,
  detail: z.string(),
});

const ReportDiagnosticSummaryEntrySchema = z.object({
  code: z.string(),
  severity: DiagnosticSeveritySchema,
  count: z.number(),
  meaning: z.string(),
  effect: z.string(),
  action: z.string(),
});

const ReportDiagnosticEntrySchema = z.object({
  code: z.string(),
  registered: z.boolean(),
  severity: DiagnosticSeveritySchema,
  buffer: DiagnosticBufferSchema,
  offset: z.number(),
  record: z.number().nullable(),
  message: z.string(),
  expected: z.string(),
  found: z.string(),
});

const ReportSummarySchema = z.object({
  checksPassed: z.number(),
  checksFailed: z.number(),
  checksNotRun: z.number(),
  errorCount: z.number(),
  warningCount: z.number(),
});

export const ReportSchema = z.object({
  schemaVersion: z.literal(1),
  statement: z.string(),
  outcome: z.enum(['RECOVERED', 'UNREADABLE']),
  source: ReportSourceSchema,
  rows: ReportRowsSchema,
  columns: z.array(ReportColumnSchema),
  lossyColumnCount: z.number(),
  checks: z.array(ReportCheckSchema),
  diagnosticSummary: z.array(ReportDiagnosticSummaryEntrySchema),
  diagnostics: z.array(ReportDiagnosticEntrySchema),
  summary: ReportSummarySchema,
});

/*
 * Compile-time drift check. Fails tsc when z.infer<typeof ReportSchema> and
 * Core's Report are not mutually assignable and identical in shape. Type-level
 * only; emits no runtime behaviour.
 */
type Identical<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type AssertEqual<A, B> = Identical<A, B> extends true ? true : false;
type _AssertReportMatches = AssertEqual<z.infer<typeof ReportSchema>, Report>;
export const _reportSchemaMatchesCore: _AssertReportMatches = true;

/*
 * Structural zod mirror of AccessFileReport (schema version 2) in
 * packages/core/src/report/types.ts. One sub-schema per nested interface, in
 * field order.
 */
const AccessEngineSchema = z.enum([
  'JET3',
  'JET4',
  'ACE_2007',
  'ACE_2010',
  'ACE_2016',
  'ACE_2019',
  'UNKNOWN',
]);

const AccessFileReportSourceSchema = z.object({
  format: z.literal('ACCESS'),
  engine: AccessEngineSchema,
  formatByte: z.string().nullable(),
  pageSize: z.union([z.literal(2048), z.literal(4096)]).nullable(),
  encrypted: z.boolean().nullable(),
  input: ReportInputFileSchema,
});

const AccessFileReportEncodingSchema = z.object({
  codepage: z.number().nullable(),
  textEncoding: z.string(),
});

const AccessFileReportTableSchema = z.object({
  index: z.number(),
  name: z.string(),
  tableDefPage: z.number(),
  rowCount: z.number(),
  diagnosticCount: z.number(),
});

const SkippedObjectSchema = z.object({
  name: z.string(),
  type: z.enum(['QUERY', 'LINKED_TABLE', 'LINKED_ODBC_TABLE', 'SYSTEM_TABLE', 'OTHER']),
});

const AccessFileReportSummarySchema = z.object({
  tableCount: z.number(),
  skippedObjectCount: z.number(),
  errorCount: z.number(),
  warningCount: z.number(),
});

export const AccessFileReportSchema = z
  .object({
    schemaVersion: z.literal(2),
    statement: z.string(),
    outcome: z.enum(['RECOVERED', 'UNREADABLE']),
    source: AccessFileReportSourceSchema,
    encoding: AccessFileReportEncodingSchema.nullable(),
    tables: z.array(AccessFileReportTableSchema),
    skippedObjects: z.array(SkippedObjectSchema),
    diagnostics: z.array(ReportDiagnosticEntrySchema),
    summary: AccessFileReportSummarySchema,
  })
  .describe('File-level report of an Access database, schema version 2.');

/** Mirrors TableNamingEntry in core's report/table-naming.ts. */
export const TableNamingEntrySchema = z
  .object({
    index: z.number().int().min(0),
    name: z.string(),
    slug: z.string(),
  })
  .describe('Table position, name as stored in the file, and the filename stem derived from it.');

/*
 * Compile-time drift checks for the Access schemas, using the Identical and
 * AssertEqual helpers above. Core's types are authoritative.
 */
type _AssertAccessFileReportMatches = AssertEqual<
  z.infer<typeof AccessFileReportSchema>,
  AccessFileReport
>;
export const _accessFileReportSchemaMatchesCore: _AssertAccessFileReportMatches = true;
type _AssertTableNamingEntryMatches = AssertEqual<
  z.infer<typeof TableNamingEntrySchema>,
  TableNamingEntry
>;
export const _tableNamingEntrySchemaMatchesCore: _AssertTableNamingEntryMatches = true;

/** Mirrors PreviewValue in src/preview.ts. */
export const PreviewValueSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('null') }),
  z.object({ kind: z.literal('string'), value: z.string() }),
  z.object({ kind: z.literal('number'), value: z.number() }),
  z.object({ kind: z.literal('boolean'), value: z.boolean() }),
  z.object({ kind: z.literal('bytes'), hex: z.string() }),
]);

/** Mirrors TablePreview in src/preview.ts. */
export const TablePreviewSchema = z.object({
  columns: z.array(
    z.object({
      index: z.number().int(),
      name: z.string(),
      type: z.string(),
    }),
  ),
  rows: z.array(z.array(PreviewValueSchema)),
  totalRows: z.number().int().min(0),
  includedRows: z.number().int().min(0),
  rowsOmitted: z.boolean(),
});

export const ExhumeInputSchema = z.object({
  dbfPath: z.string().min(1),
  memoPath: z.string().min(1).optional(),
  outputPath: z.string().min(1).optional(),
  overwrite: z.boolean().optional(),
  maxRows: z.number().int().min(0).max(50).optional(),
});

export const ExhumeOutputSchema = z.object({
  outcome: z.enum(['recovered_clean', 'recovered_with_warnings', 'unreadable']),
  report: ReportSchema,
  notes: z.array(z.string()),
  preview: TablePreviewSchema.nullable(),
  writtenFile: z.object({ path: z.string(), bytes: z.number().int().min(0) }).nullable(),
});

export const ExhumeAccessInputSchema = z.object({
  path: z.string().min(1).describe('Path to the .mdb or .accdb file. Read only.'),
  table: z
    .union([z.string(), z.number().int().min(0)])
    .optional()
    .describe(
      'Table to preview, by name or zero-based index. A string matches a table name exactly (case-sensitive, not trimmed); a number matches an index; "0" is a name, not an index. Default: index 0. Applies only to previews: when outputDir is supplied, every table is written and this value is not checked.',
    ),
  outputDir: z
    .string()
    .min(1)
    .optional()
    .describe('Directory to write CSV files and reports to. When omitted, nothing is written.'),
  overwrite: z
    .boolean()
    .optional()
    .describe('Replace existing output files. Default: false; existing files are left unchanged.'),
});

export const ExhumeAccessOutputSchema = z.object({
  outcome: z.enum(['recovered_clean', 'recovered_with_warnings', 'unreadable']),
  fileReport: AccessFileReportSchema,
  naming: z.array(TableNamingEntrySchema),
  notes: z.array(z.string()),
  preview: TablePreviewSchema.nullable(),
  writtenFiles: z
    .object({ count: z.number().int().min(0), bytes: z.number().int().min(0) })
    .nullable()
    .describe(
      'Number of files written and their total size in bytes; null when nothing was written.',
    ),
});

/*
 * Accepts a per-table Report (schemaVersion 1) or an AccessFileReport
 * (schemaVersion 2). The two branches are disjoint: each pins schemaVersion
 * to a different literal. The object schemas strip unknown keys, so the CLI's
 * added tables[i].slug passes without loosening AccessFileReportSchema.
 */
export const RenderInputSchema = z.object({
  report: z.union([ReportSchema, AccessFileReportSchema]),
});

export type ExhumeInput = z.infer<typeof ExhumeInputSchema>;
export type ExhumeOutput = z.infer<typeof ExhumeOutputSchema>;
export type ExhumeAccessInput = z.infer<typeof ExhumeAccessInputSchema>;
export type ExhumeAccessOutput = z.infer<typeof ExhumeAccessOutputSchema>;
export type RenderInput = z.infer<typeof RenderInputSchema>;
