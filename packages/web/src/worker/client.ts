// Main-thread side of the exhume worker. Constructs the Worker, posts messages, and listens.
// It never imports the parsers; only exhume.worker.ts does.
import { strings } from '../strings.js';
import type { WorkerRequest, WorkerResponse } from './handler.js';

export type InputFormat = 'DBF' | 'ACCESS';

export interface RunInput {
  format: InputFormat | null;
  bytes: ArrayBuffer;
  memoBytes: ArrayBuffer | null;
  stem: string;
}

export interface WorkerClient {
  /** Posts a run to the worker and returns its run id. */
  run(input: RunInput): number;
  /** Requests a table preview for the current run. */
  requestPreview(tableIndex: number): void;
  /** Terminates the worker. The next run constructs a fresh one. */
  cancel(): void;
}

export type WorkerFactory = () => Worker;

const WORKER_FAILED = strings.errors.workerFailed;
const MESSAGE_UNREADABLE = strings.errors.workerMessageUnreadable;
const POST_FAILED = strings.errors.workerPostFailed;

// Vite recognizes this exact form and emits a separate worker chunk under the same origin.
const defaultFactory: WorkerFactory = () =>
  new Worker(new URL('./exhume.worker.ts', import.meta.url), { type: 'module' });

/**
 * Technical detail for a worker error event: the fixed sentence, then the event's message,
 * file name and position. Shown only inside the closed detail element (requirement 17.7).
 */
function describeErrorEvent(event: unknown): string {
  try {
    if (typeof event !== 'object' || event === null) return WORKER_FAILED;
    const fields = event as Record<string, unknown>;
    const lines: string[] = [WORKER_FAILED];
    if (typeof fields.message === 'string' && fields.message !== '') lines.push(fields.message);
    if (typeof fields.filename === 'string' && fields.filename !== '') {
      const line = typeof fields.lineno === 'number' ? `:${String(fields.lineno)}` : '';
      const column = typeof fields.colno === 'number' ? `:${String(fields.colno)}` : '';
      lines.push(`${fields.filename}${line}${column}`);
    }
    return lines.join('\n');
  } catch {
    return WORKER_FAILED;
  }
}

export function createWorkerClient(
  onMessage: (msg: WorkerResponse) => void,
  factory: WorkerFactory = defaultFactory,
): WorkerClient {
  let worker: Worker | null = null;
  let runId = 0;

  // A response is delivered only while its run is current. Responses from an earlier
  // run, or from a worker that has since been terminated, are dropped here and are
  // ignored again by the App, which compares run ids itself (Requirement 4.5).
  function deliver(msg: WorkerResponse): void {
    if (msg.runId !== runId) return;
    onMessage(msg);
  }

  function fail(message: string): void {
    deliver({ kind: 'error', runId, message });
  }

  function ensureWorker(): Worker | null {
    if (worker !== null) return worker;
    try {
      const created = factory();
      created.onmessage = (event: MessageEvent<WorkerResponse>): void => {
        if (worker === created) deliver(event.data);
      };
      created.onerror = (event: ErrorEvent): void => {
        // Keep the failure inside the page; the event would otherwise reach window.onerror.
        if (typeof event.preventDefault === 'function') event.preventDefault();
        if (worker === created) fail(describeErrorEvent(event));
      };
      created.onmessageerror = (): void => {
        if (worker === created) fail(MESSAGE_UNREADABLE);
      };
      worker = created;
      return created;
    } catch {
      return null;
    }
  }

  function post(request: WorkerRequest, transfer: ArrayBuffer[]): void {
    const target = ensureWorker();
    if (target === null) {
      fail(WORKER_FAILED);
      return;
    }
    try {
      target.postMessage(request, transfer);
    } catch {
      fail(POST_FAILED);
    }
  }

  return {
    run(input) {
      runId += 1;
      const request: WorkerRequest = {
        kind: 'run',
        runId,
        format: input.format,
        bytes: input.bytes,
        memoBytes: input.memoBytes,
        stem: input.stem,
      };
      // Transfer, not copy. A buffer may appear in the list only once.
      const transfer: ArrayBuffer[] = [input.bytes];
      if (input.memoBytes !== null && input.memoBytes !== input.bytes) {
        transfer.push(input.memoBytes);
      }
      post(request, transfer);
      return runId;
    },
    requestPreview(tableIndex) {
      post({ kind: 'preview', runId, tableIndex }, []);
    },
    cancel() {
      // A terminated Worker cannot be reused. Advancing the run id makes any message
      // already queued for the cancelled run stale. The next run builds a new worker.
      runId += 1;
      const current = worker;
      worker = null;
      if (current !== null) {
        try {
          current.terminate();
        } catch {
          // Nothing further to release.
        }
      }
    },
  };
}
