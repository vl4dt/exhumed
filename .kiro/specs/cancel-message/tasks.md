# Implementation Plan

- [x] 1. Write bug condition exploration test
  - **Property 1: Bug Condition** - Cancel announces the cancellation
  - **CRITICAL**: This test MUST FAIL on unfixed code - failure confirms the bug exists
  - **DO NOT attempt to fix the test or the code when it fails**
  - **GOAL**: Surface a counterexample showing the live region reads `strings.run.selecting` after Cancel
  - **Scoped PBT Approach**: Use `fast-check` with `vitest` over generated safe file names. Put the test in `packages/web/test/run/cancel-message.property.test.tsx`
  - Render `App` with a fake client whose `run` returns an id and never responds, and whose `cancel` is a no-op
  - Select a file, click Start, click Cancel, then assert the single `run-status__text` live region equals `strings.run.cancelled(name)`
  - Also assert focus is on Start and the tray still shows the selected file
  - Run test on UNFIXED code
  - **EXPECTED OUTCOME**: Test FAILS with live text `strings.run.selecting`
  - Document the counterexample found
  - _Requirements: 1.1, 1.2, 2.1, 2.2_

- [x] 2. Write preservation property tests (BEFORE implementing fix)
  - **Property 2: Preservation** - Other phases and the reducer are unchanged
  - **IMPORTANT**: Follow observation-first methodology
  - Observe on UNFIXED code: live text after select, after Start, after completion, after failure, and after Start over
  - Observe on UNFIXED code: after Cancel then a new selection the text is `strings.run.selecting`, and after Cancel then Start it is `strings.run.started(name)`
  - Write tests in `packages/web/test/run/cancel-preservation.property.test.tsx` asserting the observed text and that focus on Start after Cancel is unchanged
  - Do not edit `test/run/cancel.property.test.tsx`. Confirm Property 17 passes unchanged
  - Run tests on UNFIXED code
  - **EXPECTED OUTCOME**: Tests PASS (confirms baseline behavior to preserve)
  - _Requirements: 3.1, 3.2, 3.3, 3.4_

- [x] 3. Fix for missing cancellation message in the live region

  - [x] 3.1 Implement the fix
    - In `App.tsx`, add a `cancelled` boolean state, set it in `onCancel`, and clear it in `onSelect`, where START is dispatched, and in `onStartOver`
    - In `RunStatus.tsx`, add an optional `cancelled` argument to `runStatusText` and a prop to `RunStatus`. Return `strings.run.cancelled(name)` when it is true and the phase is `selecting`
    - Do not change `run-state.ts` or `strings.ts`
    - _Bug_Condition: isBugCondition(input) where input = select, start, cancel with no later change_
    - _Expected_Behavior: live text equals strings.run.cancelled(name), focus on Start, selection kept_
    - _Preservation: Other phase text, focus behavior, and reduceRun unchanged_
    - _Requirements: 2.1, 2.2, 3.1, 3.2, 3.3, 3.4_

  - [x] 3.2 Update the test that pins the old text
    - In `test/a11y/live-region-focus.test.tsx`, change the cancelled case to assert `strings.run.cancelled(NAME)` and rename it to say it announces the cancellation
    - Leave the selecting assertion in the first case as is
    - _Requirements: 2.1, 2.2_

  - [x] 3.3 Verify bug condition exploration test now passes
    - **Property 1: Expected Behavior** - Cancel announces the cancellation
    - **IMPORTANT**: Re-run the SAME test from task 1 - do NOT write a new test
    - **EXPECTED OUTCOME**: Test PASSES (confirms bug is fixed)
    - _Requirements: 2.1, 2.2_

  - [x] 3.4 Verify preservation tests still pass
    - **Property 2: Preservation** - Other phases and the reducer are unchanged
    - **IMPORTANT**: Re-run the SAME tests from task 2 - do NOT write new tests
    - Also run `test/run/cancel.property.test.tsx` and `test/run/run-status.test.tsx`
    - **EXPECTED OUTCOME**: Tests PASS (confirms no regressions)

- [x] 4. Checkpoint - Ensure all tests pass
  - Run the web tests, the web typecheck, eslint, and prettier
  - Ensure all tests pass, ask the user if questions arise.
