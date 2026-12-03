// Property 12: Selecting a file reflects its name, size, and detected format exactly.
//
// Contract assumed for IntakeTray (task 22.6). The design (section "Components") leaves props
// and state ownership open, so this test takes the minimal reading:
//   - `import { IntakeTray } from '../../src/components/IntakeTray.js'` (named export).
//   - `<IntakeTray />` renders with no required props. Optional callback props may exist but
//     are not used here.
//   - IntakeTray classifies itself: on a change event it reads the first 19 bytes of the
//     selected File (Requirement 3.1), calls core's `classifyInput`, and renders
//     `strings.intake.selectedFile(file.name, file.size, format)` as the text of one element.
//   - The input file control is labelled `strings.a11y.intakeFile`.
// Expected values are computed here from the File's bytes and the strings.ts formatters,
// never from hand-written English. Fails until src/components/IntakeTray.tsx exists.
import { cleanup, render, screen } from '@testing-library/react';
import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';
import { classifyInput } from '@exhumed/core';
import { IntakeTray } from '../../src/components/IntakeTray.js';
import { formatSize, strings } from '../../src/strings.js';
import { arbFile, fireFileChange } from './arbitraries.js';

afterEach(cleanup);

/** Text is matched verbatim: file names may hold runs of spaces that the default normalizer folds. */
const verbatim = (text: string) => ({ exact: true, normalizer: (s: string) => s }) as const;

describe('IntakeTray file selection', () => {
  // Feature: web-app, Property 12: Selecting a file reflects its name, size, and detected format exactly
  // **Validates: Requirements 2.4**
  it('shows the exact name, size, and classifyInput format of the selected file', async () => {
    await fc.assert(
      fc.asyncProperty(arbFile, async (file) => {
        try {
          const bytes = new Uint8Array(await file.arrayBuffer());
          const format = classifyInput(bytes);
          const expected = strings.intake.selectedFile(file.name, file.size, format);
          // The size shown is the formatter's output for the exact byte count.
          expect(expected).toContain(formatSize(bytes.length));

          render(<IntakeTray />);
          fireFileChange(screen.getByLabelText(strings.a11y.intakeFile), [file]);

          const shown = await screen.findByText(expected, verbatim(expected));
          expect(shown.textContent).toBe(expected);
        } finally {
          cleanup();
        }
      }),
      { numRuns: 100 },
    );
  });
});
