# Implementation Plan: CLI Fixes

## Overview

Fix summary-line path escaping and remove the double read of a DBF target in `packages/cli`. Tests are written before the code they cover. Existing CLI tests keep their assertions.

## Tasks

- [ ] 1. Fix summary-line path escaping
  - [~] 1.1 Write property tests for summary-line paths
    - Create `packages/cli/test/summary-path-escaping.property.test.ts` with a generator that composes control characters, CR and LF, lone surrogates, commas, `, `, double quotes, backslashes and unicode
    - Write the inverse parser for the DBF line and the Access line in the test file
    - **Property 1: Summary line is one printable line**
    - **Property 2: Path round trip**
    - **Property 3: Ordinary paths are unchanged**
    - Run at least 100 iterations per property
    - **Validates: Requirements 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 1.10, 1.11**
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 1.10, 1.11_

  - [~] 1.2 Implement path formatting in `packages/cli/src/messages.ts`
    - Import `escapeControlAndSurrogates` from `@exhumed/core`
    - Add the internal `formatPathToken` as specified in the design and use it in `formatSummaryLine` and `formatAccessSummaryLine`
    - Keep the separator, the cap of 10 and the omitted clause unchanged
    - Confirm the tests of 1.1 and `access-summary-line.property.test.ts` pass
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 1.10, 1.11_

- [ ] 2. Escape paths in usage errors and notes
  - [~] 2.1 Write tests for usage-error and note escaping
    - Create `packages/cli/test/usage-error-escaping.property.test.ts` with the property that `formatUsageError` yields exactly two lines with no control character for arbitrary Unicode input, and an unchanged result for printable ASCII input
    - **Property 4: Usage error framing and escaping**
    - **Validates: Requirements 2.1, 2.3**
    - Add example tests in the same file or a sibling file: a sidecar entry name containing a newline produces a one-line Memo_Note on stderr; an ASCII note is unchanged; the path passed to `FsAccess` is the raw path
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5_

  - [~] 2.2 Implement escaping in `formatUsageError` and the note output
    - In `messages.ts`, apply `escapeControlAndSurrogates` to `expected` and `found` before `stripTerminalPunctuation`
    - In `cli.ts`, escape each note before `io.stderr`
    - Do not alter paths passed to `FsAccess`
    - Confirm `usage-error-framing.test.ts`, `messages.property.test.ts` and `messages.banned.test.ts` pass unchanged
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5_

- [~] 3. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 4. Remove the double read of the target
  - [~] 4.1 Write the single-read test
    - Create `packages/cli/test/single-read.test.ts` with a counting `FsAccess` wrapper over an in-memory file system
    - Assert exactly one `readFile` call for the target on a DBF sample, with and without a memo sidecar, and on an Access sample
    - Assert no `readDir` call and no sidecar read for the Access sample
    - Assert the notes, stdout, exit code and written bytes equal those of an unwrapped run
    - Reference the existing memo lookup tests `locate-sidecar.test.ts`, `locate-failures.test.ts`, `locate.property.test.ts`, `locate-bytes.property.test.ts` and `cli-access.test.ts`; leave them unchanged
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6_

  - [~] 4.2 Split `locateInputs` in `packages/cli/src/locate.ts`
    - Add `readTarget(targetFile, fsAccess)` with the existing unreadable-file reason text
    - Add `locateMemo(targetFile, dbfBytes, fsAccess)` holding the existing sidecar lookup, notes and errors
    - Keep `locateInputs(targetFile, fsAccess, skipMemo)` as a wrapper over both, with the same results
    - _Requirements: 3.4, 3.5, 3.7_

  - [~] 4.3 Use the split in `packages/cli/src/cli.ts`
    - Call `readTarget` once, classify the bytes, and call `locateMemo` only on the DBF path
    - Remove both `locateInputs` calls from `runUnguarded`
    - Confirm the single-read test, `output-set-parity.samples.test.ts` and all existing CLI tests pass with unchanged assertions
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7_

- [~] 5. Final checkpoint - Run the full verification
  - Run vitest for `packages/core`, `packages/cli`, `packages/mcp` and `packages/web`
  - Run `tsc`, `eslint` and `prettier --check` for the workspace
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Every test task is required. No task is optional.
- Each task references requirements by number.
- Existing test assertions are not edited.
- This plan covers coding activities only.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "2.1", "4.1"] },
    { "id": 1, "tasks": ["1.2", "4.2"] },
    { "id": 2, "tasks": ["2.2", "4.3"] },
    { "id": 3, "tasks": ["3"] },
    { "id": 4, "tasks": ["5"] }
  ]
}
```
