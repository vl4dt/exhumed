# Implementation Plan: EOF marker warning and offset wording

## Overview

Tests that fail against the current parser come first (workspace testing rule: a bug fix starts with a failing test). The code, the explanation, and the parser change follow. The generators, the existing tests, and the golden files are then brought in line with the new warning. The text amendment of verification-report requirement 10.5 and its design repeats is already written, so no task edits it. Language: TypeScript.

The test sub-tasks are not marked optional, because the workspace testing rule requires a failing test first, a trigger test for every code, and an update of every test the change affects.

## Tasks

- [x] 1. Write the failing tests first
  - [x] 1.1 Write the property test for a removed marker
    - Create `packages/core/test/properties/eof-marker.test.ts` with `fast-check` and `vitest`, importing no `Buffer` and no `node:*`.
    - **Property 1: A removed marker is reported at its offset**
    - Use `arbValidFileWith({ eofMarker: true })` filtered to files with at least one column. Parse `file.dbf.slice(0, -1)`. Assert `ok: true`, exactly one `DBF_EOF_MARKER_MISSING` with `offset` equal to `file.dbf.length - 1` and non-empty `expected` and `found`, and rows equal to the rows of the full parse. Assert that the full parse has no such warning. Assert on `code`, never on `message`. Tag: `Feature: eof-marker-and-offset-wording, Property 1`.
    - Confirm the test fails against the current parser before continuing.
    - **Validates: Requirements 1.2, 1.3, 1.4, 1.5, 1.6, 1.9, 3.2, 3.4**
    - _Requirements: 3.2, 3.4_

  - [x] 1.2 Write the named quirk example
    - Create `packages/core/test/quirks/eof-marker-removed.test.ts`, named after the quirk: a one-record file whose only defect is a removed trailing `0x1A`. Follow `test/quirks/eof-marker-followed-by-junk.test.ts` for the helpers.
    - Assert the single code `DBF_EOF_MARKER_MISSING`, the absolute offset, and the returned row.
    - _Requirements: 3.6_

  - [x] 1.3 Write the code-trigger example
    - In `packages/core/test/codes/dbf-structure.test.ts`, add an example `DBF_EOF_MARKER_MISSING: input ends at the last whole record` using `covers(...)`, following `DBF_TRAILING_BYTES`.
    - Run `packages/core/test/codes.test.ts` afterward to confirm the every-code-has-a-trigger check passes once the code exists.
    - _Requirements: 3.5_

- [x] 2. Register and emit the new code
  - [x] 2.1 Register the code and its explanation
    - In `packages/core/src/codes.ts`, add `DBF_EOF_MARKER_MISSING: { severity: 'warning', buffer: 'dbf', requirement: 'R6.8' }` after `DBF_RECORD_TRUNCATED`. Do not rename or reuse any existing code.
    - In `packages/core/src/report/explanations.ts`, add the `DBF_EOF_MARKER_MISSING` entry with `meaning`, `effect`, and `action` as written in the design. Keep the tone dry, with no claim of correctness, no exclamation mark, and no banned term.
    - _Requirements: 1.1, 2.1, 2.2, 2.3, 2.4, 2.5_

  - [x] 2.2 Emit the warning from `checkRemainder`
    - In `packages/core/src/dbf/layout.ts`, replace `if (r <= 0) return [];` with a branch that returns one `makeDiag(src, 'DBF_EOF_MARKER_MISSING', p, <expected>, <found>)`. Keep the `headerTruncated` guard first. Do not emit the code when bytes remain.
    - Update the doc comment of `checkRemainder` to state the new rule.
    - Use no `throw`, no `Buffer`, no `node:*`.
    - _Requirements: 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 1.10_

- [x] 3. Bring the generators in line
  - [x] 3.1 Default generated valid files to carry the marker
    - In `packages/core/test/arbitraries.ts`, make the default for `eofMarker` `true` (an explicit `eofMarker: false` option stays). Keep `eofMarker: base.eofMarker && columns.length > 0`.
    - Compute `expected.warningCodes` as `DBF_NO_FIELDS` for a file with no columns, plus `DBF_EOF_MARKER_MISSING` when the spec has no marker. Confirm the order against the order in which the parser emits the codes, and update the doc comment on `warningCodes`.
    - Check `packages/core/test/writer/model.ts` and `packages/core/test/writer/specs.ts` for any other path that writes a file with no marker.
    - _Requirements: 4.1, 4.2, 4.3_

  - [x] 3.2 Update the generator tests and the round-trip property
    - In `packages/core/test/arbitraries.test.ts`, replace the coverage assertion that expects files with columns and no marker from the default arbitrary. Assert that the default arbitrary writes the marker for every file with columns, and that `arbValidFileWith({ eofMarker: false })` produces files with columns and no marker.
    - **Property 4: Round trip carries the expected warning codes**
    - Confirm `packages/core/test/properties/roundtrip.test.ts` passes unchanged and does not list the new code in `MISMATCH_CODES`. Do not weaken any assertion.
    - **Validates: Requirements 4.1, 4.2, 4.3, 4.4**
    - _Requirements: 4.4_

