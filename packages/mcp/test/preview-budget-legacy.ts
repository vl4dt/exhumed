import type { AccessExhumation, Exhumation } from '@exhumed/core';
import { slugifyTableNames } from '@exhumed/core';

import { buildTablePreview, DEFAULT_PREVIEW_BYTE_LIMIT, MAX_PREVIEW_ROWS } from '../src/preview.js';
import type { PreviewSource } from '../src/preview.js';
import type { ExhumeAccessOutput, ExhumeOutput } from '../src/schemas.js';

// Test-only copy of the row-count rule the exhume handlers used before the response size fix
// (mcp-preview-size-bound). It never ships. The preservation tests compare the fixed handlers
// with it. Do not update it to follow the fix.
//
// The unfixed handlers gave the preview half of the byte bound, minus the serialized size of the
// response with `preview: null` (`base`), minus a 512-byte reserve, floored at zero, and passed
// that to buildTablePreview.

const utf8 = new TextEncoder();
const RESERVE = 512;

function byteLength(value: unknown): number {
  return utf8.encode(JSON.stringify(value)).length;
}

/** The byte budget the unfixed handlers passed to buildTablePreview. */
export function legacyPreviewLimit(base: unknown): number {
  return Math.max(0, Math.floor(DEFAULT_PREVIEW_BYTE_LIMIT / 2) - byteLength(base) - RESERVE);
}

/** The number of preview rows the unfixed handlers kept for `base` and `maxRows`. */
export function legacyRowCount(
  table: PreviewSource,
  maxRows: number | undefined,
  base: unknown,
): number {
  return buildTablePreview(table, maxRows, legacyPreviewLimit(base)).includedRows;
}

/** The row count requested before the byte budget applies: min(50, maxRows), at least 0. */
export function requestedRows(maxRows: number | undefined): number {
  return Math.min(MAX_PREVIEW_ROWS, Math.max(0, Math.floor(maxRows ?? MAX_PREVIEW_ROWS)));
}

/** The halving sequence the unfixed code walked: first, floor(first / 2), ..., 0. */
export function halvingSequence(first: number): number[] {
  const out = [first];
  for (let n = Math.floor(first / 2); n > 0; n = Math.floor(n / 2)) out.push(n);
  if (first > 0) out.push(0);
  return out;
}

/** exhume_access outcome precedence, as the unfixed handler had it. */
export function legacyAccessOutcome(exhumation: AccessExhumation): ExhumeAccessOutput['outcome'] {
  if (exhumation.fileReport.outcome === 'UNREADABLE') return 'unreadable';
  if (
    exhumation.fileReport.summary.warningCount > 0 ||
    exhumation.tableReports.some((report) => report.summary.warningCount > 0)
  ) {
    return 'recovered_with_warnings';
  }
  return 'recovered_clean';
}

/** The exhume_access response with `preview: null` and no notes, as the unfixed handler built it. */
export function legacyAccessBase(exhumation: AccessExhumation): ExhumeAccessOutput {
  return {
    outcome: legacyAccessOutcome(exhumation),
    fileReport: exhumation.fileReport,
    naming: slugifyTableNames(exhumation.fileReport.tables.map((table) => table.name)),
    notes: [],
    preview: null,
    writtenFiles: null,
  };
}

/** exhume_dbf outcome classification, as the unfixed handler had it. */
export function legacyDbfOutcome(exhumation: Exhumation): ExhumeOutput['outcome'] {
  if (!exhumation.ok) return 'unreadable';
  return exhumation.report.summary.warningCount === 0
    ? 'recovered_clean'
    : 'recovered_with_warnings';
}

/** The exhume_dbf response with `preview: null`, carrying the memo notes known at that point. */
export function legacyDbfBase(exhumation: Exhumation, memoNotes: readonly string[]): ExhumeOutput {
  return {
    outcome: legacyDbfOutcome(exhumation),
    report: exhumation.report,
    notes: [...memoNotes],
    preview: null,
    writtenFile: null,
  };
}
