# Implementation Plan

- [x] 1. Write bug condition exploration test
  - **Property 1: Bug Condition** - Exhume responses fit the 1 MiB response cap
  - **CRITICAL**: This test MUST FAIL on unfixed code - failure confirms the bug exists
  - **DO NOT attempt to fix the test or the code when it fails**
  - **NOTE**: This test encodes the expected behavior - it will validate the fix when it passes after implementation
  - **GOAL**: Surface counterexamples that demonstrate the bug exists
  - **Scoped PBT Approach**: The bug is deterministic for a given input, so the recorded seeds and the minimal counterexamples are replayed as fixed cases next to the generative properties
  - Move `arbScenario`, `exhumationOf`, `accessBytes`, `ROOT` and `FILE` from `packages/mcp/test/exhume-access-preview.property.test.ts` into `packages/mcp/test/access-preview-scenario.ts` without changing how values are generated; Property 14 imports them and keeps its assertions and `numRuns: 100`
  - Confirm the move kept generation identical: replaying seed 995824522 with path `0:19724:1` on unfixed code reproduces a Response_Size of 1,103,503 bytes
  - Let Property 14 read an optional run count from the environment variable `P14_NUM_RUNS`, default 100, for task 4
  - Create `packages/mcp/test/corpus/preview-size-bound.ts` with the recorded seeds -1853175839, -1442318398, -937205191, 2043759261 and 995824522 (path `0:19724:1`), each with the observed size from bugfix.md 1.1
  - Add to the same corpus file the minimal counterexamples fast-check reports for each seed on unfixed code, as small synthetic descriptors (table count, column types, row count, cell unit and repeat count, selector), plus the DBF case of 50 rows of `"\u0000".repeat(3400)` (1,114,758 bytes). No client data
  - Create `packages/mcp/test/response-size-bound.property.test.ts`, with Core replaced through the existing `vi.mock` seam, asserting Property 1 from design.md (Fix Checking pseudocode): Response_Size measured as `utf8.encode(JSON.stringify(result)).length` is at most 1,048,576, or the result is the `responseTooLarge` Tool_Error only when the zero-row or unpreviewed response exceeds the cap and no file was written; preview rows are a prefix, counts are truthful, notes state the reduced count
  - Cases in that file: (a) replay each recorded seed and path against `arbScenario` with the Property 14 bound assertion; (b) each minimal counterexample as an example test named after the quirk, for example "text block re-escapes NUL characters"; (c) a generative property for `handleExhumeAccess` with cells of NUL, `"`, `\` or lone surrogates sized so the preview lands near its budget; (d) the same for `handleExhume`; (e) reports with thousands of diagnostics on the preview path, the write path (`outputDir`, `outputPath`) and the unreadable path for both tools
  - The bug condition is `isBugCondition(X)`: the unfixed handler returns a non-error response whose Response_Size exceeds 1,048,576
  - Use a long test timeout; shrinking on unfixed code serializes near-1 MiB responses at every step
  - Assert on the Tool_Error by comparing with `responseTooLargeError(path)` once it exists; until then the assertion is that the response fits, which fails
  - Run test on UNFIXED code
  - **EXPECTED OUTCOME**: Test FAILS (this is correct - it proves the bug exists)
  - Document counterexamples found, with Response_Size, structuredContent size and text block size, in the corpus file comments
  - Mark task complete when test is written, run, and failure is documented
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7_

- [x] 2. Write preservation property tests (BEFORE implementing fix)
  - **Property 2: Preservation** - Responses within the cap are unchanged
  - **IMPORTANT**: Follow observation-first methodology
  - Create `packages/mcp/test/preview-budget-legacy.ts`, a test-only copy of the unfixed row-count rule: `buildTablePreview(table, maxRows, max(0, floor(LIMIT / 2) - byteLength(base) - 512)).includedRows`, with `base` built as each handler builds it
  - Observe on unfixed code: for ordinary Access scenarios and `arbDbfFixture` tables, the handler's `includedRows` equals the legacy count, and the response equals one rebuilt from that count with the current notes
  - Create `packages/mcp/test/response-size-preservation.property.test.ts` with generators restricted to inputs where `isBugCondition` is false (ordinary text, plain long text, `maxRows` values, selectors by name, index and omitted, memo sidecars)
  - Property: when the legacy count equals `min(requested, totalRows)`, the fixed response deep-equals the response rebuilt from the legacy count (outcome, report, naming, notes, preview, counts, text block)
  - Property: when the legacy count is smaller, `includedRows` is at least the legacy count, lies in the halving sequence, and the rows are a prefix of the table rows
  - Property: unpreviewed responses within the cap (write with `outputDir` or `outputPath`, unreadable file, Access file with no table) are unchanged, and the fake file system records the same writes
  - Assert on result shape and values only; no assertion on note wording beyond equality with the current output
  - Run tests on UNFIXED code
  - **EXPECTED OUTCOME**: Tests PASS (this confirms baseline behavior to preserve)
  - Mark task complete when tests are written, run, and passing on unfixed code
  - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8_

- [x] 3. Fix the exhume response size bound

  - [x] 3.1 Write unit tests for response measurement and the oversize error
    - Create `packages/mcp/test/response-size.test.ts`: `responseBytes` equals the UTF-8 length of `JSON.stringify` for results holding NUL, quotes, backslashes, lone surrogates and non-ASCII text; `previewRowCandidates` for 0, 1, 46 and 50
    - In `packages/mcp/test/errors-templates.test.ts`, change the enumerated template count from 11 to 12 and add `responseTooLargeError` to the builder-output list; the tone assertions stay as they are
    - Run on unfixed code; expect failure because the module and the template do not exist yet
    - _Requirements: 2.4, 2.7_

  - [x] 3.2 Add exact response measurement and the oversize error
    - Create `packages/mcp/src/response-size.ts` with `responseBytes`, `fitsResponseLimit` (against `DEFAULT_PREVIEW_BYTE_LIMIT`) and `previewRowCandidates`
    - In `packages/mcp/src/errors.ts`, add `ERROR_SUMMARIES.responseTooLarge` with the text from design.md and `responseTooLargeError(suppliedPath)` built with `toToolError`
    - No change to `packages/core`, `buildTablePreview`, the output schemas or `render_report`; no new dependency
    - Confirm the tests of 3.1 pass
    - _Bug_Condition: isBugCondition(X) from design: unfixed non-error response above 1,048,576 bytes_
    - _Expected_Behavior: Property 1 from design_
    - _Preservation: Preservation Requirements from design_
    - _Requirements: 2.4, 2.7, 3.4, 3.7, 3.8_

  - [x] 3.3 Fix `handleExhumeAccess` in `packages/mcp/src/tools/exhume-access.ts`
    - Remove the 512-byte reserve, the half-of-1 MiB budget and the local `byteLength`
    - Get `n0` from `buildTablePreview(table, MAX_PREVIEW_ROWS, Number.POSITIVE_INFINITY)`; for each `n` in `previewRowCandidates(n0)`, build the preview, a fresh notes array with `previewReduced` and `rowsOmitted` under their current conditions, and the result with `toResult`; return the first that fits
    - When no candidate fits, return `responseTooLargeError(input.path)`
    - Before `writeAccessOutputSet`, measure the response with `writtenFiles` counts set to `Number.MAX_SAFE_INTEGER`; if it does not fit, return the error without writing
    - Pass the unreadable and no-table responses through `fitsResponseLimit`
    - _Bug_Condition: isBugCondition(X) from design for tool = exhume_access_
    - _Expected_Behavior: Property 1 from design_
    - _Preservation: Preservation Requirements from design_
    - _Requirements: 2.1, 2.3, 2.4, 2.5, 2.6, 2.7, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6_

  - [x] 3.4 Fix `handleExhume` in `packages/mcp/src/tools/exhume.ts`
    - Apply the same measured loop; get `n0` from `buildTablePreview(exhumation.table, input.maxRows, Number.POSITIVE_INFINITY)` so `maxRows` clamping is unchanged; keep the `previewReduced` condition against the requested count
    - Before `deps.writeFile`, measure the response with `writtenFile.bytes` set to `Number.MAX_SAFE_INTEGER`; if it does not fit, return `responseTooLargeError(input.dbfPath)` without writing
    - Pass the `noFileWritten` and unreadable responses through `fitsResponseLimit`
    - _Bug_Condition: isBugCondition(X) from design for tool = exhume_dbf_
    - _Expected_Behavior: Property 1 from design_
    - _Preservation: Preservation Requirements from design_
    - _Requirements: 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6_

  - [x] 3.5 Write integration tests through the server transport
    - Create `packages/mcp/test/response-size-server.test.ts` using `createServer`, `Client` and `InMemoryTransport`, with Core replaced through `vi.mock`
    - Capture the JSON-RPC response the server sends for an escape-heavy Access preview and a DBF preview; assert `JSON.stringify(message.result)` has the same UTF-8 length as `responseBytes` of the handler result and is at most 1,048,576 bytes
    - For an oversized file report, assert the client receives the `responseTooLarge` Tool_Error and the fake file system records no writes
    - _Requirements: 2.1, 2.2, 2.4, 2.5, 2.7_

  - [x] 3.6 Verify bug condition exploration test now passes
    - **Property 1: Expected Behavior** - Exhume responses fit the 1 MiB response cap
    - **IMPORTANT**: Re-run the SAME test from task 1 - do NOT write a new test
    - The test from task 1 encodes the expected behavior
    - When this test passes, it confirms the expected behavior is satisfied
    - Run `npx vitest --run test/response-size-bound.property.test.ts` in `packages/mcp`, including the recorded seeds and minimal counterexamples
    - **EXPECTED OUTCOME**: Test PASSES (confirms bug is fixed)
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7_

  - [x] 3.7 Verify preservation tests still pass
    - **Property 2: Preservation** - Responses within the cap are unchanged
    - **IMPORTANT**: Re-run the SAME tests from task 2 - do NOT write new tests
    - Run `npx vitest --run test/response-size-preservation.property.test.ts` in `packages/mcp`
    - **EXPECTED OUTCOME**: Tests PASS (confirms no regressions)
    - Confirm all tests still pass after fix (no regressions)
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8_

- [x] 4. Verify Property 14 at a high run count
  - Run Property 14 once with `P14_NUM_RUNS=1000 npx vitest --run test/exhume-access-preview.property.test.ts` in `packages/mcp`; it must pass
  - Run the recorded-seed replays from task 1 in the same session; they must pass
  - Do not weaken any Property 14 assertion; if an assertion looks wrong, stop and ask
  - Record the run count, the seed fast-check printed and the duration in the task notes
  - Verification notes: Property 14 ran with `P14_NUM_RUNS=1000`: the predicate executed 1000 times (counter inside the predicate, requested 1000), fast-check seed 585705980, 1 test, exit 0, property duration 1894 ms, vitest duration 2.37s (log `packages/mcp/tmp/m4b-2.log`). The test now passes an explicit random seed to `fc.assert` with `verbose: 1` and logs `P14 executed=… requested=… seed=… duration_ms=…` once at the end. `numRuns()` reads the env var inside the test body, vitest workers inherit the environment, so the earlier 2.3 s run used the same plumbing. The replays in `test/response-size-bound.property.test.ts` passed 20 of 20 (exit 0, duration 4.36s; log `packages/mcp/tmp/m4-2.log`). No Property 14 assertion was changed.
  - _Requirements: 2.1, 2.3, 2.7_

- [x] 5. Checkpoint - Ensure all tests pass
  - Run `npm test -w @exhumed/core`, `npm test -w exhumed`, `npm test -w @exhumed/mcp` and `npm test -w @exhumed/web`
  - Run `npm run typecheck`, `npx eslint .` and `npx prettier --check .` from the repository root
  - Ensure all tests pass, ask the user if questions arise.
