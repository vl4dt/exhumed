import { classifyInput, exhumeAccess, slugifyTableNames } from '@exhumed/core';
import type { AccessExhumation, AccessTable } from '@exhumed/core';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';

import { writeAccessOutputSet } from '../access-write.js';
import type { ServerDeps } from '../deps.js';
import {
  notAnAccessFileError,
  pathFailureError,
  responseTooLargeError,
  tableNotFoundError,
  unreadableError,
} from '../errors.js';
import { resolveRealPathWithinRoot } from '../paths.js';
import { buildTablePreview, MAX_PREVIEW_ROWS } from '../preview.js';
import { fitsResponseLimit, previewRowCandidates } from '../response-size.js';
import type { ExhumeAccessInput, ExhumeAccessOutput } from '../schemas.js';

type Outcome = ExhumeAccessOutput['outcome'];

/** Same precedence as the CLI's resolveAccessOutcome: UNREADABLE, then warnings, then clean. */
function resolveOutcome(exhumation: AccessExhumation): Outcome {
  if (exhumation.fileReport.outcome === 'UNREADABLE') return 'unreadable';
  if (
    exhumation.fileReport.summary.warningCount > 0 ||
    exhumation.tableReports.some((report) => report.summary.warningCount > 0)
  ) {
    return 'recovered_with_warnings';
  }
  return 'recovered_clean';
}

/** Fixed-text notes. Dry tone; no exclamation marks. */
export const ACCESS_NOTE_TEXTS = Object.freeze({
  rowsOmitted: (included: number, total: number): string =>
    `The preview holds ${included} of ${total} rows. Supply outputDir to obtain the full table.`,
  previewReduced: (included: number): string =>
    `The preview was reduced to ${included} rows to fit the response size limit.`,
  noTableRecovered: 'No table was recovered, so no preview was produced.',
  tableSelectorIgnored:
    'The table selector applies only to previews. Every table was written to the output directory.',
});

/**
 * Selects the table to preview. A string matches a table name exactly (case-sensitive, no
 * trimming). A number matches a zero-based index. The two are not coerced into each other.
 * An omitted selector means index 0.
 */
function selectTable(
  tables: readonly AccessTable[],
  selector: ExhumeAccessInput['table'],
): AccessTable | undefined {
  if (selector === undefined) return tables[0];
  if (typeof selector === 'string') return tables.find((table) => table.name === selector);
  return tables[selector];
}

function toResult(output: ExhumeAccessOutput): CallToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(output) }],
    structuredContent: output,
  };
}

/**
 * Handles an `exhume_access` call. Callers register it wrapped in `withErrorBoundary`.
 * Calls Core's `exhumeAccess` exactly once, and not at all when the call is rejected
 * before Core is reached.
 */
export async function handleExhumeAccess(
  deps: ServerDeps,
  input: ExhumeAccessInput,
): Promise<CallToolResult> {
  const resolved = await resolveRealPathWithinRoot(deps.allowedRoot, input.path, deps.realpath);
  if (!resolved.ok) return pathFailureError(resolved.reason, input.path);

  let bytes: Uint8Array;
  try {
    bytes = await deps.readFile(resolved.realPath);
  } catch {
    return unreadableError(input.path);
  }

  if (classifyInput(bytes) === 'DBF') return notAnAccessFileError(input.path);

  const exhumation = exhumeAccess(bytes);
  const outcome = resolveOutcome(exhumation);
  const naming = slugifyTableNames(exhumation.fileReport.tables.map((table) => table.name));
  const notes: string[] = [];

  if (input.outputDir !== undefined) {
    // The whole Output_Set is written. `table` is not validated here.
    if (input.table !== undefined) notes.push(ACCESS_NOTE_TEXTS.tableSelectorIgnored);
    // Upper bound on the real response: both counts are non-negative safe integers.
    const bound = toResult({
      outcome,
      fileReport: exhumation.fileReport,
      naming,
      notes,
      preview: null,
      writtenFiles: { count: Number.MAX_SAFE_INTEGER, bytes: Number.MAX_SAFE_INTEGER },
    });
    if (!fitsResponseLimit(bound)) return responseTooLargeError(input.path);
    const written = await writeAccessOutputSet(deps, exhumation, {
      path: input.path,
      outputDir: input.outputDir,
      overwrite: input.overwrite,
    });
    if (!written.ok) return written.error;
    return toResult({
      outcome,
      fileReport: exhumation.fileReport,
      naming,
      notes,
      preview: null,
      writtenFiles: { count: written.count, bytes: written.bytes },
    });
  }

  if (!exhumation.ok) {
    // Requirements 6.2 and 6.5 are silent on a file with no tables. The preview is null and no
    // table lookup is made, so a supplied `table` is not reported as unmatched.
    notes.push(ACCESS_NOTE_TEXTS.noTableRecovered);
    const result = toResult({
      outcome,
      fileReport: exhumation.fileReport,
      naming,
      notes,
      preview: null,
      writtenFiles: null,
    });
    return fitsResponseLimit(result) ? result : responseTooLargeError(input.path);
  }

  const table = selectTable(exhumation.database.tables, input.table);
  if (table === undefined) {
    // An omitted selector on a file with zero tables is not a mismatch: return the file report.
    if (input.table !== undefined) return tableNotFoundError(input.table);
    notes.push(ACCESS_NOTE_TEXTS.noTableRecovered);
    const result = toResult({
      outcome,
      fileReport: exhumation.fileReport,
      naming,
      notes,
      preview: null,
      writtenFiles: null,
    });
    return fitsResponseLimit(result) ? result : responseTooLargeError(input.path);
  }

  // Each candidate is measured as the complete result; the first that fits is returned.
  const first = buildTablePreview(table, MAX_PREVIEW_ROWS, Number.POSITIVE_INFINITY);
  for (const n of previewRowCandidates(first.includedRows)) {
    const preview = buildTablePreview(table, n, Number.POSITIVE_INFINITY);
    const candidateNotes: string[] = [...notes];
    if (preview.includedRows < Math.min(MAX_PREVIEW_ROWS, preview.totalRows)) {
      candidateNotes.push(ACCESS_NOTE_TEXTS.previewReduced(preview.includedRows));
    }
    if (preview.rowsOmitted) {
      candidateNotes.push(ACCESS_NOTE_TEXTS.rowsOmitted(preview.includedRows, preview.totalRows));
    }
    const result = toResult({
      outcome,
      fileReport: exhumation.fileReport,
      naming,
      notes: candidateNotes,
      preview,
      writtenFiles: null,
    });
    if (fitsResponseLimit(result)) return result;
  }
  return responseTooLargeError(input.path);
}
