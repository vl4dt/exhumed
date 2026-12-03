import { basename } from 'node:path';
import { renderAccessFileReportText, renderReportText } from '@exhumed/core';
import type { AccessExhumation } from '@exhumed/core';
import type { AccessOutputPaths } from './access-outputs.js';
import { tableToCsv } from './csv/write-csv.js';
import type { FsAccess } from './fs-access.js';
import { checkExisting, ensureOutDir, runPlannedWrite } from './write.js';
import type { PlannedWrite, StepResult, WriteOptions, WrittenFile } from './write.js';

export interface AccessWriteResult {
  fileLevel: ['reportJson', 'reportText'];
  tables: Array<{ index: number; written: ('csv' | 'reportJson' | 'reportText')[] }>;
}

/**
 * On failure, `path` names the path the failure concerns: a pre-existing output, the output
 * directory, or the path a write failed on. `reason` states the cause and names `path`.
 */
export type AccessWriteOutcome =
  { ok: true; value: AccessWriteResult } | { ok: false; reason: string; path: string };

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

function fileReportJson(paths: AccessOutputPaths, exhumation: AccessExhumation): string {
  const tables = exhumation.fileReport.tables.map((table) => {
    const entry = paths.tables.find((p) => p.index === table.index);
    if (entry === undefined) throw new Error(`no output paths for table ${table.index}`);
    return { ...table, slug: entry.slug };
  });
  return JSON.stringify({ ...exhumation.fileReport, tables });
}

function fileReportText(paths: AccessOutputPaths, exhumation: AccessExhumation): string {
  const lines = [MANIFEST_HEADING];
  for (const entry of paths.tables) {
    lines.push(`Table ${entry.index}: ${printableName(entry.name)}, CSV ${basename(entry.csv)}`);
  }
  return `${renderAccessFileReportText(exhumation.fileReport)}\n${lines.join('\n')}\n`;
}

/**
 * Writes the Access Output_Set: the file-level report pair, then for each table both reports
 * followed by the CSV, so a CSV never lands without its reports. The existence check covers
 * the whole set, in write order, before anything is written. Stops at the first failure.
 * Never throws.
 */
export function writeAccessOutputSet(
  paths: AccessOutputPaths,
  exhumation: AccessExhumation,
  options: WriteOptions,
  fsAccess: FsAccess,
): AccessWriteOutcome {
  const prepared: StepResult = ensureOutDir(options, fsAccess);
  if (!prepared.ok) return prepared;

  const database = exhumation.database;
  const tableGroups: Array<{ index: number; plan: PlannedWrite[] }> = [];
  if (database !== null) {
    for (let i = 0; i < exhumation.tableReports.length; i++) {
      const tablePaths = paths.tables[i];
      const table = database.tables[i];
      const report = exhumation.tableReports[i];
      if (tablePaths === undefined || table === undefined || report === undefined) {
        return {
          ok: false,
          reason: `Could not plan the output for table ${i}: no matching path or table. Nothing was written.`,
          path: paths.fileReportJson,
        };
      }
      tableGroups.push({
        index: i,
        plan: [
          {
            kind: 'reportJson',
            path: tablePaths.reportJson,
            content: () => JSON.stringify(report),
          },
          {
            kind: 'reportText',
            path: tablePaths.reportText,
            content: () => renderReportText(report),
          },
          { kind: 'csv', path: tablePaths.csv, content: () => tableToCsv(table) },
        ],
      });
    }
  }

  const filePlan: PlannedWrite[] = [
    {
      kind: 'reportJson',
      path: paths.fileReportJson,
      content: () => fileReportJson(paths, exhumation),
    },
    {
      kind: 'reportText',
      path: paths.fileReportText,
      content: () => fileReportText(paths, exhumation),
    },
  ];

  const everyPath = [...filePlan, ...tableGroups.flatMap((g) => g.plan)].map((s) => s.path);
  const checked = checkExisting(everyPath, options, fsAccess);
  if (!checked.ok) return checked;

  for (const step of filePlan) {
    const failed = runPlannedWrite(step, fsAccess);
    if (!failed.ok) return failed;
  }

  const tables: AccessWriteResult['tables'] = [];
  for (const group of tableGroups) {
    const written: WrittenFile[] = [];
    for (const step of group.plan) {
      const failed = runPlannedWrite(step, fsAccess);
      if (!failed.ok) return failed;
      written.push(step.kind);
    }
    tables.push({ index: group.index, written });
  }
  return { ok: true, value: { fileLevel: ['reportJson', 'reportText'], tables } };
}
