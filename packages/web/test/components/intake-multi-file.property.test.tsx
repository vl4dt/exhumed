// Property 14 for the IntakeTray (Requirement 2.3).
//
// Contract (design.md, "IntakeTray contract"): IntakeTray is uncontrolled and takes an optional
// onChange(selection). The prior state is established by selecting the prior file through the
// Input_File control and waiting for its facts to be shown. "State unchanged" is therefore
// checked as: onChange does not fire after that point, and the rendered selected-file facts are
// the ones of the prior selection. The Input_File picker is found by the label
// strings.intake.pickButton; the drop target is the element carrying strings.intake.dropHint.
// The message sits in a role=status or role=alert region.
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { classifyInput } from '@exhumed/core';
import { IntakeTray } from '../../src/components/IntakeTray.js';
import { strings } from '../../src/strings.js';
import {
  arbMultiFileSelection,
  arbFileDescriptor,
  buildFile,
  fireFileChange,
  fireFileDrop,
  type FileDescriptor,
} from './arbitraries.js';

afterEach(cleanup);

const verbatim = { normalizer: (text: string): string => text };

type Attempt = 'change' | 'drop';

const arbPrior: fc.Arbitrary<FileDescriptor | null> = fc.option(arbFileDescriptor, {
  nil: null,
});

async function renderTray(prior: FileDescriptor | null) {
  const onChange = vi.fn();
  render(<IntakeTray onChange={onChange} />);
  const detected = prior === null ? null : classifyInput(prior.bytes);
  if (prior !== null && detected !== null) {
    fireFileChange(screen.getByLabelText(strings.a11y.intakeFile), [buildFile(prior)]);
    await waitFor(() => {
      expect(
        screen.queryByText(strings.intake.selectedFile(prior.name, prior.size, detected), verbatim),
      ).not.toBeNull();
    });
  }
  onChange.mockClear();
  return { onChange, detected };
}

describe('IntakeTray multi-file selection', () => {
  it('Property 14: Selecting more than one file for the Input_File slot changes nothing', async () => {
    // Feature: web-app, Property 14
    // Validates: Requirements 2.3
    await fc.assert(
      fc.asyncProperty(
        arbPrior,
        arbMultiFileSelection,
        fc.constantFrom<Attempt>('change', 'drop'),
        async (prior, selection, attempt) => {
          const { onChange, detected } = await renderTray(prior);
          const factsOf = (d: FileDescriptor): string =>
            strings.intake.selectedFile(d.name, d.size, classifyInput(d.bytes));
          const priorFacts =
            prior !== null && detected !== null
              ? strings.intake.selectedFile(prior.name, prior.size, detected)
              : null;

          expect(screen.queryByText(strings.intake.multipleFiles)).toBeNull();
          if (priorFacts !== null) expect(screen.queryByText(priorFacts, verbatim)).not.toBeNull();

          const files = selection.map(buildFile);
          if (attempt === 'change') {
            fireFileChange(screen.getByLabelText(strings.a11y.intakeFile), files);
          } else {
            fireFileDrop(screen.getByText(strings.intake.dropHint), files);
          }

          expect(onChange).not.toHaveBeenCalled();

          const message = screen.getByText(strings.intake.multipleFiles);
          expect(message.closest('[role="status"], [role="alert"]')).not.toBeNull();

          if (priorFacts !== null) {
            expect(screen.queryByText(priorFacts, verbatim)).not.toBeNull();
          }
          for (const d of selection) {
            const facts = factsOf(d);
            if (facts !== priorFacts) expect(screen.queryByText(facts, verbatim)).toBeNull();
          }
          if (prior === null) {
            expect(screen.queryByText(/^Selected: /)).toBeNull();
          }
          cleanup();
        },
      ),
      { numRuns: 100 },
    );
  });
});
