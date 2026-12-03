# Implementation Plan: access-surfaces

## Overview

Source of truth: `requirements.md` (Requirements 1-10, Glossary, Assumptions 1-8).
Architecture, module layout, signatures, and Properties 1-21: `design.md`.
Constraints: `.kiro/steering/` (`tech.md`, `testing.md`, `format-archaeology.md`,
`product.md`).

Scope: additive exports from `packages/core` (`classifyInput`, `slugifyTableNames`,
`renderAccessFileReportText`); new modules in `packages/cli` (dispatch, Access output
paths/writing/outcome, a wider summary line); a new `exhume_access` MCP tool, a widened
`render_report` input schema, and the matching zod schemas and error templates in
`packages/mcp`. Out of scope: any change to Access parsing, to `AccessDatabase`/
`AccessFileReport`/`Report`, or to existing `.dbf` behavior in either surface.

Per `testing.md`: the property test for a unit is written before or alongside its
first implementation, not after; a generator that builds valid data lives in each
package's `test/arbitraries.ts`; assertions use structured values (`Diagnostic.code`,
outcome enums, path lists), never message text; TypeScript `strict`, no `any`, no
`as any`, no `@ts-ignore`. Property tests are tagged `// Feature: access-surfaces,
Property N: <title>` immediately above the test, at a minimum of 100 iterations. All
tasks, including test tasks, are required (no `*` markers).

## Tasks

- [x] 1. Add `classifyInput` to `packages/core`
  - [x] 1.1 Write the property test for byte classification
    - Generate buffers of varying length (including < 19 bytes) and buffers built by
      placing the exact ASCII bytes of `"Standard Jet DB"` / `"Standard ACE DB"` at
      offset 0x04, plus arbitrary mutations of those bytes
    - **Property 5: Byte classification matches the Access engine-name field**
    - **Validates: Requirements 2.1, 2.4**
  - [x] 1.2 Implement `classifyInput` in `packages/core/src/classify.ts`
    - Reuse `ENGINE_NAME_OFFSET`/`ENGINE_NAME_LENGTH` from `src/access/header.ts`
    - _Requirements: 2.1, 2.4_
  - [x] 1.3 Export `classifyInput` and `InputFormat` from `packages/core/src/index.ts`
    - _Requirements: 2.1_

- [x] 2. Add `slugifyTableNames` to `packages/core`
  - [x] 2.1 Write property tests for slug shape and ordering
    - Generate table-name lists including empty strings, Unicode, control
      characters, emoji, and names over 128 characters
    - **Property 6: Table-name slugs preserve order, use safe characters, and are
      bounded**
    - **Validates: Requirements 3.2, 3.3, 3.4**
  - [x] 2.2 Write property tests for collision-freedom and manifest round-trip
    - Generate lists including duplicate names, names that sanitize to the same
      string, and names that sanitize to Windows reserved device names
    - **Property 7: Table-name slugs are collision-free and the manifest round-trips**
    - **Validates: Requirements 3.1, 3.5, 3.7**
  - [x] 2.3 Write the property test for determinism
    - **Property 8: Table-name slugging is deterministic**
    - **Validates: Requirements 3.6**
  - [x] 2.4 Implement `slugifyTableNames` in `packages/core/src/report/table-naming.ts`
    - Sanitize to `[A-Za-z0-9_-]`, truncate to 100 characters, reserved-device-name
      suffix, left-to-right index-suffix disambiguation
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7_
  - [x] 2.5 Export `slugifyTableNames` and `TableNamingEntry` from
        `packages/core/src/index.ts`
    - _Requirements: 3.1_

