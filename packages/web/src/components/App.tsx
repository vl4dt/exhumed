// Top-level state machine (requirements 2.8, 2.9, 4.3, 4.4, 4.5, 4.10). Owns the run
// state and the worker client. Contract: design.md, sections "App" and "RunState".
import { outputStem } from '@exhumed/core';
import type { AccessFileReport } from '@exhumed/core';
import { useEffect, useId, useReducer, useRef, useState } from 'react';
import type { JSX, RefObject } from 'react';
import { describeThrown, thrownName } from '../model/describe-thrown.js';
import { printable } from '../model/printable.js';
import { initialRunState, reduceRun } from '../model/run-state.js';
import type { RunResult, RunSelection } from '../model/run-state.js';
import { sizeCheck } from '../model/size-check.js';
import type { TablePreview } from '../model/table-preview.js';
import { deriveVerdict } from '../model/verdict.js';
import { strings } from '../strings.js';
import type { Verdict } from '../strings.js';
import { createWorkerClient } from '../worker/client.js';
import type { WorkerClient } from '../worker/client.js';
import type { WorkerResponse } from '../worker/handler.js';
import { DownloadPanel } from './DownloadPanel.js';
import { ErrorDetail } from './ErrorDetail.js';
import { Footer } from './Footer.js';
import { IntakeTray } from './IntakeTray.js';
import { ReportView } from './ReportView.js';
import { RowPreview } from './RowPreview.js';
import { RunStatus } from './RunStatus.js';
import { SizeAdvisory } from './SizeAdvisory.js';
import { Stamp } from './Stamp.js';
import { TableList } from './TableList.js';

interface ResultViewProps {
  result: RunResult;
  stem: string;
  selectedIndex: number | null;
  preview: TablePreview | null;
  onSelectTable: (index: number) => void;
  headingRef: RefObject<HTMLHeadingElement | null>;
}

/** The done-phase view: stamp, reports, table list, preview, downloads. */
function ResultView({
  result,
  stem,
  selectedIndex,
  preview,
  onSelectTable,
  headingRef,
}: ResultViewProps): JSX.Element {
  const headingId = useId();
  const main = result.reports.file;
  let verdict: Verdict;
  let accessReport: AccessFileReport | null = null;
  if (main.schemaVersion === 1) {
    verdict = deriveVerdict({ format: 'DBF', report: main });
  } else {
    accessReport = main;
    verdict = deriveVerdict({
      format: 'ACCESS',
      fileReport: main,
      tableReports: result.reports.tables,
    });
  }
  const tableReport =
    accessReport !== null && selectedIndex !== null
      ? result.reports.tables[selectedIndex]
      : undefined;
  const tableName =
    accessReport !== null && selectedIndex !== null
      ? accessReport.tables[selectedIndex]?.name
      : undefined;
  // A table was produced when the run read one: an Access file with at least one table, or a
  // readable dBase file.
  const hasTable =
    main.outcome !== 'UNREADABLE' && (accessReport === null || accessReport.tables.length > 0);

  return (
    <section className="app-result" aria-labelledby={headingId}>
      <h2 id={headingId} ref={headingRef} tabIndex={-1} className="app-result__heading">
        {strings.a11y.resultHeading}
      </h2>
      <Stamp verdict={verdict} />
      <ReportView report={main} reveal />
      {accessReport === null ? null : (
        <TableList
          tables={accessReport.tables}
          naming={result.naming}
          selectedIndex={selectedIndex}
          onSelect={onSelectTable}
          stem={stem}
        />
      )}
      {tableReport === undefined ? null : <ReportView report={tableReport} />}
      {hasTable && preview !== null ? (
        <RowPreview preview={preview} {...(tableName === undefined ? {} : { tableName })} />
      ) : (
        <p>{strings.download.noTable}</p>
      )}
      {result.outputSet.ok ? (
        <DownloadPanel files={result.outputSet.files} stem={stem} />
      ) : (
        <p role="alert">
          {strings.errors.outputSetFailed(
            accessReport === null ? 0 : accessReport.tables.length,
            result.reports.tables.length,
          )}
        </p>
      )}
    </section>
  );
}

export interface AppProps {
  /** Test seam. Defaults to the real worker client. */
  createClient?: typeof createWorkerClient;
}

