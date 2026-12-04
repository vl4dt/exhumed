import { exhumeDbf } from '@exhumed/core';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';

import { tableToCsv } from '../csv.js';
import type { ServerDeps } from '../deps.js';
import {
  outputUnwritableError,
  pathFailureError,
  responseTooLargeError,
  unreadableError,
} from '../errors.js';
import { findMemoSidecar } from '../memo-lookup.js';
import { checkOutputTarget, isTarget } from '../output-target.js';
import type { OutputTarget } from '../output-target.js';
import { resolveRealPathWithinRoot } from '../paths.js';
import { buildTablePreview, MAX_PREVIEW_ROWS } from '../preview.js';
import { fitsResponseLimit, previewRowCandidates } from '../response-size.js';
import type { ExhumeInput, ExhumeOutput } from '../schemas.js';

const utf8 = new TextEncoder();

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
    const checked = await checkOutputTarget(deps, input.overwrite, input.outputPath);
    if (!isTarget(checked)) return checked;
    target = checked;
  }

  const exhumation = exhumeDbf(dbfBytes, memo.bytes);
  const outcome = classify(exhumation.ok, exhumation.report.summary.warningCount);
  const notes = [...memo.notes];

  if (exhumation.ok && target === undefined) {
    // Each candidate is measured as the complete result; the first that fits is returned.
    const requested = Math.min(
      MAX_PREVIEW_ROWS,
      Math.max(0, Math.floor(input.maxRows ?? MAX_PREVIEW_ROWS)),
    );
    const first = buildTablePreview(exhumation.table, input.maxRows, Number.POSITIVE_INFINITY);
    for (const n of previewRowCandidates(first.includedRows)) {
      const preview = buildTablePreview(exhumation.table, n, Number.POSITIVE_INFINITY);
      const candidateNotes: string[] = [...notes];
      if (preview.includedRows < Math.min(requested, preview.totalRows)) {
        candidateNotes.push(NOTE_TEXTS.previewReduced(preview.includedRows));
      }
      if (preview.rowsOmitted) {
        candidateNotes.push(NOTE_TEXTS.rowsOmitted(preview.includedRows, preview.totalRows));
      }
      const result = toResult({
        outcome,
        report: exhumation.report,
        notes: candidateNotes,
        preview,
        writtenFile: null,
      });
      if (fitsResponseLimit(result)) return result;
    }
    return responseTooLargeError(input.dbfPath);
  }

  let writtenFile: ExhumeOutput['writtenFile'] = null;
  if (exhumation.ok && target !== undefined) {
    const data = utf8.encode(tableToCsv(exhumation.table));
    const path = input.outputPath ?? target.writePath;
    // Upper bound on the real response: the byte count is a non-negative safe integer.
    const bound = toResult({
      outcome,
      report: exhumation.report,
      notes,
      preview: null,
      writtenFile: { path, bytes: Number.MAX_SAFE_INTEGER },
    });
    if (!fitsResponseLimit(bound)) return responseTooLargeError(input.dbfPath);
    try {
      await deps.writeFile(target.writePath, data);
    } catch {
      return outputUnwritableError(path);
    }
    writtenFile = { path, bytes: data.length };
  } else if (target !== undefined) {
    notes.push(NOTE_TEXTS.noFileWritten);
  }

  const result = toResult({
    outcome,
    report: exhumation.report,
    notes,
    preview: null,
    writtenFile,
  });
  return fitsResponseLimit(result) ? result : responseTooLargeError(input.dbfPath);
}