- [x] 3. Checkpoint — ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 4. Add `renderAccessFileReportText` to `packages/core`
  - [x] 4.1 Write the property test for determinism, statement-first, and section
        order
    - Build an `arbAccessFileReport` arbitrary in `packages/core/test/report/arbitraries.ts`
      (or a new sibling file), reusing existing hostile-text/diagnostic arbitraries
    - **Property 1: Access file report rendering is deterministic, ordered, and
      complete**
    - **Validates: Requirements 1.2, 1.3, 1.4, 1.8**
  - [x] 4.2 Write the property test for diagnostic explanations
    - **Property 2: Access report diagnostics render with their registered
      explanation**
    - **Validates: Requirements 1.5**
  - [x] 4.3 Write the property test for escaping and totality
    - Include malformed/unrelated non-`AccessFileReport` values in the input
      generator
    - **Property 3: Access report rendering escapes hostile text and never throws**
    - **Validates: Requirements 1.6, 1.7**
  - [x] 4.4 Write the property test for banned-term hygiene
    - **Property 4: Access report rendering carries no banned term outside copied
      text**
    - **Validates: Requirements 1.9**
  - [x] 4.5 Implement `renderAccessFileReportText` in
        `packages/core/src/report/render-access.ts`
    - Reuse `renderDiagnostics`, `escapeControlAndSurrogates`, `explanationFor`,
      and the defensive `rec`/`list`/`str`/`num`/`bool`/`orNone` helpers from
      `render.ts` (export the helpers needed, or re-export `renderDiagnostics`)
    - Sections in order: statement, outcome, SOURCE, ENCODING, TABLES, SKIPPED
      OBJECTS, DIAGNOSTICS
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9_
  - [x] 4.6 Export `renderAccessFileReportText` from `packages/core/src/index.ts`
    - _Requirements: 1.1_

- [x] 5. Checkpoint — ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 6. Implement Access dispatch in `packages/cli`
  - [x] 6.1 Build a synthetic `AccessExhumation` arbitrary in
        `packages/cli/test/arbitraries.ts`
    - Table count, table-name shapes (duplicates, hostile characters), file/table
      warning counts all vary; reuse `@exhumed/core` generic generators where
      possible
    - _Requirements: 4.1, 5.1, 5.2, 5.3_
  - [x] 6.2 Implement `dispatchExhumation` in `packages/cli/src/dispatch.ts`
    - Calls `classifyInput`, then `exhumeDbf` or `exhumeAccess`; never passes
      `memoBytes` to `exhumeAccess`
    - Add a `skipMemo` parameter to `locateInputs` (default `false`) so Access
      inputs never trigger a sidecar search
    - _Requirements: 2.1, 2.2, 2.3_
  - [x] 6.3 Write a unit test asserting Access inputs skip memo sidecar lookup
    - Use a fake `FsAccess` whose `readDir` throws if called for an Access input
    - _Requirements: 2.3_

- [x] 7. Implement Access output-path computation in `packages/cli`
  - [x] 7.1 Implement `computeAccessOutputPaths` in
        `packages/cli/src/access-outputs.ts`
    - File-level pair named `{stem}.report.json`/`.report.txt`; per-table files
      named `{stem}.{slug}.csv`/`.report.json`/`.report.txt` using
      `slugifyTableNames`
    - _Requirements: 3.1, 4.1_

- [x] 8. Implement the Access multi-file writer in `packages/cli`
  - [x] 8.1 Write the property test for write completeness
    - **Property 9: The CLI writes a complete per-table Output_Set named by slug**
    - **Validates: Requirements 4.1, 4.6**
  - [x] 8.2 Write the property test for the no-orphan-CSV rule
    - Simulate a write failure at a randomly chosen step of the write plan
    - **Property 10: A table's CSV is never written without both of its reports**
    - **Validates: Requirements 4.2**
  - [x] 8.3 Write the property test for all-or-nothing overwrite protection
    - **Property 11: Access Output_Set overwrite protection is all-or-nothing**
    - **Validates: Requirements 4.4**
  - [x] 8.4 Write the unit test for the UNREADABLE case
    - Asserts only the file-level pair is written and no table file appears
    - _Requirements: 4.3_
  - [x] 8.5 Implement `writeAccessOutputSet` in `packages/cli/src/access-write.ts`
    - Generalize `checkExisting` to an arbitrary path list; write the file-level
      pair, then each table's report pair and CSV as one atomic planned group
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.6_

