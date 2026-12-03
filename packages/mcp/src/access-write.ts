import { basename, extname, join } from 'node:path';

import { renderAccessFileReportOutput, renderReportText, slugifyTableNames } from '@exhumed/core';
import type { AccessExhumation } from '@exhumed/core';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';

import { tableToCsv } from './csv.js';
import type { ServerDeps } from './deps.js';
import { outputUnwritableError, pathFailureError } from './errors.js';
import { checkExistingTarget, checkOutputDirectory, isTarget } from './output-target.js';
import { resolveWithinRoot } from './paths.js';

const utf8 = new TextEncoder();

export interface AccessWriteInput {
  /** The Client-supplied path of the Access file. Its name minus the final extension is the stem. */
  readonly path: string;
  readonly outputDir: string;
  readonly overwrite?: boolean | undefined;
}

export type AccessWriteOutcome =
  { ok: true; count: number; bytes: number } | { ok: false; error: CallToolResult };

interface PlannedFile {
  /** The path in the Client's terms (outputDir joined with the file name), used in errors. */
  readonly path: string;
  readonly content: () => string;
}

/**
 * Writes the Access Output_Set into `outputDir`, with the names the CLI uses: the file-level
 * report pair, then for each table both reports followed by the CSV. Every planned path is
 * checked, in write order, before anything is written; the first conflict is returned. Stops
 * at the first failed write. Never throws.
 */
export async function writeAccessOutputSet(
  deps: ServerDeps,
  exhumation: AccessExhumation,
  input: AccessWriteInput,
): Promise<AccessWriteOutcome> {
  const name = basename(input.path);
  const stem = name.slice(0, name.length - extname(name).length);
  const at = (suffix: string): string => join(input.outputDir, `${stem}.${suffix}`);

  const naming = slugifyTableNames(exhumation.fileReport.tables.map((table) => table.name));
  const database = exhumation.database;
  const tablePlans: PlannedFile[][] = [];
  if (database !== null) {
    for (let i = 0; i < exhumation.tableReports.length; i++) {
      const table = database.tables[i];
      const report = exhumation.tableReports[i];
      const entry = naming[i];
      if (table === undefined || report === undefined || entry === undefined) {
        return { ok: false, error: outputUnwritableError(at('report.json')) };
      }
      tablePlans.push([
        { path: at(`${entry.slug}.report.json`), content: () => JSON.stringify(report) },
        { path: at(`${entry.slug}.report.txt`), content: () => renderReportText(report) },
        { path: at(`${entry.slug}.csv`), content: () => tableToCsv(table) },
      ]);
    }
  }

  const fileOutput = renderAccessFileReportOutput(
    exhumation.fileReport,
    naming,
    naming.map((entry) => `${stem}.${entry.slug}.csv`),
  );
  const plan: PlannedFile[] = [
    { path: at('report.json'), content: () => fileOutput.json },
    { path: at('report.txt'), content: () => fileOutput.text },
    ...tablePlans.flat(),
  ];

  const located = resolveWithinRoot(deps.allowedRoot, input.outputDir);
  if (!located.ok) return { ok: false, error: pathFailureError(located.reason, input.outputDir) };
  const directoryFailure = await checkOutputDirectory(
    deps,
    input.outputDir,
    input.outputDir,
    input.outputDir,
  );
  if (directoryFailure !== undefined) return { ok: false, error: directoryFailure };

  const targets: string[] = [];
  for (const file of plan) {
    const inRoot = resolveWithinRoot(deps.allowedRoot, file.path);
    if (!inRoot.ok) return { ok: false, error: pathFailureError(inRoot.reason, file.path) };
    const checked = await checkExistingTarget(deps, input.overwrite, inRoot.realPath, file.path);
    if (!isTarget(checked)) return { ok: false, error: checked };
    targets.push(checked.writePath);
  }

  let count = 0;
  let bytes = 0;
  for (const [i, file] of plan.entries()) {
    const target = targets[i];
    if (target === undefined) return { ok: false, error: outputUnwritableError(file.path) };
    const data = utf8.encode(file.content());
    try {
      await deps.writeFile(target, data);
    } catch {
      return { ok: false, error: outputUnwritableError(file.path) };
    }
    count += 1;
    bytes += data.length;
  }
  return { ok: true, count, bytes };
}
