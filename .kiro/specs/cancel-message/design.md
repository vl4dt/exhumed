# Cancel Message Bugfix Design

## Overview

After Cancel, the RunStatus live region shows `strings.run.selecting` because `reduceRun` returns the pre-START `selecting` state on CANCEL, and `runStatusText` maps that phase to the selecting string. Nothing records that the state was reached by cancelling. The fix adds an App-level "just cancelled" flag, set in `onCancel` and cleared on the next SELECTED, START, or START_OVER. `RunStatus` renders `strings.run.cancelled(name)` while the flag is set and the phase is `selecting`. The reducer is unchanged, so Property 17 (START then CANCEL returns exactly the pre-START state) stays valid without modification.

A reducer change was rejected. Adding a `cancelled` field to `SelectingState` would make the CANCEL result differ from the pre-START state, which breaks Property 17 in `test/run/cancel.property.test.tsx`.

## Glossary

- **Bug_Condition (C)**: The user activates Cancel while a run is in progress and the live region is then read.
- **Property (P)**: The live region reads `strings.run.cancelled(name)`, focus is on Start, and the selection is kept.
- **Preservation**: Live text for every other phase, focus behavior, and `reduceRun` behavior stay unchanged.
- **reduceRun**: The reducer in `packages/web/src/model/run-state.ts`.
- **cancelled flag**: A boolean in `App` state in `packages/web/src/components/App.tsx`. True from Cancel until the next SELECTED, START, or START_OVER.
- **runStatusText**: The function in `packages/web/src/components/RunStatus.tsx` that maps a phase to live region text.

## Bug Details

### Bug Condition

The bug manifests when Cancel is activated in the `running` phase. `reduceRun` returns the stored `selecting` state, and `runStatusText('selecting', name)` returns `strings.run.selecting`. No code path renders `strings.run.cancelled`.

**Formal Specification:**
```
FUNCTION isBugCondition(input)
  INPUT: input of type UserSequence
  OUTPUT: boolean

  RETURN input = [select(file), start, cancel]
         AND no selection change, start, or startOver after cancel
END FUNCTION
```

### Examples

- Select `SAMPLE.DBF`, Start, Cancel. Expected live text: "Run cancelled for SAMPLE.DBF. The selected files were kept." Actual: "File selected. The run has not started."
- Select `SAMPLE.DBF`, Start, Cancel, select another file. Expected: `strings.run.selecting`. This is not a bug case.
- Select `SAMPLE.DBF`, Start, Cancel, Start. Expected: `strings.run.started(name)`. This is not a bug case.
- Select a file and do not press Start. Expected: `strings.run.selecting`. This is not a bug case.

## Expected Behavior

### Preservation Requirements

**Unchanged Behaviors:**
- Live text for idle, selecting (no cancellation), running, done, and failed.
- Focus returns to Start after Cancel (web-app task 36.7), and does not move on load or selection.
- `reduceRun` output for every event sequence, including Property 17.
- Selected file and memo stay in the tray after Cancel.

**Scope:**
All inputs that do not end in an uninterrupted Cancel are unaffected, including:
- Selection without Start.
- Runs that complete or fail.
- Start over.

## Hypothesized Root Cause

1. **No record of cancellation**: CANCEL restores the pre-START state, which by design carries no trace of the run. This is the main cause.
2. **Unused string**: `strings.run.cancelled` was added with the other run strings, but `runStatusText` has no case that uses it, because `RunPhase` has no cancelled phase.

## Correctness Properties

Property 1: Bug Condition - Cancel announces the cancellation

_For any_ input where the bug condition holds (isBugCondition returns true), the fixed App SHALL show `strings.run.cancelled(name)` in the RunStatus live region, with `name` the selected file name, keep the selection, and return focus to Start.

**Validates: Requirements 2.1, 2.2**

Property 2: Preservation - Other phases and the reducer are unchanged

_For any_ input where the bug condition does NOT hold (isBugCondition returns false), the fixed App SHALL produce the same live region text and focus behavior as the original, and `reduceRun` SHALL return exactly the pre-START state for START then CANCEL.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4**

## Fix Implementation

### Changes Required

**File**: `packages/web/src/components/App.tsx`

**Function**: `App`, `onCancel`, `onSelect`, the Start handler, `onStartOver`

**Specific Changes**:
1. **Cancelled flag**: Add `const [cancelled, setCancelled] = useState(false)`. Call `setCancelled(true)` in `onCancel`.
2. **Clear points**: Call `setCancelled(false)` in `onSelect`, where START is dispatched, and in `onStartOver`.
3. **Pass to RunStatus**: Pass `cancelled` as a prop.

**File**: `packages/web/src/components/RunStatus.tsx`

**Specific Changes**:
4. **Text**: Add an optional `cancelled` argument to `runStatusText` and prop to `RunStatus`. When it is true and the phase is `selecting`, return `strings.run.cancelled(name)`. Other phases ignore it.

**File**: `packages/web/test/a11y/live-region-focus.test.tsx`

**Specific Changes**:
5. **Test update**: The "cancelled" test asserts `strings.run.selecting` after Cancel, which pins the bug. Change the assertion to `strings.run.cancelled(NAME)` and rename the test to say it announces the cancellation.

`reduceRun`, `run-state.ts`, and `strings.ts` are not edited.

## Testing Strategy

### Validation Approach

Surface the bug on unfixed code with an App-level test, then confirm the fix and preservation.

### Exploratory Bug Condition Checking

**Goal**: Show the live region reads the wrong string after Cancel on the unfixed code.

**Test Plan**: Render `App` with a fake client whose `run` returns an id and never responds. Select a file, click Start, click Cancel, and read the live region.

**Test Cases**:
1. **Cancel announces**: Live region equals `strings.run.cancelled(name)` (fails on unfixed code).
2. **Generated names**: The same check over generated safe file names (fails on unfixed code).

**Expected Counterexamples**:
- Live region equals `strings.run.selecting`.
- Cause: no cancelled indicator reaches `runStatusText`.

### Fix Checking

**Pseudocode:**
```
FOR ALL input WHERE isBugCondition(input) DO
  result := App_fixed(input)
  ASSERT liveText(result) = strings.run.cancelled(name)
         AND focus(result) = Start AND selectionKept(result)
END FOR
```

### Preservation Checking

**Pseudocode:**
```
FOR ALL input WHERE NOT isBugCondition(input) DO
  ASSERT liveText(App_original(input)) = liveText(App_fixed(input))
END FOR
```

**Test Plan**: Observe live text on unfixed code for select, Start, completion, failure, Start over, and cancel followed by select or Start. Assert the same text after the fix. Property 17 is run unchanged.

**Test Cases**:
1. **Phase text**: `run-status.test.tsx` expectations stay the same for every phase.
2. **Clearing**: After Cancel, a new selection shows `strings.run.selecting` and Start shows `strings.run.started(name)`.
3. **Reducer**: `test/run/cancel.property.test.tsx` passes unchanged.

### Unit Tests

- `runStatusText('selecting', name, undefined, true)` returns the cancelled string; other phases ignore the flag.
- Updated `live-region-focus.test.tsx` cancelled case.

### Property-Based Tests

- Cancel announces the cancellation naming the file, over generated file names.
- Cancel then SELECTED, START, or START_OVER leaves no cancellation text.
- Property 17 stays green.

### Integration Tests

- Select, Start, Cancel: live text, focus on Start, tray still shows the file.
- Cancel, then Start again: text becomes `strings.run.started(name)`.
