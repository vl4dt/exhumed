import { dirname } from 'node:path';

import { exhumeDbf } from '@exhumed/core';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';

import { tableToCsv } from '../csv.js';
import type { ServerDeps } from '../deps.js';
import {
  outputDirectoryMissingError,
  outputExistsError,
  outputIsSymlinkError,
  outputUnwritableError,
  pathFailureError,
  unreadableError,
} from '../errors.js';
import { findMemoSidecar } from '../memo-lookup.js';
import { resolveRealPathWithinRoot, resolveWithinRoot } from '../paths.js';
import { buildTablePreview, DEFAULT_PREVIEW_BYTE_LIMIT, MAX_PREVIEW_ROWS } from '../preview.js';
import type { ExhumeInput, ExhumeOutput } from '../schemas.js';

const utf8 = new TextEncoder();

function byteLength(value: unknown): number {
  return utf8.encode(JSON.stringify(value)).length;
}

type Outcome = ExhumeOutput['outcome'];

function classify(ok: boolean, warningCount: number): Outcome {
  if (!ok) return 'unreadable';
  return warningCount === 0 ? 'recovered_clean' : 'recovered_with_warnings';
}

/** Fixed-text notes. Dry tone; no exclamation marks. */
export const NOTE_TEXTS = Object.freeze({
  rowsOmitted: (included: number, total: number): string =>
    `The preview holds ${included} of ${total} rows. Supply outputPath to obtain the full table.`,
  previewReduced: (included: number): string =>
    `The preview was reduced to ${included} rows to fit the response size limit.`,
  sidecarOutsideRoot: (path: string): string =>
    `The memo sidecar ${path} resolves outside the directory the server was started in. It was not read. Memo values are null.`,
  sidecarNotFound: (path: string): string =>
    `The memo sidecar ${path} no longer exists. It was not read. Memo values are null.`,
  sidecarUnreadable: (path: string): string =>
    `The memo sidecar ${path} could not be read. Memo values are null.`,
  noFileWritten: 'No file was written because no table was recovered.',
});

function readFailureResult(deps: ServerDeps, path: string): Promise<CallToolResult | Uint8Array> {
  return deps.readFile(path).catch(() => unreadableError(path));
}

function isBytes(value: CallToolResult | Uint8Array): value is Uint8Array {
  return value instanceof Uint8Array;
}

interface MemoInput {
  readonly bytes: Uint8Array | undefined;
  readonly notes: string[];
}

async function loadMemo(
  deps: ServerDeps,
  input: ExhumeInput,
  dbfRealPath: string,
): Promise<MemoInput | CallToolResult> {
  if (input.memoPath !== undefined) {
    const resolved = await resolveRealPathWithinRoot(
      deps.allowedRoot,
      input.memoPath,
      deps.realpath,
    );
    if (!resolved.ok) return pathFailureError(resolved.reason, input.memoPath);
    const read = await readFailureResult(deps, resolved.realPath);
    if (!isBytes(read)) return unreadableError(input.memoPath);
    return { bytes: read, notes: [] };
  }

  const lookup = await findMemoSidecar(dbfRealPath, deps.readdir);
  const notes = [...lookup.warnings];
  if (lookup.path === null) return { bytes: undefined, notes };

  const resolved = await resolveRealPathWithinRoot(deps.allowedRoot, lookup.path, deps.realpath);
  if (!resolved.ok) {
    notes.push(
      resolved.reason === 'outside_root'
        ? NOTE_TEXTS.sidecarOutsideRoot(lookup.path)
        : resolved.reason === 'not_found'
          ? NOTE_TEXTS.sidecarNotFound(lookup.path)
          : NOTE_TEXTS.sidecarUnreadable(lookup.path),
    );
    return { bytes: undefined, notes };
  }
  const read = await readFailureResult(deps, resolved.realPath);
  if (!isBytes(read)) {
    notes.push(NOTE_TEXTS.sidecarUnreadable(lookup.path));
    return { bytes: undefined, notes };
  }
  return { bytes: read, notes };
}

interface OutputTarget {
  readonly writePath: string;
}

/**
 * Checks Output_Path before Core is called: location, parent directory, and
 * existence against `overwrite`. Creates nothing.
 */
