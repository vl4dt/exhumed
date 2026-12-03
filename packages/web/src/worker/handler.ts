// Worker logic, free of Worker globals so it can run under test. The two parsers arrive
// through `deps` and are never imported here; only exhume.worker.ts imports them.
import { buildOutputSet, classifyInput, slugifyTableNames } from '@exhumed/core';
import type {
  AccessExhumation,
  AccessFileReport,
  CsvTable,
  Exhumation,
  OutputSetResult,
  Report,
  TableNamingEntry,
} from '@exhumed/core';
import { sliceTablePreview } from '../model/table-preview.js';
import type { TablePreview } from '../model/table-preview.js';

export type WorkerRequest =
  | {
      kind: 'run';
      runId: number;
      format: 'DBF' | 'ACCESS' | null;
      bytes: ArrayBuffer;
      memoBytes: ArrayBuffer | null;
      stem: string;
    }
  | { kind: 'preview'; runId: number; tableIndex: number };

export type WorkerResponse =
  | {
      kind: 'result';
      runId: number;
      format: 'DBF' | 'ACCESS';
      outputSet: OutputSetResult;
      reports: { file: Report | AccessFileReport; tables: Report[] };
      naming: TableNamingEntry[];
      preview: TablePreview;
    }
  | { kind: 'preview'; runId: number; preview: TablePreview }
  | { kind: 'error'; runId: number; message: string };

export interface ExhumeDeps {
  exhumeDbf(bytes: Uint8Array, memo?: Uint8Array): Exhumation;
  exhumeAccess(bytes: Uint8Array): AccessExhumation;
}

type LastRun =
  | { runId: number; format: 'DBF'; exhumation: Exhumation }
  | { runId: number; format: 'ACCESS'; exhumation: AccessExhumation };

const RUN_FAILED = 'The file could not be processed. No result was produced.';
const PREVIEW_UNAVAILABLE = 'No table is available for that preview request.';

const EMPTY_TABLE: CsvTable = { columns: [], rows: [] };

/** Copies each byte value so a clone carries only its own bytes, not the whole input buffer. */
function detach(preview: TablePreview): TablePreview {
  return {
    ...preview,
    rows: preview.rows.map((row) => ({
      deleted: row.deleted,
      values: row.values.map((v) => (v instanceof Uint8Array ? new Uint8Array(v) : v)),
    })),
  };
}

function tableCount(run: LastRun): number {
  if (run.format === 'DBF') return run.exhumation.ok ? 1 : 0;
  return run.exhumation.ok ? run.exhumation.database.tables.length : 0;
}

function previewOf(run: LastRun, tableIndex: number): TablePreview | null {
  if (!Number.isInteger(tableIndex) || tableIndex < 0 || tableIndex >= tableCount(run)) return null;
  if (run.format === 'DBF') {
    return run.exhumation.ok ? detach(sliceTablePreview(run.exhumation.table, null)) : null;
  }
  if (!run.exhumation.ok) return null;
  const table = run.exhumation.database.tables[tableIndex];
  return table === undefined ? null : detach(sliceTablePreview(table, tableIndex));
}

export function createHandler(deps: ExhumeDeps): (msg: WorkerRequest) => WorkerResponse {
  let last: LastRun | null = null;

  function run(msg: Extract<WorkerRequest, { kind: 'run' }>): WorkerResponse {
    // The request's format is a main-thread hint; classification of the bytes decides.
    const bytes = new Uint8Array(msg.bytes);
    const format = classifyInput(bytes);
    if (format === 'ACCESS') {
      // Memo bytes are ignored for Access.
      const exhumation = deps.exhumeAccess(bytes);
      last = { runId: msg.runId, format, exhumation };
      const outputSet = buildOutputSet(msg.stem, { format, exhumation });
      const naming = exhumation.ok
        ? slugifyTableNames(exhumation.database.tables.map((t) => t.name))
        : [];
      const first = exhumation.ok ? exhumation.database.tables[0] : undefined;
      const preview =
        first === undefined
          ? sliceTablePreview(EMPTY_TABLE, null)
          : detach(sliceTablePreview(first, 0));
      return {
        kind: 'result',
        runId: msg.runId,
        format,
        outputSet,
        reports: { file: exhumation.fileReport, tables: exhumation.tableReports },
        naming,
        preview,
      };
    }
    const exhumation =
      msg.memoBytes === null
        ? deps.exhumeDbf(bytes)
        : deps.exhumeDbf(bytes, new Uint8Array(msg.memoBytes));
    last = { runId: msg.runId, format, exhumation };
    const outputSet = buildOutputSet(msg.stem, { format, exhumation });
    const preview = exhumation.ok
      ? detach(sliceTablePreview(exhumation.table, null))
      : sliceTablePreview(EMPTY_TABLE, null);
    return {
      kind: 'result',
      runId: msg.runId,
      format,
      outputSet,
      reports: { file: exhumation.report, tables: [] },
      naming: [],
      preview,
    };
  }

  return (msg) => {
    try {
      if (msg.kind === 'run') return run(msg);
      const current = last;
      if (current === null || current.runId !== msg.runId) {
        return { kind: 'error', runId: msg.runId, message: PREVIEW_UNAVAILABLE };
      }
      const preview = previewOf(current, msg.tableIndex);
      return preview === null
        ? { kind: 'error', runId: msg.runId, message: PREVIEW_UNAVAILABLE }
        : { kind: 'preview', runId: msg.runId, preview };
    } catch {
      if (msg.kind === 'run') last = null;
      return { kind: 'error', runId: msg.runId, message: RUN_FAILED };
    }
  };
}
