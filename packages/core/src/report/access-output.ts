// File-level output composition for an Access Output_Set. Pure; no I/O; shared by every surface.

import { renderAccessFileReportText } from './render-access.js';
import type { TableNamingEntry } from './table-naming.js';
import type { AccessFileReport } from './types.js';

/** Section heading of the manifest appended to the file-level text report. */
const MANIFEST_HEADING = 'OUTPUT FILES';

/** Makes a table name printable on one line: control characters and lone surrogates become \u escapes. */
function printableName(name: string): string {
  let out = '';
  for (const ch of name) {
    const cp = ch.codePointAt(0) ?? 0;
    const lone = cp >= 0xd800 && cp <= 0xdfff;
    out +=
      cp < 0x20 || (cp >= 0x7f && cp <= 0x9f) || lone
        ? `\\u${cp.toString(16).toUpperCase().padStart(4, '0')}`
        : ch;
  }
  return out;
}

/**
 * Composes the file-level report pair written beside the CSV files of an Access file.
 *
 * `json` is the file report with each table gaining a `slug` field, matched by table index.
 * A table with no naming entry is written without a slug. `text` is the rendered file report
 * followed by an `OUTPUT FILES` section that lists, in naming order, each table's index,
 * name, and CSV file name. `csvFileNames[i]` is the file name for `naming[i]`.
 */
export function renderAccessFileReportOutput(
  fileReport: AccessFileReport,
  naming: readonly TableNamingEntry[],
  csvFileNames: readonly string[],
): { json: string; text: string } {
  const tables = fileReport.tables.map((table) => {
    const entry = naming.find((n) => n.index === table.index);
    return entry === undefined ? table : { ...table, slug: entry.slug };
  });
  const json = JSON.stringify({ ...fileReport, tables });

  const lines = [MANIFEST_HEADING];
  naming.forEach((entry, i) => {
    lines.push(`Table ${entry.index}: ${printableName(entry.name)}, CSV ${csvFileNames[i] ?? ''}`);
  });
  const text = `${renderAccessFileReportText(fileReport)}\n${lines.join('\n')}\n`;
  return { json, text };
}
