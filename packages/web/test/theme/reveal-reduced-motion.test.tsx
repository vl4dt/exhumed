// Example test: the reveal under prefers-reduced-motion: reduce (web-app, task 38.3).
// Design: reduced motion is handled by CSS only (design.md, motion.css reduce block); no
// JS-side matchMedia gating exists or is required. jsdom does not evaluate media queries in
// stylesheets, so this test checks (1) App puts `reveal` on the main report only, and
// (2) motion.css neutralises `.reveal` and `.stamp` inside the reduce block.
// Validates: Requirements 15.7, 15.9, 14.8
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { exhumeAccess, exhumeDbf } from '@exhumed/core';
import { App } from '../../src/components/App.js';
import { strings } from '../../src/strings.js';
import type { createWorkerClient, WorkerClient } from '../../src/worker/client.js';
import { createHandler } from '../../src/worker/handler.js';
import type { WorkerResponse } from '../../src/worker/handler.js';
import { buildFile, fireFileChange } from '../components/arbitraries.js';

afterEach(cleanup);

const here = dirname(fileURLToPath(import.meta.url));
const samplesDir = join(here, '..', '..', '..', '..', 'samples');
const css = readFileSync(join(here, '..', '..', 'src', 'theme', 'motion.css'), 'utf8');

function createClient(): typeof createWorkerClient {
  const handle = createHandler({ exhumeDbf, exhumeAccess });
  let deliver: (msg: WorkerResponse) => void = () => undefined;
  let runId = 0;
  const fake: WorkerClient = {
    run(input) {
      runId += 1;
      const response = handle({ kind: 'run', runId, ...input });
      queueMicrotask(() => deliver(response));
      return runId;
    },
    requestPreview(tableIndex: number) {
      const response = handle({ kind: 'preview', runId, tableIndex });
      queueMicrotask(() => deliver(response));
    },
    cancel: () => undefined,
  };
  return (onMessage) => {
    deliver = onMessage;
    return fake;
  };
}

/** The body of the first rule block of `selector` inside the reduce media block. */
function reducedRule(selector: string): string {
  const start = css.lastIndexOf('@media (prefers-reduced-motion: reduce)');
  expect(start).toBeGreaterThanOrEqual(0);
  const block = css.slice(start);
  const escaped = selector.replace('.', '\\.');
  const match = new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(block);
  expect(match).not.toBeNull();
  return match?.[1] ?? '';
}

describe('reveal under prefers-reduced-motion: reduce', () => {
  it('applies the reveal class to the main report only, leaving the CSS to neutralise it', async () => {
    render(<App createClient={createClient()} />);
    const file = buildFile({
      name: 'testV2007.accdb',
      bytes: new Uint8Array(
        readFileSync(join(samplesDir, 'access', 'jackcess', 'testV2007.accdb')),
      ),
    });
    fireFileChange(screen.getByLabelText(strings.a11y.intakeFile), [file]);
    const start = screen.getByRole<HTMLButtonElement>('button', {
      name: strings.intake.startButton,
    });
    await waitFor(() => expect(start.disabled).toBe(false));
    fireEvent.click(start);
    await screen.findByRole('button', { name: strings.intake.startOverButton });

    // The main report and the selected table's report are both shown for an Access file.
    const reports = document.querySelectorAll('.report-view');
    expect(reports).toHaveLength(2);
    expect(reports[0]?.classList.contains('reveal')).toBe(true);
    expect(reports[1]?.classList.contains('reveal')).toBe(false);
  });

  it('motion.css disables the reveal and the stamp inside the reduce media block', () => {
    const reveal = reducedRule('.reveal');
    expect(reveal).toMatch(/animation:\s*none\s*;/);
    expect(reveal).toMatch(/opacity:\s*1\s*;/);
    expect(reveal).toMatch(/clip-path:\s*none\s*;/);

    const stamp = reducedRule('.stamp');
    expect(stamp).toMatch(/animation:\s*none\s*;/);
    expect(stamp).toMatch(/opacity:\s*1\s*;/);
  });
});
