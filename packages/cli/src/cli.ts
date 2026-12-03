import { classifyInput, exhumeDbf } from '@exhumed/core';
import type { AccessExhumation } from '@exhumed/core';
import { fileURLToPath } from 'node:url';
import { resolveAccessOutcome } from './access-outcome.js';
import { computeAccessOutputPaths } from './access-outputs.js';
import { writeAccessOutputSet } from './access-write.js';
import { parseCliArgs } from './args.js';
import { dispatchExhumation } from './dispatch.js';
import { createNodeFsAccess } from './fs-access.js';
import type { FsAccess } from './fs-access.js';
import { locateInputs } from './locate.js';
import {
  formatAccessSummaryLine,
  formatSummaryLine,
  formatUsageError,
  USAGE_TEXT,
  versionText,
} from './messages.js';
import { resolveOutcome } from './outcome.js';
import { computeOutputPaths } from './outputs.js';
import { writeOutputSet } from './write.js';

export interface CliIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  /** Version string for `--version`. When absent, read from the package's package.json. */
  version?: string;
  /** File-system seam. Defaults to the Node implementation. */
  fs?: FsAccess;
}

const USAGE_ERROR_EXIT = resolveOutcome({ kind: 'usage-error' }).exitCode;

function readPackageVersion(fsAccess: FsAccess): string {
  const path = fileURLToPath(new URL('../package.json', import.meta.url));
  const bytes = fsAccess.readFile(path);
  if (!(bytes instanceof Uint8Array)) return 'unknown';
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    const version =
      typeof parsed === 'object' && parsed !== null
        ? (parsed as Record<string, unknown>)['version']
        : undefined;
    return typeof version === 'string' ? version : 'unknown';
  } catch {
    return 'unknown';
  }
}

function usageError(io: CliIo, message: string): number {
  io.stderr(`${message}\n`);
  return USAGE_ERROR_EXIT;
}

/** Runs the command. Returns the process exit code and never throws. */
export function run(argv: readonly string[], io: CliIo): number {
  try {
    return runUnguarded(argv, io);
  } catch (cause) {
    const found = cause instanceof Error ? cause.message : String(cause);
    return usageError(
      io,
      formatUsageError('the command to complete', `internal failure: ${found}`),
    );
  }
}

function runAccess(
  targetFile: string,
  options: { force: boolean; outDir: string | undefined },
  exhumation: AccessExhumation,
  io: CliIo,
  fsAccess: FsAccess,
): number {
  const tables = exhumation.fileReport.tables;
  const paths = computeAccessOutputPaths(
    targetFile,
    options.outDir,
    tables.map((t) => t.name),
  );
  const written = writeAccessOutputSet(
    paths,
    exhumation,
    { force: options.force, outDir: options.outDir },
    fsAccess,
  );
  if (!written.ok) {
    return usageError(io, formatUsageError('output files that can be written', written.reason));
  }

  const { outcome, exitCode } = resolveAccessOutcome(
    exhumation.fileReport,
    exhumation.tableReports,
  );
  const writtenPaths = [paths.fileReportJson, paths.fileReportText];
  for (const group of written.value.tables) {
    const entry = paths.tables[group.index];
    if (entry === undefined) continue;
    const byKind = { csv: entry.csv, reportJson: entry.reportJson, reportText: entry.reportText };
    for (const kind of group.written) writtenPaths.push(byKind[kind]);
  }
  io.stdout(`${formatAccessSummaryLine(outcome, written.value.tables.length, writtenPaths)}\n`);
  return exitCode;
}

function runUnguarded(argv: readonly string[], io: CliIo): number {
  const fsAccess = io.fs ?? createNodeFsAccess();

  const args = parseCliArgs(argv);
  if (!args.ok) {
    return usageError(io, formatUsageError('valid arguments', args.reason));
  }
  if ('mode' in args) {
    if (args.mode === 'help') {
      io.stdout(`${USAGE_TEXT}\n`);
    } else {
      io.stdout(`${versionText(io.version ?? readPackageVersion(fsAccess))}\n`);
    }
    return 0;
  }

  // Classify the target bytes before any memo lookup, so Access input never searches for a sidecar.
  const probe = locateInputs(args.targetFile, fsAccess, true);
  if (!probe.ok) {
    return usageError(io, formatUsageError('a readable input file', probe.reason));
  }

  if (classifyInput(probe.value.dbfBytes) === 'ACCESS') {
    const dispatched = dispatchExhumation(probe.value.dbfBytes, undefined);
    if (dispatched.format === 'ACCESS') {
      return runAccess(args.targetFile, args.options, dispatched.exhumation, io, fsAccess);
    }
  }

  const located = locateInputs(args.targetFile, fsAccess);
  if (!located.ok) {
    return usageError(io, formatUsageError('a readable input file', located.reason));
  }
  for (const note of located.value.notes) io.stderr(`${note}\n`);

  const paths = computeOutputPaths(args.targetFile, args.options.outDir);
  const exhumation =
    located.value.memoBytes === undefined
      ? exhumeDbf(located.value.dbfBytes)
      : exhumeDbf(located.value.dbfBytes, located.value.memoBytes);

  const written = writeOutputSet(
    paths,
    exhumation,
    { force: args.options.force, outDir: args.options.outDir },
    fsAccess,
  );
  if (!written.ok) {
    return usageError(io, formatUsageError('output files that can be written', written.reason));
  }

  const { outcome, exitCode } = resolveOutcome({ kind: 'exhumation', exhumation });
  const pathByKind = {
    csv: paths.csv,
    reportJson: paths.reportJson,
    reportText: paths.reportText,
  };
  io.stdout(
    `${formatSummaryLine(
      outcome,
      written.value.written.map((k) => pathByKind[k]),
    )}\n`,
  );
  return exitCode;
}
