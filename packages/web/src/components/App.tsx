// Top-level state machine (requirements 2.8, 2.9, 4.3, 4.4, 4.5, 4.10). Owns the run
// state and the worker client. Contract: design.md, sections "App" and "RunState".
import { outputStem } from '@exhumed/core';
import { useReducer, useRef, useState } from 'react';
import { initialRunState, reduceRun } from '../model/run-state.js';
import type { RunSelection } from '../model/run-state.js';
import { sizeCheck } from '../model/size-check.js';
import { strings } from '../strings.js';
import { createWorkerClient } from '../worker/client.js';
import type { WorkerClient } from '../worker/client.js';
import type { WorkerResponse } from '../worker/handler.js';
import { IntakeTray } from './IntakeTray.js';
import { RunStatus } from './RunStatus.js';
import { SizeAdvisory } from './SizeAdvisory.js';

export interface AppProps {
  /** Test seam. Defaults to the real worker client. */
  createClient?: typeof createWorkerClient;
}

export function App({ createClient }: AppProps) {
  const [state, dispatch] = useReducer(reduceRun, initialRunState);
  const [trayKey, setTrayKey] = useState(0);
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const starting = useRef(false);

  const clientRef = useRef<WorkerClient | null>(null);
  function client(): WorkerClient {
    if (clientRef.current === null) {
      const factory = createClient ?? createWorkerClient;
      clientRef.current = factory((msg: WorkerResponse) => {
        // The reducer drops any message whose run id is not the running one (4.5).
        if (msg.kind === 'result') {
          dispatch({ type: 'RESULT', runId: msg.runId, result: msg });
        } else if (msg.kind === 'error') {
          dispatch({ type: 'FAILED', runId: msg.runId, message: msg.message });
        }
      });
    }
    return clientRef.current;
  }

  // 4.10: without Worker support there is no run. A supplied client is used as given.
  const noWorker = createClient === undefined && typeof Worker === 'undefined';

  const selecting = state.phase === 'selecting' ? state : null;
  const running = state.phase === 'running';
  const canStart =
    !noWorker && selecting !== null && !reading && sizeCheck(selecting.file.size) !== 'REFUSED';

  function onSelect(sel: RunSelection): void {
    setReadError(null);
    dispatch({ type: 'SELECTED', sel });
  }

  async function onStart(): Promise<void> {
    if (selecting === null || starting.current) return;
    const { file, memoFile, format } = selecting;
    starting.current = true;
    setReading(true);
    setReadError(null);
    let bytes: ArrayBuffer;
    let memoBytes: ArrayBuffer | null = null;
    let readName = file.name;
    try {
      bytes = await file.arrayBuffer();
      if (memoFile !== null && format === 'DBF') {
        readName = memoFile.name;
        memoBytes = await memoFile.arrayBuffer();
      }
    } catch {
      starting.current = false;
      setReading(false);
      setReadError(strings.errors.readFailed(readName));
      return;
    }
    const runId = client().run({ format, bytes, memoBytes, stem: outputStem(file.name) });
    starting.current = false;
    setReading(false);
    dispatch({ type: 'START', runId });
  }

  function onCancel(): void {
    client().cancel();
    dispatch({ type: 'CANCEL' });
  }

  function onStartOver(): void {
    // Terminate any run still in progress so no stale result can arrive.
    if (running) client().cancel();
    setReadError(null);
    setTrayKey((key) => key + 1);
    dispatch({ type: 'START_OVER' });
  }

  const file = state.phase === 'idle' ? null : state.file;
  return (
    <main>
      <IntakeTray key={trayKey} onChange={onSelect} disabled={running || noWorker} />
      {file === null ? null : <SizeAdvisory name={file.name} size={file.size} />}
      {noWorker ? <p role="alert">{strings.run.noWorkerSupport}</p> : null}
      {readError === null ? null : <p role="alert">{readError}</p>}
      <RunStatus
        phase={state.phase}
        {...(file === null ? {} : { fileName: file.name })}
        {...(state.phase === 'failed' ? { message: state.message } : {})}
        onCancel={onCancel}
      />
      {noWorker ? null : (
        <button type="button" className="btn" disabled={!canStart} onClick={() => void onStart()}>
          {strings.intake.startButton}
        </button>
      )}
      {state.phase === 'done' || state.phase === 'failed' ? (
        <button type="button" className="btn" onClick={onStartOver}>
          {strings.intake.startOverButton}
        </button>
      ) : null}
    </main>
  );
}
