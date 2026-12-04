# Bugfix Requirements Document

## Introduction

In the web app, when the user presses Cancel during a run, the status line (the RunStatus live region) reads `strings.run.selecting` ("File selected. The run has not started."). The string `strings.run.cancelled(name)` ("Run cancelled for {name}. The selected files were kept.") exists in `packages/web/src/strings.ts` but is never rendered.

Web-app requirement 4.4 says Cancel terminates the worker, discards the run, and returns to the state before the run began with the selected files kept. Requirement 14.4 says that when a run is cancelled, the app announces the change in a live region. Focus returns to Start; web-app task 36.7 already covers that. The requirements do not say how long the cancellation message stays. This spec reads them as follows: the message stays until the next selection change, Start, or Start over, because those events start a different state and the cancellation is no longer the latest fact.

## Bug Analysis

### Current Behavior (Defect)

1.1 WHEN the user activates Cancel during a run THEN the system sets the live region text to `strings.run.selecting` and does not announce that the run was cancelled
1.2 WHEN the user activates Cancel during a run THEN the system never renders `strings.run.cancelled(name)`, so the live region does not name the file whose run was cancelled

### Expected Behavior (Correct)

2.1 WHEN the user activates Cancel during a run THEN the system SHALL set the live region text to `strings.run.cancelled(name)`, where `name` is the name of the selected file
2.2 WHEN the user activates Cancel during a run THEN the system SHALL keep the selected files, return keyboard focus to Start, and show the cancellation message until the next selection change, Start, or Start over

### Unchanged Behavior (Regression Prevention)

3.1 WHEN the phase is idle, selecting without a preceding cancellation, running, done, or failed THEN the system SHALL CONTINUE TO show the live region text for that phase unchanged
3.2 WHEN the user activates Cancel THEN the system SHALL CONTINUE TO terminate the worker, discard the run, and return keyboard focus to Start
3.3 WHEN a START event is followed by a CANCEL event THEN the run reducer SHALL CONTINUE TO return exactly the state from before START (Property 17)
3.4 WHEN the user selects a file, presses Start, or presses Start over after a cancellation THEN the system SHALL CONTINUE TO show the live region text for the resulting phase, with no cancellation message left over
