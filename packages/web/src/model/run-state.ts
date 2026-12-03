// Run lifecycle state machine (requirements 2.8, 2.9, 4.3, 4.4, 4.5). Pure and total.
// Contract: design.md, section "RunState". No React, no I/O, no worker access.
import type { DetectedFormat } from '../strings.js';
import type { WorkerResponse } from '../worker/handler.js';

/** The selection IntakeTray reports through onChange. */
export interface RunSelection {
  file: File | null;
  memoFile: File | null;
  format: DetectedFormat | null;
}

export type RunResult = Extract<WorkerResponse, { kind: 'result' }>;

export interface SelectingState {
  phase: 'selecting';
  file: File;
  memoFile: File | null;
  format: DetectedFormat | null;
}

export type RunState =
  | { phase: 'idle' }
  | SelectingState
  /** `selection` is the exact state before START; CANCEL returns it. */
  | { phase: 'running'; runId: number; file: File; selection: SelectingState }
  | { phase: 'done'; runId: number; file: File; result: RunResult }
  | { phase: 'failed'; runId: number; file: File; message: string };

export type RunEvent =
  | { type: 'SELECTED'; sel: RunSelection }
  | { type: 'START'; runId: number }
  | { type: 'RESULT'; runId: number; result: RunResult }
  | { type: 'FAILED'; runId: number; message: string }
  | { type: 'CANCEL' }
  | { type: 'START_OVER' };

export const initialRunState: RunState = { phase: 'idle' };

/**
 * Next state for an event. An event that does not apply to the current phase, or that
 * carries a run id other than the running one, returns the state unchanged.
 * The input state and event are never mutated.
 */
export function reduceRun(state: RunState, event: RunEvent): RunState {
  switch (event.type) {
    case 'SELECTED': {
      // The tray is disabled while running; a selection arriving then is ignored.
      if (state.phase === 'running') return state;
      const { file, memoFile, format } = event.sel;
      if (file === null) return initialRunState;
      return { phase: 'selecting', file, memoFile, format };
    }
    case 'START':
      if (state.phase !== 'selecting') return state;
      return { phase: 'running', runId: event.runId, file: state.file, selection: state };
    case 'RESULT':
      if (state.phase !== 'running' || state.runId !== event.runId) return state;
      return { phase: 'done', runId: state.runId, file: state.file, result: event.result };
    case 'FAILED':
      if (state.phase !== 'running' || state.runId !== event.runId) return state;
      return { phase: 'failed', runId: state.runId, file: state.file, message: event.message };
    case 'CANCEL':
      return state.phase === 'running' ? state.selection : state;
    case 'START_OVER':
      return initialRunState;
  }
}
