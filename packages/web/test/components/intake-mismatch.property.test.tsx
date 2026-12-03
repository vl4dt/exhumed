// Feature: web-app, Property 10: An extension/content mismatch is reported with both facts.
//
// Test-first for task 22.6. The import below fails until packages/web/src/components/IntakeTray.tsx
// exists.
//
// Assumptions where design.md leaves the component contract open (minimal reading):
//  - `IntakeTray` is rendered as `<IntakeTray />` with no required props. It reads the selected
//    file's leading bytes, classifies them from contents, and owns the selected file, the detected
//    format, and the mismatch note (the `selecting` RunState fields) itself.
//  - The file input is reachable by the label `strings.intake.pickButton`.
//  - The selected-file facts line is `strings.intake.selectedFile(name, size, format)`; it is
//    used as the signal that classification has finished.
//  - The extension is passed to `strings.format.mismatch` as written in the name, without the dot.
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import { IntakeTray } from '../../src/components/IntakeTray.js';
import { strings } from '../../src/strings.js';
import {
  arbAccessDescriptor,
  arbDbfDescriptor,
  arbMismatch,
  buildFile,
  fireFileChange,
} from './arbitraries.js';
import type { FileDescriptor, Format } from './arbitraries.js';

const NUM_RUNS = 100;

afterEach(cleanup);

// Names may hold runs of spaces; the default matcher collapses them in the DOM text only.
const verbatim = { normalizer: (text: string): string => text };

async function selectAndSettle(descriptor: FileDescriptor, detected: Format): Promise<void> {
  render(<IntakeTray />);
  fireFileChange(screen.getByLabelText(strings.a11y.intakeFile), [buildFile(descriptor)]);
  await screen.findByText(
    strings.intake.selectedFile(descriptor.name, descriptor.size, detected),
    verbatim,
  );
}

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot < 0 ? '' : name.slice(dot + 1);
}

describe('Property 10: extension/content mismatch note', () => {
  it('shows the exact mismatch note naming the extension and the detected format', async () => {
    /**
     * **Validates: Requirements 3.5**
     */
    await fc.assert(
      fc.asyncProperty(arbMismatch, async ({ descriptor, extension, detected }) => {
        try {
          await selectAndSettle(descriptor, detected);
          const note = strings.format.mismatch(extension, detected);
          const shown = await screen.findByText(note, verbatim);
          expect(shown.textContent).toBe(note);
          expect(note).toContain(extension);
          expect(note).toContain(detected === 'DBF' ? strings.format.dbf : strings.format.access);
        } finally {
          cleanup();
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });

  it('shows no mismatch note when the extension matches the contents or is neutral', async () => {
    /**
     * **Validates: Requirements 3.5**
     */
    const arbAgreeing = fc.oneof(
      arbDbfDescriptor.map((descriptor) => ({ descriptor, detected: 'DBF' as const })),
      arbAccessDescriptor.map((descriptor) => ({ descriptor, detected: 'ACCESS' as const })),
    );
    await fc.assert(
      fc.asyncProperty(arbAgreeing, async ({ descriptor, detected }) => {
        try {
          await selectAndSettle(descriptor, detected);
          const extension = extensionOf(descriptor.name);
          for (const format of ['DBF', 'ACCESS'] as const) {
            expect(
              screen.queryByText(strings.format.mismatch(extension, format), verbatim),
            ).toBeNull();
          }
        } finally {
          cleanup();
        }
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
