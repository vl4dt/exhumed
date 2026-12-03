// Unit test: missing module Worker message (requirement 4.10).
// App detects only `typeof Worker === 'undefined'`; it does not probe `{ type: 'module' }`
// support, and design.md describes no such probe.
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { App } from '../../src/components/App.js';
import { strings } from '../../src/strings.js';

const hadWorker = Object.prototype.hasOwnProperty.call(globalThis, 'Worker');
const originalWorker: unknown = Reflect.get(globalThis, 'Worker');

function restoreWorker(): void {
  if (hadWorker) Reflect.set(globalThis, 'Worker', originalWorker);
  else Reflect.deleteProperty(globalThis, 'Worker');
}

beforeEach(() => {
  Reflect.deleteProperty(globalThis, 'Worker');
});

afterEach(() => {
  cleanup();
  restoreWorker();
});

describe('App without Worker support', () => {
  it('shows the unsupported message and renders no Start button', () => {
    expect(typeof Worker).toBe('undefined');
    render(<App />);
    expect(screen.getByRole('alert').textContent).toBe(strings.run.noWorkerSupport);
    expect(screen.queryByRole('button', { name: strings.intake.startButton })).toBeNull();
  });

  it('with a Worker constructor present, hides the message and shows a disabled Start', () => {
    const calls: unknown[][] = [];
    class StubWorker {
      constructor(...args: unknown[]) {
        calls.push(args);
      }
    }
    Reflect.set(globalThis, 'Worker', StubWorker);
    render(<App />);
    expect(screen.queryByText(strings.run.noWorkerSupport)).toBeNull();
    const start = screen.getByRole('button', { name: strings.intake.startButton });
    expect((start as HTMLButtonElement).disabled).toBe(true);
    expect(calls).toHaveLength(0);
  });
});
