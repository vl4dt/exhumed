/**
 * Output set for one exhumation: file names, order, and content.
 *
 * Pure. Names are bare file names with no directory. Stem arithmetic models POSIX `basename` and
 * `extname`: `/` is the only separator, trailing slashes are ignored, and `\` is an ordinary
 * character.
 */

import { tableToCsv } from './csv/write-csv.js';
import { renderAccessFileReportOutput } from './report/access-output.js';
import { renderReportText } from './report/render.js';
import { slugifyTableNames } from './report/table-naming.js';
import type { AccessExhumation, Exhumation } from './report/types.js';

export type OutputFileKind = 'CSV' | 'REPORT_JSON' | 'REPORT_TEXT';

export interface OutputFile {
  name: string;
  kind: OutputFileKind;
  /** Table index for an Access per-table file; null for a dBase file or an Access file-level file. */
  tableIndex: number | null;
  text: string;
}

export type OutputSetInput =
  { format: 'DBF'; exhumation: Exhumation } | { format: 'ACCESS'; exhumation: AccessExhumation };

export type OutputSetResult = { ok: true; files: OutputFile[] } | { ok: false; reason: string };

const SEPARATOR = '/';
const DOT = '.';

/** Last path component, with trailing separators ignored. */
function baseName(fileName: string): string {
  let end = fileName.length;
  while (end > 0 && fileName[end - 1] === SEPARATOR) end -= 1;
  const trimmed = fileName.slice(0, end);
  return trimmed.slice(trimmed.lastIndexOf(SEPARATOR) + 1);
}

/** Final extension including its dot; empty when none applies. */
function extName(base: string): string {
  const dot = base.lastIndexOf(DOT);
  if (dot <= 0 || base === '..') return '';
  return base.slice(dot);
}

/**
 * Removes only the final extension from a file name. A name with no dot, or
 * whose only dot is the first character, keeps its whole name.
 */
export function outputStem(fileName: string): string {
  const base = baseName(fileName);
  return base.slice(0, base.length - extName(base).length);
}

function buildDbf(stem: string, exhumation: Exhumation): OutputSetResult {
  const files: OutputFile[] = [
    {
      name: `${stem}.report.json`,
      kind: 'REPORT_JSON',
      tableIndex: null,
      text: JSON.stringify(exhumation.report),
    },
    {
      name: `${stem}.report.txt`,
      kind: 'REPORT_TEXT',
      tableIndex: null,
      text: renderReportText(exhumation.report),
    },
  ];
  if (exhumation.ok) {
    files.push({
      name: `${stem}.csv`,
      kind: 'CSV',
      tableIndex: null,
      text: tableToCsv(exhumation.table),
    });
  }
  return { ok: true, files };
}

function buildAccess(stem: string, exhumation: AccessExhumation): OutputSetResult {
  const { fileReport } = exhumation;
  const database = exhumation.ok ? exhumation.database : null;
  const tableReports = exhumation.ok ? exhumation.tableReports : [];
  if (database !== null && database.tables.length !== tableReports.length) {
    return {
      ok: false,
      reason: `Output set not built: the database holds ${database.tables.length} tables and ${tableReports.length} table reports. Expected equal counts.`,
    };
  }

  // Names come from the file report, as the CLI does. A table the file report does not list
  // takes its name from the database; slugifying is sequential, so the listed prefix is unchanged.
  const reportNames = fileReport.tables.map((t) => t.name);
  const names = [...reportNames];
  if (database !== null) {
    for (let i = names.length; i < database.tables.length; i++) {
      names.push(database.tables[i]?.name ?? '');
    }
  }
  const naming = slugifyTableNames(names);
  const manifestNaming = naming.slice(0, reportNames.length);
  const fileOutput = renderAccessFileReportOutput(
    fileReport,
    manifestNaming,
    manifestNaming.map((n) => `${stem}.${n.slug}.csv`),
  );
  const files: OutputFile[] = [
    { name: `${stem}.report.json`, kind: 'REPORT_JSON', tableIndex: null, text: fileOutput.json },
    { name: `${stem}.report.txt`, kind: 'REPORT_TEXT', tableIndex: null, text: fileOutput.text },
  ];
  if (database !== null) {
    for (let i = 0; i < tableReports.length; i++) {
      const report = tableReports[i];
      const table = database.tables[i];
      const slug = naming[i]?.slug;
      if (report === undefined || table === undefined || slug === undefined) {
        return {
          ok: false,
          reason: `Output set not built: table ${i} has no matching report, table, or name.`,
        };
      }
      const base = `${stem}.${slug}`;
      files.push(
        {
          name: `${base}.report.json`,
          kind: 'REPORT_JSON',
          tableIndex: i,
          text: JSON.stringify(report),
        },
        {
          name: `${base}.report.txt`,
          kind: 'REPORT_TEXT',
          tableIndex: i,
          text: renderReportText(report),
        },
        { name: `${base}.csv`, kind: 'CSV', tableIndex: i, text: tableToCsv(table) },
      );
    }
  }
  return { ok: true, files };
}

/**
 * Builds the ordered output set for one exhumation. dBase order: report JSON, report text, then
 * CSV (only when the exhumation succeeded). Access order: file-level report JSON and text, then
 * for each table its report JSON, report text, and CSV. A failed exhumation yields the report
 * files only. Returns `{ ok: false }` when an Access database and its table reports differ in
 * count, or when a renderer fails. Never throws; does not mutate its input.
 */
export function buildOutputSet(stem: string, input: OutputSetInput): OutputSetResult {
  try {
    return input.format === 'DBF'
      ? buildDbf(stem, input.exhumation)
      : buildAccess(stem, input.exhumation);
  } catch (cause) {
    return {
      ok: false,
      reason: `Output set not built: a renderer failed (${cause instanceof Error ? cause.name : typeof cause}).`,
    };
  }
}