async function checkOutputTarget(
  deps: ServerDeps,
  input: ExhumeInput,
  outputPath: string,
): Promise<OutputTarget | CallToolResult> {
  const located = resolveWithinRoot(deps.allowedRoot, outputPath);
  if (!located.ok) return pathFailureError(located.reason, outputPath);

  const parent = dirname(located.realPath);
  const parentResolved = await resolveRealPathWithinRoot(deps.allowedRoot, parent, deps.realpath);
  if (!parentResolved.ok) {
    if (parentResolved.reason === 'not_found') return outputDirectoryMissingError(parent);
    return pathFailureError(parentResolved.reason, outputPath);
  }
  let parentStat: Awaited<ReturnType<ServerDeps['stat']>>;
  try {
    parentStat = await deps.stat(parentResolved.realPath);
  } catch {
    return unreadableError(parent);
  }
  if (parentStat === null || !parentStat.isDirectory()) return outputDirectoryMissingError(parent);

  // `stat` follows links, so a link (dangling or not) at the final component
  // is checked first with `lstat`, whatever `overwrite` says.
  try {
    const link = await deps.lstat(located.realPath);
    if (link !== null && link.isSymbolicLink()) return outputIsSymlinkError(outputPath);
  } catch {
    return unreadableError(outputPath);
  }

  let existing: Awaited<ReturnType<ServerDeps['stat']>>;
  try {
    existing = await deps.stat(located.realPath);
  } catch {
    return unreadableError(outputPath);
  }
  if (existing === null) return { writePath: located.realPath };
  if (input.overwrite !== true) return outputExistsError(outputPath);

  const real = await resolveRealPathWithinRoot(deps.allowedRoot, located.realPath, deps.realpath);
  if (!real.ok) return pathFailureError(real.reason, outputPath);
  return { writePath: real.realPath };
}

function isTarget(value: OutputTarget | CallToolResult): value is OutputTarget {
  return 'writePath' in value;
}

function isMemoInput(value: MemoInput | CallToolResult): value is MemoInput {
  return 'notes' in value && 'bytes' in value;
}

function toResult(output: ExhumeOutput): CallToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(output) }],
    structuredContent: output,
  };
}

/**
 * Handles an `exhume_dbf` call. Callers register it wrapped in
 * `withErrorBoundary`. Calls Core's `exhumeDbf` exactly once, and not at all
 * when the call is rejected before Core is reached.
 */
export async function handleExhume(deps: ServerDeps, input: ExhumeInput): Promise<CallToolResult> {
  const dbfResolved = await resolveRealPathWithinRoot(
    deps.allowedRoot,
    input.dbfPath,
    deps.realpath,
  );
  if (!dbfResolved.ok) return pathFailureError(dbfResolved.reason, input.dbfPath);
  const dbfBytes = await readFailureResult(deps, dbfResolved.realPath);
  if (!isBytes(dbfBytes)) return unreadableError(input.dbfPath);

  const memo = await loadMemo(deps, input, dbfResolved.realPath);
  if (!isMemoInput(memo)) return memo;

  let target: OutputTarget | undefined;
  if (input.outputPath !== undefined) {
    const checked = await checkOutputTarget(deps, input, input.outputPath);
    if (!isTarget(checked)) return checked;
    target = checked;
  }

  const exhumation = exhumeDbf(dbfBytes, memo.bytes);
  const outcome = classify(exhumation.ok, exhumation.report.summary.warningCount);
  const notes = [...memo.notes];

  let preview: ExhumeOutput['preview'] = null;
  let writtenFile: ExhumeOutput['writtenFile'] = null;

  if (exhumation.ok && target === undefined) {
    // The result is serialized twice (text block and structured content), so
    // the preview gets half of the byte bound minus everything else.
    const reserve = 512;
    const base: ExhumeOutput = {
      outcome,
      report: exhumation.report,
      notes,
      preview: null,
      writtenFile: null,
    };
    const limit = Math.floor(DEFAULT_PREVIEW_BYTE_LIMIT / 2) - byteLength(base) - reserve;
    preview = buildTablePreview(exhumation.table, input.maxRows, Math.max(0, limit));
    const requested = Math.min(
      MAX_PREVIEW_ROWS,
      Math.max(0, Math.floor(input.maxRows ?? MAX_PREVIEW_ROWS)),
    );
    if (preview.includedRows < Math.min(requested, preview.totalRows)) {
      notes.push(NOTE_TEXTS.previewReduced(preview.includedRows));
    }
    if (preview.rowsOmitted) {
      notes.push(NOTE_TEXTS.rowsOmitted(preview.includedRows, preview.totalRows));
    }
  } else if (exhumation.ok && target !== undefined) {
    const data = utf8.encode(tableToCsv(exhumation.table));
    try {
      await deps.writeFile(target.writePath, data);
    } catch {
      return outputUnwritableError(input.outputPath ?? target.writePath);
    }
    writtenFile = { path: input.outputPath ?? target.writePath, bytes: data.length };
  } else if (target !== undefined) {
    notes.push(NOTE_TEXTS.noFileWritten);
  }

  return toResult({ outcome, report: exhumation.report, notes, preview, writtenFile });
}
