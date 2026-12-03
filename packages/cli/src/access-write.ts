import { basename } from 'node:path';
import { buildOutputSet } from '@exhumed/core';
import type { AccessExhumation, OutputFile, OutputFileKind } from '@exhumed/core';
import type { AccessOutputPaths } from './access-outputs.js';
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

const KIND_BY_OUTPUT_KIND: Record<OutputFileKind, WrittenFile> = {
  CSV: 'csv',
  REPORT_JSON: 'reportJson',
  REPORT_TEXT: 'reportText',
};

const FILE_REPORT_JSON_SUFFIX = '.report.json';

/** Maps one core OutputFile to its CLI path by kind and table index. */
function planStep(paths: AccessOutputPaths, file: OutputFile): PlannedWrite | undefined {
  const kind = KIND_BY_OUTPUT_KIND[file.kind];
  let path: string | undefined;
  if (file.tableIndex === null) {
    if (kind === 'reportJson') path = paths.fileReportJson;
    else if (kind === 'reportText') path = paths.fileReportText;
  } else {
    const table = paths.tables[file.tableIndex];
    if (table !== undefined) {
      path =
        kind === 'csv' ? table.csv : kind === 'reportJson' ? table.reportJson : table.reportText;
    }
  }
  return path === undefined ? undefined : { kind, path, content: () => file.text };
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

  const stem = basename(paths.fileReportJson).slice(0, -FILE_REPORT_JSON_SUFFIX.length);
  const built = buildOutputSet(stem, { format: 'ACCESS', exhumation });
  if (!built.ok) {
    return {
      ok: false,
      reason: `could not render output set: ${built.reason} Nothing was written.`,
      path: paths.fileReportJson,
    };
  }

  const filePlan: PlannedWrite[] = [];
  const tableGroups: Array<{ index: number; plan: PlannedWrite[] }> = [];
  for (const file of built.files) {
    const step = planStep(paths, file);
    if (step === undefined) {
      return {
        ok: false,
        reason: `Could not plan the output for ${file.name}: no matching path. Nothing was written.`,
        path: paths.fileReportJson,
      };
    }
    if (file.tableIndex === null) {
      filePlan.push(step);
      continue;
    }
    let group = tableGroups[tableGroups.length - 1];
    if (group === undefined || group.index !== file.tableIndex) {
      group = { index: file.tableIndex, plan: [] };
      tableGroups.push(group);
    }
    group.plan.push(step);
  }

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