export function App({ createClient }: AppProps) {
  const [state, dispatch] = useReducer(reduceRun, initialRunState);
  const [trayKey, setTrayKey] = useState(0);
  const [reading, setReading] = useState(false);
  // True from Cancel until the next selection, Start, or Start over. The reducer keeps no trace of it.
  const [cancelled, setCancelled] = useState(false);
  const [readError, setReadError] = useState<{ text: string; detail: string } | null>(null);
  const starting = useRef(false);
  const [previewState, setPreviewState] = useState<{
    runId: number;
    preview: TablePreview;
  } | null>(null);
  const [tableSelection, setTableSelection] = useState<{ runId: number; index: number } | null>(
    null,
  );

  // 14.4: focus moves on a phase transition only. Never on initial load or during selection.
  const resultHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const failureRef = useRef<HTMLDivElement | null>(null);
  const startRef = useRef<HTMLButtonElement | null>(null);
  const previousPhase = useRef(state.phase);
  useEffect(() => {
    const before = previousPhase.current;
    previousPhase.current = state.phase;
    if (before === state.phase) return;
    if (state.phase === 'done') resultHeadingRef.current?.focus();
    else if (state.phase === 'failed') failureRef.current?.focus();
    else if (state.phase === 'selecting' && before === 'running') startRef.current?.focus();
  }, [state.phase]);

  const clientRef = useRef<WorkerClient | null>(null);
  function client(): WorkerClient {
    if (clientRef.current === null) {
      const factory = createClient ?? createWorkerClient;
      clientRef.current = factory((msg: WorkerResponse) => {
        // The reducer drops any message whose run id is not the running one (4.5).
        if (msg.kind === 'result') {
          dispatch({ type: 'RESULT', runId: msg.runId, result: msg });
        } else if (msg.kind === 'preview') {
          // Kept with its run id; a preview from another run is never shown.
          setPreviewState({ runId: msg.runId, preview: msg.preview });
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
    setCancelled(false);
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
    } catch (thrown) {
      starting.current = false;
      setReading(false);
      setReadError({
        text: strings.errors.readFailedWithReason(
          printable(readName),
          printable(strings.errors.readReason(thrownName(thrown))),
        ),
        detail: describeThrown(thrown),
      });
      return;
    }
    const runId = client().run({ format, bytes, memoBytes, stem: outputStem(file.name) });
    starting.current = false;
    setReading(false);
    setCancelled(false);
    dispatch({ type: 'START', runId });
  }

  function onCancel(): void {
    client().cancel();
    setCancelled(true);
    dispatch({ type: 'CANCEL' });
  }

  function onStartOver(): void {
    // Terminate any run still in progress so no stale result can arrive.
    if (running) client().cancel();
    setReadError(null);
    setCancelled(false);
    setTrayKey((key) => key + 1);
    dispatch({ type: 'START_OVER' });
  }

  const done = state.phase === 'done' ? state : null;
  // Selection and preview apply only to the run that produced them.
  const selectedIndex =
    done === null
      ? null
      : tableSelection !== null && tableSelection.runId === done.runId
        ? tableSelection.index
        : done.result.preview.tableIndex;
  const shownPreview =
    done === null
      ? null
      : previewState !== null && previewState.runId === done.runId
        ? previewState.preview
        : done.result.preview;

  function onSelectTable(index: number): void {
    if (done === null) return;
    setTableSelection({ runId: done.runId, index });
    client().requestPreview(index);
  }

  const file = state.phase === 'idle' ? null : state.file;
  return (
    <div className="app-shell">
      <header className="app-header">
        <h1 className="app-header__title">{strings.app.title}</h1>
        <p className="app-header__tagline">{strings.app.tagline}</p>
      </header>
      <main className="app-main">
        <IntakeTray key={trayKey} onChange={onSelect} disabled={running || noWorker} />
        {file === null ? null : <SizeAdvisory name={file.name} size={file.size} />}
        {noWorker ? <p role="alert">{strings.run.noWorkerSupport}</p> : null}
        {readError === null ? null : (
          <div role="alert">
            <p>{readError.text}</p>
            <ErrorDetail detail={readError.detail} />
          </div>
        )}
        <RunStatus
          phase={state.phase}
          {...(file === null ? {} : { fileName: file.name })}
          cancelled={cancelled}
          onCancel={onCancel}
        />
        {noWorker ? null : (
          <button
            type="button"
            className="btn btn--primary app-start"
            ref={startRef}
            disabled={!canStart}
            onClick={() => void onStart()}
          >
            {strings.intake.startButton}
          </button>
        )}
        {state.phase === 'done' ? (
          <ResultView
            result={state.result}
            stem={outputStem(state.file.name)}
            selectedIndex={selectedIndex}
            preview={shownPreview}
            onSelectTable={onSelectTable}
            headingRef={resultHeadingRef}
          />
        ) : null}
        {state.phase === 'failed' ? (
          <div ref={failureRef} role="alert" tabIndex={-1} className="app-failure">
            <p>{strings.errors.workerFailedFor(printable(state.file.name), state.file.size)}</p>
            <ErrorDetail detail={state.message} />
          </div>
        ) : null}
        {state.phase === 'done' || state.phase === 'failed' ? (
          <button type="button" className="btn app-start-over" onClick={onStartOver}>
            {strings.intake.startOverButton}
          </button>
        ) : null}
      </main>
      <Footer />
    </div>
  );
}