- [x] 9. Checkpoint — ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 10. Implement the Access exit-code and summary-line logic in `packages/cli`
  - [x] 10.1 Write the property test for the exit-code lookup
    - **Property 12: The Access exit code reflects the worst outcome across file
      and tables**
    - **Validates: Requirements 5.1, 5.2, 5.3**
  - [x] 10.2 Implement `resolveAccessOutcome` in `packages/cli/src/access-outcome.ts`
    - _Requirements: 5.1, 5.2, 5.3, 5.4_
  - [x] 10.3 Write the property test for the capped summary line
    - **Property 13: The CLI's Access summary line caps printed paths at 10**
    - **Validates: Requirements 4.5**
  - [x] 10.4 Implement `formatAccessSummaryLine` in `packages/cli/src/messages.ts`
    - _Requirements: 4.5_
  - [x] 10.5 Write a unit test extending the existing usage-error short-circuit
        coverage to Access input
    - Asserts neither `exhumeAccess` nor `exhumeDbf` is called when argument parsing
      fails
    - _Requirements: 5.4_

- [x] 11. Wire Access dispatch, writing, and outcome into `packages/cli/src/cli.ts`
  - [x] 11.1 Branch `runUnguarded` on `dispatchExhumation`'s `format`
    - Access branch: compute paths, write the set, resolve the outcome, print the
      capped summary line; DBF branch unchanged
    - _Requirements: 2.1, 2.2, 2.3, 4.1, 4.2, 4.3, 4.4, 4.5, 5.1, 5.2, 5.3, 5.4_
  - [x] 11.2 Extend `packages/cli/test/access-samples.test.ts` to run the full CLI
        against every file in `samples/access/`
    - Assert written file counts match known table counts and asserted exit codes
      match the known-clean outcome for these intact published samples
    - _Requirements: 4.1, 4.2, 4.3, 5.1, 5.2, 5.3_
  - [x] 11.3 Update `packages/cli/src/messages.ts` usage text and `README.md`'s CLI
        section for Access input
    - _Requirements: 2.1, 2.2_

- [x] 12. Checkpoint — ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 13. Add Access zod schemas to `packages/mcp`
  - [x] 13.1 Write the property test for schema acceptance and output validation
    - Build an arbitrary mirroring `AccessFileReport`'s and `ExhumeAccessOutput`'s
      real shape in `packages/mcp/test/`
    - **Property 19: The Access zod schemas accept every validly shaped value**
    - **Validates: Requirements 8.1, 8.3**
  - [x] 13.2 Implement `AccessFileReportSchema`, `TableNamingEntrySchema`,
        `ExhumeAccessInputSchema`, `ExhumeAccessOutputSchema` in
        `packages/mcp/src/schemas.ts`
    - Mirror field order from Core's types
    - _Requirements: 8.1_
  - [x] 13.3 Add the compile-time `Identical`/`AssertEqual` check for
        `AccessFileReportSchema` against `AccessFileReport`
    - _Requirements: 8.2_
  - [x] 13.4 Widen `RenderInputSchema` to accept `Report` or `AccessFileReport`
    - _Requirements: 9.2_

- [x] 14. Add Access error templates to `packages/mcp`
  - [x] 14.1 Implement `tableNotFound`, `notAnAccessFile`, and any new
        output-target-check error summaries in `packages/mcp/src/errors.ts`
    - Fixed templates, interpolating only a Client-supplied path or selector value
    - _Requirements: 10.1_
  - [x] 14.2 Write a data-driven unit test extending the existing banned-term/lint
        checks to the new templates
    - Reuse `containsBannedTermOrPunctuation` over the new template strings
    - _Requirements: 10.1, 10.2_

- [x] 15. Checkpoint — ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 16. Implement the `exhume_access` preview path in `packages/mcp`
  - [~] 16.1 Write the property test for single-table, bounded preview
    - **Property 14: `exhume_access` previews exactly one table, bounded in size**
    - **Validates: Requirements 6.2, 6.3, 6.4**
  - [~] 16.2 Write the property test for unmatched selector rejection
    - Use an injected call-counting fake for the `exhumeAccess`-calling dependency
    - **Property 15: An unmatched table selector is rejected without a second parse
      call**
    - **Validates: Requirements 6.5**
  - [~] 16.3 Write a unit test for the default-first-table rule against real samples
    - Reuse fixtures from `samples/access/`
    - _Requirements: 6.2_
  - [~] 16.4 Write a unit test for the path-safety check reusing the existing
        `resolveRealPathWithinRoot` property coverage pattern
    - _Requirements: 6.1_
  - [~] 16.5 Write a unit test for the `notAnAccessFile` rejection on a `.dbf` input
    - _Requirements: 6.1_
  - [~] 16.6 Implement the no-`outputDir` branch of `handleExhumeAccess` in
        `packages/mcp/src/tools/exhume-access.ts`
    - Path resolution, classification, table selection (name, then index, then
      default to 0), preview construction via the existing `buildTablePreview`
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5_

