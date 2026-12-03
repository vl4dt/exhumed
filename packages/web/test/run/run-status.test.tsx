// Unit test: RunStatus Cancel control and live-region text (requirements 4.3, 14.4).
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RunStatus, type RunPhase } from '../../src/components/RunStatus.js';
import { strings } from '../../src/strings.js';

afterEach(cleanup);

const NAME = 'LEDGER.DBF';
const expected: Record<RunPhase, string> = {
  idle: strings.run.idle,
  selecting: strings.run.selecting,
  running: strings.run.started(NAME),
  done: strings.run.completed(NAME),
  failed: strings.run.failed(NAME),
};

describe('RunStatus', () => {
  it.each(Object.keys(expected) as RunPhase[])(
    'phase %s: live region text matches strings; Cancel only while running',
    (phase) => {
      render(<RunStatus phase={phase} fileName={NAME} onCancel={() => undefined} />);
      const region = screen.getByRole('status');
      expect(region.getAttribute('aria-live')).toBe('polite');
      expect(region.textContent).toBe(expected[phase]);
      const cancel = screen.queryByRole('button', { name: strings.intake.cancelButton });
      expect(cancel !== null).toBe(phase === 'running');
    },
  );

  it('Cancel calls onCancel', () => {
    const onCancel = vi.fn();
    render(<RunStatus phase="running" fileName={NAME} onCancel={onCancel} />);
    fireEvent.click(screen.getByRole('button', { name: strings.intake.cancelButton }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('appends the failure message', () => {
    render(
      <RunStatus
        phase="failed"
        fileName={NAME}
        message="Header unreadable."
        onCancel={() => undefined}
      />,
    );
    expect(screen.getByRole('status').textContent).toBe(
      `${strings.run.failed(NAME)} Header unreadable.`,
    );
  });
});