- [x] 4. Update the existing tests that the warning changes
  - [x] 4.1 Update the remainder property
    - In `packages/core/test/properties/remainder.test.ts`, add `DBF_EOF_MARKER_MISSING` to `REMAINDER_CODES`. For the `none` tail, require exactly one `DBF_EOF_MARKER_MISSING` at `p`. For the baseline file (no tail), require the same. For the `marker` and `partial` tails, assert that the new code is absent. Update the header comment of the file.
    - **Property 2: Remainder classification is exclusive**
    - **Validates: Requirements 1.2, 1.6, 1.7, 1.10, 3.3**
    - _Requirements: 1.7, 3.3_

  - [x] 4.2 Update the report-layer truncation property
    - In `packages/core/test/report/truncation.property.test.ts`, remove the `eofBytes` exclusion. The condition becomes `cut < file.dbf.length`, and the comment states that removing only the trailing marker is reported by `DBF_EOF_MARKER_MISSING`. Keep every other assertion.
    - **Property 3: Every cut that removes trailing bytes is reported**
    - **Validates: Requirements 1.8, 3.1**
    - _Requirements: 3.1_

  - [x] 4.3 Update the layout unit tests
    - In `packages/core/test/dbf/layout.test.ts`, change the `checkRemainder` cases that expect `[]` for `r = 0` to expect `DBF_EOF_MARKER_MISSING` at `p`. Keep the header-truncated case expecting `[]`. Keep the lone-marker case expecting `[]`. Update the property at about line 327 of that file that treats a lone marker and `r = 0` alike.
    - _Requirements: 1.2, 1.6, 1.8_

  - [x] 4.4 Add a report example for the explanation
    - In `packages/core/test/report/`, add an example in the file that covers `diagnosticSummary` that parses a file with the marker removed through `exhumeDbf`, and asserts that `diagnosticSummary` contains `DBF_EOF_MARKER_MISSING` with severity `warning`, count 1, and the registered explanation strings.
    - _Requirements: 2.6_

- [x] 5. Review and regenerate the golden files
  - [x] 5.1 Update the goldens deliberately
    - Run `npm run golden:update` in `packages/core`, then read the `git diff` of every file in `packages/core/test/golden/`.
    - For a golden input in `packages/core/test/golden/inputs.ts` that ends at Record_End and models a complete file, append `0x1A` in `inputs.ts` and state the reason in a comment. Otherwise keep the input and accept the new warning in the golden.
    - Confirm that every changed line follows from `DBF_EOF_MARKER_MISSING` (diagnostics, `diagnosticSummary`, counts, check totals, and the rendered text) and nothing else.
    - Run `npm run test:browser` in `packages/core` and confirm the browser goldens match.
    - _Requirements: 4.5, 4.6_

- [x] 6. Final checkpoint: full toolchain
  - Run each command below with output redirected to a log file, and echo the exit code, because the shell tool can swallow output. For example: `npx vitest --run > /tmp/vitest.log 2>&1; echo "exit $?"`.
  - Node and edge runtimes: `npm test` in `packages/core` (vitest, projects `node` and `edge`).
  - Browser golden tests: `npm run test:browser` in `packages/core`.
  - Types: `npx tsc --noEmit -p packages/core/tsconfig.json` (or `npm run typecheck` in `packages/core`) and the root `tsc` configuration.
  - Lint: `npx eslint .` from the repository root.
  - Format: `npx prettier --check .` from the repository root.
  - Read each log, fix failures without weakening a property, and ask the user if an invariant appears wrong.
  - Confirm `packages/core/src/report/build.ts` is unchanged and that `git diff` shows no `Buffer`, `node:*`, `any`, or `@ts-ignore` added.
  - _Requirements: 5.5, 5.6, 5.7, 6.1, 6.2, 6.3, 6.4, 6.5_

## Notes

- The amendment of verification-report requirement 10.5 (`requirements.md` line 205) and of design Property 12 and its note are already written. The tests for finite and non-finite offsets already exist in `test/report/diagnostics.property.test.ts`, `test/report/outcome.property.test.ts`, and `test/report/checks.property.test.ts`, so Property 5 needs no new test.
- The dbf-parser spec text (R6.8 "WHEN `r` is 0 THEN no diagnostic" and R7.2) is superseded by this change and should be amended separately.
- Wave order: tests that must fail first, then the implementation, then generators, then existing-test updates, then goldens, then the toolchain run.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2", "1.3"] },
    { "id": 1, "tasks": ["2.1"] },
    { "id": 2, "tasks": ["2.2"] },
    { "id": 3, "tasks": ["3.1"] },
    { "id": 4, "tasks": ["3.2", "4.1", "4.2", "4.3", "4.4"] },
    { "id": 5, "tasks": ["5.1"] },
    { "id": 6, "tasks": ["6"] }
  ]
}
```