- [~] 17. Checkpoint — ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 18. Implement the `exhume_access` `outputDir` write path in `packages/mcp`
  - [~] 18.1 Write the property test for Output_Set completeness via `outputDir`
    - **Property 16: `outputDir` writes the same Output_Set the CLI would, by the
      same names**
    - **Validates: Requirements 7.1**
  - [~] 18.2 Write the property test for symlink/overwrite checks running before
        any write
    - **Property 17: MCP Access output-target checks run for every planned file
      before any write**
    - **Validates: Requirements 7.2, 7.3, 7.4**
  - [~] 18.3 Write the property test for the success response shape
    - **Property 18: A successful `outputDir` exhumation reports counts, not a
      preview**
    - **Validates: Requirements 7.5**
  - [~] 18.4 Implement `writeAccessOutputSet` (async) in `packages/mcp/src/access-write.ts`
    - Generalize `checkOutputTarget` to a path list, checked fully before any write;
      reuse `slugifyTableNames` from `@exhumed/core` for filenames
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5_
  - [~] 18.5 Implement the `outputDir` branch of `handleExhumeAccess`
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5_

- [~] 19. Checkpoint — ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 20. Wire the `render_report` tool to render either report kind
  - [~] 20.1 Write the property test for `AccessFileReport` rendering parity
    - **Property 20: `render_report` renders an `AccessFileReport` identically to
      the direct function call**
    - **Validates: Requirements 9.1**
  - [~] 20.2 Write the property test for rejecting unrecognized input
    - **Property 21: `render_report` rejects values that are neither report shape,
      without rendering**
    - **Validates: Requirements 9.2**
  - [~] 20.3 Implement the schema-version branch in `packages/mcp/src/tools/render.ts`
    - _Requirements: 9.1, 9.2_

- [ ] 21. Register `exhume_access` and update `render_report` in `packages/mcp/src/server.ts`
  - [~] 21.1 Call `server.registerTool('exhume_access', ...)` with
        `ExhumeAccessInputSchema`/`ExhumeAccessOutputSchema`
    - _Requirements: 6.1, 7.1, 8.1, 8.3_
  - [~] 21.2 Update the existing `render_report` registration to the widened
        `RenderInputSchema`
    - _Requirements: 9.1, 9.2_
  - [~] 21.3 Write an in-process test over `InMemoryTransport` calling `exhume_access`
        and the widened `render_report`
    - Extend the existing single-call-pattern tests (`exhume-single-call.test.ts`,
      `server-tools.test.ts` style)
    - _Requirements: 6.1, 6.2, 9.1, 9.2_
  - [~] 21.4 Write a real-sample integration test,
        `packages/mcp/test/exhume-access-samples.test.ts`
    - Calls `handleExhumeAccess` against every file in `samples/access/`
    - _Requirements: 6.1, 6.2, 7.1_
  - [~] 21.5 Update `packages/mcp/test/stdio-smoke.test.ts` so `listTools()` asserts
        `exhume_access` is present alongside the existing two tools
    - _Requirements: 6.1_

- [~] 22. Checkpoint — ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 23. Update documentation
  - [~] 23.1 Add an Access usage section to `README.md` covering the CLI (multi-file
        Output_Set, exit codes) and the MCP server (`exhume_access`, `outputDir`,
        the widened `render_report`)
    - _Requirements: 4.1, 5.1, 6.1, 7.1, 9.1_

