import { basename } from 'node:path';
import { buildOutputSet } from '@exhumed/core';
import type { Exhumation, OutputFileKind } from '@exhumed/core';
import type { FsAccess } from './fs-access.js';
import type { OutputPaths } from './outputs.js';

export type WrittenFile = 'csv' | 'reportJson' | 'reportText';

const REPORT_JSON_SUFFIX = '.report.json';

const KIND_BY_OUTPUT_KIND: Record<OutputFileKind, WrittenFile> = {
  CSV: 'csv',
  REPORT_JSON: 'reportJson',
  REPORT_TEXT: 'reportText',
};

export interface WriteResult {
  written: WrittenFile[];
}

/**
 * On failure, `path` names the path the failure concerns: a pre-existing output
 * (task 18.2), the output directory, or the path a write failed on. `reason` states the cause
 * and names `path`.
 */
export type WriteOutcome =
  { ok: true; value: WriteResult } | { ok: false; reason: string; path: string };

export interface WriteOptions {
  force: boolean;
  outDir: string | undefined;
}

export type StepResult = { ok: true } | { ok: false; reason: string; path: string };

export const STEP_OK: StepResult = { ok: true };

/**
 * When `options.outDir` is given and does not exist, creates it with its parents. A directory
 * that does not exist cannot hold a pre-existing output, so running this before
 * `checkExisting` cannot change the overwrite check, and an existing directory is never touched.
 * A mkdir failure is returned and nothing else is written.
 */
export function ensureOutDir(options: WriteOptions, fsAccess: FsAccess): StepResult {
  const { outDir } = options;
  if (outDir === undefined || fsAccess.exists(outDir)) return STEP_OK;
  const failure = fsAccess.mkdir(outDir);
  if (failure !== undefined) {
    return {
      ok: false,
      reason: `Could not create output directory ${outDir}: ${failure.error}. Nothing was written.`,
      path: outDir,
    };
  }
  return STEP_OK;
}

/**
 * Checks every path in `paths` with `fsAccess.exists`. Without `options.force`, if any exists,
 * returns a failure naming the first existing path, so that nothing is written. With
 * `options.force` the check is skipped. Runs after `ensureOutDir` and before any write.
 */
export function checkExisting(
  paths: readonly string[],
  options: WriteOptions,
  fsAccess: FsAccess,
): StepResult {
  if (options.force) return STEP_OK;
  for (const path of paths) {
    if (fsAccess.exists(path)) {
      return {
        ok: false,
        reason: `Output file already exists: ${path}. Expected no existing output; nothing was written. Use --force to replace it.`,
        path,
      };
    }
  }
  return STEP_OK;
}

/**
 * Writes the Output_Set. The report JSON is written first, then the report text, then the CSV
 * (only when the Exhumation succeeded), so a table is never on disk without its report.
 * Never throws; a failed write is returned as `{ ok: false }`.
 */
export function writeOutputSet(
  paths: OutputPaths,
  exhumation: Exhumation,
  options: WriteOptions,
  fsAccess: FsAccess,
): WriteOutcome {
  const prepared = ensureOutDir(options, fsAccess);
  if (!prepared.ok) return prepared;
  const checked = checkExisting([paths.reportJson, paths.reportText, paths.csv], options, fsAccess);
  if (!checked.ok) return checked;

  const stem = basename(paths.reportJson).slice(0, -REPORT_JSON_SUFFIX.length);
  const built = buildOutputSet(stem, { format: 'DBF', exhumation });
  if (!built.ok) {
    return {
      ok: false,
      reason: `could not render output set: ${built.reason} Nothing was written.`,
      path: paths.reportJson,
    };
  }

  const pathByKind: Record<OutputFileKind, string> = {
    REPORT_JSON: paths.reportJson,
    REPORT_TEXT: paths.reportText,
    CSV: paths.csv,
  };
  const plan: PlannedWrite[] = built.files.map((file) => ({
    kind: KIND_BY_OUTPUT_KIND[file.kind],
    path: pathByKind[file.kind],
    content: () => file.text,
  }));

  const written: WrittenFile[] = [];
  for (const step of plan) {
    const failed = runPlannedWrite(step, fsAccess);
    if (!failed.ok) return failed;
    written.push(step.kind);
  }
  return { ok: true, value: { written } };
}

export interface PlannedWrite {
  kind: WrittenFile;
  path: string;
  content: () => string;
}

/** Renders one planned file, then writes it. A render throw or a write failure is returned. */
export function runPlannedWrite(step: PlannedWrite, fsAccess: FsAccess): StepResult {
  let text: string;
  try {
    text = step.content();
  } catch (cause) {
    return {
      ok: false,
      reason: `could not render ${step.kind}: ${cause instanceof Error ? cause.message : String(cause)}`,
      path: step.path,
    };
  }
  const failure = fsAccess.writeFile(step.path, text);
  if (failure !== undefined) {
    return {
      ok: false,
      reason: `Could not write ${step.path}: ${failure.error}. Output set may be incomplete.`,
      path: step.path,
    };
  }
  return STEP_OK;
}
