// Property 13: The memo field's presence follows classification alone.
// Validates: Requirements 2.5, 2.6.
//
// Test-first for src/components/IntakeTray.tsx (task 22.6). design.md does not fix the
// component's props, so this file takes the minimal reading and states it here:
//   - `IntakeTray` is a named export and renders with no required props.
//   - It owns the Input_File selection, reads the bytes of the selected file, and runs
//     `classifyInput` on them. The memo input appears only when the result is DBF.
//   - The inputs are found by the labels `strings.a11y.intakeFile` and
//     `strings.a11y.intakeMemo`. The selection is announced with `strings.intake.selectedFile`.
//   - For Access bytes the note `strings.intake.accessNoMemo` is shown in place of the field.
// If 22.6 receives its selection state through props instead, only `renderTray` below
// needs to change.
import { cleanup, render, waitFor } from '@testing-library/react';
import { classifyInput } from '@exhumed/core';
import fc from 'fast-check';
import { afterEach, describe, it } from 'vitest';
import { IntakeTray } from '../../src/components/IntakeTray.js';
import { strings } from '../../src/strings.js';
import {
  arbFileDescriptor,
  arbMismatch,
  buildFile,
  fireFileChange,
  type FileDescriptor,
} from './arbitraries.js';

const NUM_RUNS = 100;

afterEach(cleanup);

function renderTray() {
  return render(<IntakeTray />);
}

/** Selects the descriptor's file and waits until the tray has shown its classification. */
async function selectAndSettle(descriptor: FileDescriptor) {
  const view = renderTray();
  const format = classifyInput(descriptor.bytes);
  const input = view.getByLabelText(strings.a11y.intakeFile);
  fireFileChange(input, [buildFile(descriptor)]);
  const announced = strings.intake.selectedFile(descriptor.name, descriptor.size, format);
  await waitFor(() => {
    if (!(view.container.textContent ?? '').includes(announced)) {
      throw new Error('selection not yet announced');
    }
  });
  return { view, format };
}

function assertFollowsClassification(
  view: ReturnType<typeof renderTray>,
  format: 'DBF' | 'ACCESS',
): void {
  const memo = view.queryByLabelText(strings.a11y.intakeMemo);
  const note = (view.container.textContent ?? '').includes(strings.intake.accessNoMemo);
  if (format === 'DBF') {
    if (memo === null) throw new Error('memo input absent for DBF bytes');
    if (note) throw new Error('no-memo note shown for DBF bytes');
  } else {
    if (memo !== null) throw new Error('memo input present for Access bytes');
    if (!note) throw new Error('no-memo note missing for Access bytes');
  }
}

describe('Property 13: the memo field follows classification alone', () => {
  // Feature: web-app, Property 13: The memo field's presence follows classification alone
  it('shows the memo input iff the selected bytes classify as DBF, whatever the name', async () => {
    await fc.assert(
      fc.asyncProperty(arbFileDescriptor, async (descriptor) => {
        try {
          const { view, format } = await selectAndSettle(descriptor);
          assertFollowsClassification(view, format);
        } finally {
          cleanup();
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: web-app, Property 13: The memo field's presence follows classification alone
  it('ignores a misleading extension: .dbf over Access bytes, .mdb/.accdb over dBase bytes', async () => {
    await fc.assert(
      fc.asyncProperty(arbMismatch, async (mismatch) => {
        try {
          const { view, format } = await selectAndSettle(mismatch.descriptor);
          if (format !== mismatch.detected) throw new Error('generator and classifier disagree');
          assertFollowsClassification(view, mismatch.detected);
        } finally {
          cleanup();
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('shows no memo input when no file is selected', () => {
    const view = renderTray();
    if (view.queryByLabelText(strings.a11y.intakeMemo) !== null) {
      throw new Error('memo input present with no file selected');
    }
  });
});