- [~] 24. Final checkpoint — full verification
  - Run each of the following from the repository root, redirecting combined
    stdout/stderr to a log file under a local, gitignored `./tmp/` directory and
    echoing each command's exit code immediately after it runs, so a failure in one
    command does not prevent the rest from running and every result is visible in
    one pass. Build core first so `packages/cli`/`packages/mcp` resolve
    `@exhumed/core`'s new exports.
    ```sh
    mkdir -p tmp
    npm run build -w @exhumed/core > tmp/build-core.log 2>&1; echo "build core: $?"
    npx vitest --run --root packages/core > tmp/vitest-core.log 2>&1; echo "vitest core: $?"
    npx vitest --run -c packages/core/vitest.browser.config.ts --root packages/core > tmp/vitest-core-browser.log 2>&1; echo "vitest core browser: $?"
    npx vitest --run --root packages/cli > tmp/vitest-cli.log 2>&1; echo "vitest cli: $?"
    npx vitest --run --root packages/mcp > tmp/vitest-mcp.log 2>&1; echo "vitest mcp: $?"
    npx tsc --noEmit -p packages/core/tsconfig.json > tmp/tsc-core.log 2>&1; echo "tsc core: $?"
    npx tsc --noEmit -p packages/cli/tsconfig.json > tmp/tsc-cli.log 2>&1; echo "tsc cli: $?"
    npx tsc --noEmit -p packages/mcp/tsconfig.json > tmp/tsc-mcp.log 2>&1; echo "tsc mcp: $?"
    npx eslint . > tmp/eslint.log 2>&1; echo "eslint: $?"
    npx prettier --check . > tmp/prettier.log 2>&1; echo "prettier: $?"
    ```
  - Ensure all commands succeed, ask the user if questions arise.

## Notes

- Property and unit test sub-tasks are required; property tests come first, per the
  workspace testing rule.
- `packages/cli` and `packages/mcp` never import each other; both import only
  `@exhumed/core` and their already-allowed dependencies (tech.md).
- Generators reuse `packages/core/test/report/arbitraries.ts` and existing
  per-package `test/arbitraries.ts`/fake dependency modules rather than duplicating
  fixture construction.
- Property tests run a minimum of 100 iterations each and carry a comment tag of the
  form `// Feature: access-surfaces, Property N: <title>`.
- Real-sample tests (`samples/access/`) live only in `packages/cli/test/` and
  `packages/mcp/test/`, never in `packages/core/test/`, because core tests must run
  with no `Buffer` and no `node:*` (testing.md).

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "2.1", "2.2", "2.3", "4.1", "4.2", "4.3", "4.4"] },
    { "id": 1, "tasks": ["1.2", "2.4"] },
    { "id": 2, "tasks": ["1.3", "2.5", "4.5"] },
    { "id": 3, "tasks": ["4.6"] },
    { "id": 4, "tasks": ["3"] },
    { "id": 5, "tasks": ["5"] },
    { "id": 6, "tasks": ["6.1"] },
    { "id": 7, "tasks": ["6.2"] },
    { "id": 8, "tasks": ["6.3", "7.1"] },
    { "id": 9, "tasks": ["8.1", "8.2", "8.3", "8.4"] },
    { "id": 10, "tasks": ["8.5"] },
    { "id": 11, "tasks": ["9"] },
    { "id": 12, "tasks": ["10.1", "10.3"] },
    { "id": 13, "tasks": ["10.2", "10.4", "10.5"] },
    { "id": 14, "tasks": ["11.1"] },
    { "id": 15, "tasks": ["11.2", "11.3"] },
    { "id": 16, "tasks": ["12"] },
    { "id": 17, "tasks": ["13.1"] },
    { "id": 18, "tasks": ["13.2"] },
    { "id": 19, "tasks": ["13.3", "13.4"] },
    { "id": 20, "tasks": ["14.1"] },
    { "id": 21, "tasks": ["14.2"] },
    { "id": 22, "tasks": ["15"] },
    { "id": 23, "tasks": ["16.1", "16.2", "16.3", "16.4", "16.5"] },
    { "id": 24, "tasks": ["16.6"] },
    { "id": 25, "tasks": ["17"] },
    { "id": 26, "tasks": ["18.1", "18.2", "18.3"] },
    { "id": 27, "tasks": ["18.4"] },
    { "id": 28, "tasks": ["18.5"] },
    { "id": 29, "tasks": ["19"] },
    { "id": 30, "tasks": ["20.1", "20.2"] },
    { "id": 31, "tasks": ["20.3"] },
    { "id": 32, "tasks": ["21.1", "21.2"] },
    { "id": 33, "tasks": ["21.3", "21.4", "21.5"] },
    { "id": 34, "tasks": ["22"] },
    { "id": 35, "tasks": ["23.1"] },
    { "id": 36, "tasks": ["24"] }
  ]
}
```
