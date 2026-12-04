// Run status (requirements 4.3, 14.4). Shows the run message, the Cancel control while a run
// is in progress, and a live region that is always mounted so each phase change is announced.
import { strings } from '../strings.js';
import './RunStatus.css';

export type RunPhase = 'idle' | 'selecting' | 'running' | 'done' | 'failed';

export interface RunStatusProps {
  phase: RunPhase;
  fileName?: string;
  /** Failure detail, shown after the failure line when present. */
  message?: string;
  /** True from Cancel until the next selection, Start, or Start over. Read only while selecting. */
  cancelled?: boolean;
  onCancel: () => void;
}

/** The live-region text for a phase. */
export function runStatusText(
  phase: RunPhase,
  fileName?: string,
  message?: string,
  cancelled?: boolean,
): string {
  const name = fileName === undefined || fileName === '' ? strings.run.unnamedFile : fileName;
  switch (phase) {
    case 'idle':
      return strings.run.idle;
    case 'selecting':
      return cancelled === true ? strings.run.cancelled(name) : strings.run.selecting;
    case 'running':
      return strings.run.started(name);
    case 'done':
      return strings.run.completed(name);
    case 'failed': {
      const line = strings.run.failed(name);
      return message === undefined || message === '' ? line : `${line} ${message}`;
    }
  }
}

export function RunStatus({ phase, fileName, message, cancelled, onCancel }: RunStatusProps) {
  return (
    <div className="run-status">
      <p className="run-status__text" role="status" aria-live="polite">
        {runStatusText(phase, fileName, message, cancelled)}
      </p>
      {phase === 'running' ? (
        <button type="button" className="btn run-status__cancel" onClick={onCancel}>
          {strings.intake.cancelButton}
        </button>
      ) : null}
    </div>
  );
}
