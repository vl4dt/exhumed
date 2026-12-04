# Implementation Plan: web-app

## Overview

Source of truth: `requirements.md` (Requirements 1-18, Glossary, Decisions,
Assumptions 1-7). Architecture, module layout, signatures, and Properties 1-42:
`design.md`. Constraints: `.kiro/steering/` (`tech.md`, `testing.md`,
`format-archaeology.md`, `product.md`).

Scope: move `tableToCsv`/`encodeRawToken`/`decodeRawToken` into `packages/core`;
add `outputStem`/`buildOutputSet` and an `explanationFor` export to `packages/core`;
refactor `packages/cli` to call them (no behavior change); create `packages/web` as
a new Vite + React + TypeScript workspace package with no server code, a Web Worker
for parsing, a zero-dependency ZIP writer, a records-office visual theme defined as
CSS custom properties, and the component/test suite the design describes. Out of
scope: any change to DBF/Access parsing, to `Report`/`AccessFileReport` schemas, to
the MCP server, or to `packages/mcp/src/csv.ts`.

Per `testing.md`: property tests are written before or alongside their first
implementation; a test-only writer builds valid files, and damaged/hostile files are
derived by mutating them; generators compose so shrinking works; assertions use
structured values (`Diagnostic.code`, enums, name lists), never message text;
TypeScript `strict`, no `any`, no `as any`, no `@ts-ignore`. Property tests are
tagged `// Feature: web-app, Property N: <title>` immediately above the test, at a
minimum of 100 iterations. All tasks, including test tasks, are required (no `*`
markers).

## Tasks

- [x] 1. Move the CSV writer into `packages/core`
  - [x] 1.1 Move `write-csv.ts` and `raw-token.ts` from `packages/cli/src/csv/` to
        `packages/core/src/csv/`, updating internal imports
    - No behavior change; `CsvTable`, `tableToCsv`, `encodeRawToken`,
      `decodeRawToken` keep their exact signatures
    - _Requirements: 6.1, 6.10_
  - [x] 1.2 Move the matching property tests from `packages/cli/test/csv/` to
        `packages/core/test/csv/`, updating imports to the moved source
    - Existing tests: raw-token round trip, RFC 4180 quoting round trip, write-csv
      property test; no new assertions needed, this is a regression guard for the move
    - _Requirements: 6.1, 6.10_
  - [x] 1.3 Export `CsvTable`, `tableToCsv`, `encodeRawToken`, `decodeRawToken` from
        `packages/core/src/index.ts`
    - _Requirements: 6.1_
  - [x] 1.4 Update `packages/cli/src/csv/write-csv.ts` call sites to import from
        `@exhumed/core` instead, then delete `packages/cli/src/csv/`
    - _Requirements: 6.1, 6.9_

- [x] 2. Add `explanationFor` export and `outputStem` to `packages/core`
  - [x] 2.1 Export `explanationFor` and `Explanation` from
        `packages/core/src/index.ts`
    - _Requirements: 6.8_
  - [x] 2.2 Write the property test for stem derivation
    - Generate file-name strings including names with no extension, names starting
      with `.`, and names with several dots
    - **Property 1: Stem derivation matches the CLI's rule**
    - **Validates: Requirements 5.2, 6.2**
  - [x] 2.3 Implement `outputStem` in `packages/core/src/output-set.ts`
    - Pure string arithmetic equivalent to `basename` with its final `extname`
      removed; no `node:path` import
    - _Requirements: 5.2, 6.2, 6.10_

- [x] 3. Checkpoint — ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 4. Build the `buildOutputSet` arbitraries
  - [x] 4.1 Add `packages/core/test/output-set/arbitraries.ts` building real
        `Exhumation`/`AccessExhumation` values
    - Compose the existing `test/writer/` and `test/access-writer/` valid-file
      builders with `parseDbf`/`exhumeDbf`/`exhumeAccess`, varying table/column
      counts, table-name collisions, and warning-producing mutations
    - _Requirements: 5.1, 5.3, 6.3, 6.4, 6.5, 6.6, 6.7_
  - [x] 4.2 Add hostile/malformed `Exhumation`-shaped value generators extending
        `test/report/arbitraries.ts`'s hostile-value patterns
    - Used by the totality property (4.6) and the mismatch property (5.1)
    - _Requirements: 6.3, 6.10_

- [x] 5. Implement `buildOutputSet`
  - [x] 5.1 Write the property test for name/order parity with the CLI's naming
    - Compare against a reference computation restating
      `computeOutputPaths`/`computeAccessOutputPaths`'s naming rule inline in the
      test (the test may not import `packages/cli`)
    - **Property 2: `buildOutputSet` names match the CLI's naming rule**
    - **Validates: Requirements 5.1, 5.7, 6.4**
  - [x] 5.2 Write the property test for content equality with the underlying functions
    - **Property 3: `buildOutputSet` content equals direct calls to the underlying
      functions**
    - **Validates: Requirements 6.5, 6.6**
  - [x] 5.3 Write the property test for the table/report-count mismatch and the
        no-CSV-on-failure rule
    - **Property 5: A table/report-count mismatch fails closed; otherwise
      `buildOutputSet` succeeds**
    - **Validates: Requirements 6.3, 6.7**
  - [x] 5.4 Write the property test for totality and non-mutation
    - **Property 6: `outputStem` and `buildOutputSet` are total and non-mutating**
    - **Validates: Requirements 6.10**
  - [x] 5.5 Implement `OutputFile`, `OutputFileKind`, `OutputSetInput`,
        `OutputSetResult`, and `buildOutputSet` in `packages/core/src/output-set.ts`
    - dBase branch from `write.ts`'s existing plan; Access branch from
      `access-write.ts`'s existing plan, using `slugifyTableNames` and
      `renderAccessFileReportOutput`
    - _Requirements: 5.1, 5.7, 6.3, 6.4, 6.5, 6.6, 6.7, 6.10_
  - [x] 5.6 Export `buildOutputSet`, `OutputFile`, `OutputFileKind`,
        `OutputSetInput`, `OutputSetResult` from `packages/core/src/index.ts`
    - _Requirements: 6.3_

- [x] 6. Checkpoint — ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 7. Refactor `packages/cli` to call `buildOutputSet`
  - [x] 7.1 Update `packages/cli/src/write.ts` to build its plan from
        `buildOutputSet`'s dBase branch instead of its own inline `JSON.stringify`/
        `renderReportText`/`tableToCsv` calls
    - _Requirements: 6.9_
  - [x] 7.2 Update `packages/cli/src/access-write.ts` to build its plan from
        `buildOutputSet`'s Access branch
    - _Requirements: 6.9_
  - [x] 7.3 Run the existing CLI test suite unmodified and fix any regression
        introduced by the refactor
    - `write-report-json.property.test.ts`, `write-report-text.property.test.ts`,
      `write-fileset.property.test.ts`, `access-write-completeness.property.test.ts`,
      `access-write-no-orphan.property.test.ts`, and siblings must keep passing
      with no changed assertions
    - _Requirements: 6.9_

- [x] 8. Write the Core/CLI byte-parity integration test
  - [x] 8.1 Add `packages/cli/test/output-set-parity.samples.test.ts` (Node-only; excluded
        from the no-`Buffer`/no-`node:*` core rule the same way
        `access-samples.test.ts` is excluded for `cli`)
    - Runs `buildOutputSet` and, separately, the real CLI `run()` against every file
      in `samples/dbf/` and `samples/access/`, asserting byte-for-byte equality by
      matching file name
    - **Property 4: The web Output_Set is byte-for-byte identical to the CLI's
      Output_Set**
    - **Validates: Requirements 5.3, 6.9**

- [x] 9. Checkpoint — ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 10. Scaffold the `packages/web` workspace package
  - [x] 10.1 Add `packages/web/package.json` (name `@exhumed/web`, private, `type:
        module`, dependencies `@exhumed/core`, `react`, `react-dom`), add it to the
        root `package.json` workspaces array
    - _Requirements: 18.3_
  - [x] 10.2 Add `packages/web/tsconfig.json` and `tsconfig.build.json` extending
        `tsconfig.base.json`, with `strict: true`, DOM lib, and no `node` types
    - _Requirements: 18.2_
  - [x] 10.3 Add `packages/web/vite.config.ts` (`base: './'`, React plugin, module
        Worker format) and `index.html` with the CSP `<meta>` tag
    - _Requirements: 1.1, 1.2, 1.3, 18.5, 18.6_
  - [x] 10.4 Add `packages/web/src/index.tsx` mounting `<App />` into `#root`
    - _Requirements: 1.1_
  - [x] 10.5 Extend `eslint.config.js` with a `packages/web/src/**/*.ts(x)` block
        restricting imports to `node:*`-free, `@exhumed/core`/`react`/`react-dom`/
        relative paths, mirroring the existing `cli`/`mcp` blocks
    - _Requirements: 18.1_

- [x] 11. Write the CSP and no-network static tests
  - [x] 11.1 Write `packages/web/test/static/csp.test.ts`
    - Builds the app (or reads a committed `index.html` template, whichever the
      design's build step supports) and asserts the exact CSP directive string and
      the absence of `unsafe-inline`/`unsafe-eval`/`*`/`http:`/`https:`
    - _Requirements: 1.2, 1.3_
  - [x] 11.2 Write `packages/web/test/static/no-network-apis.test.ts`
    - Scans `packages/web/src/**/*.ts(x)` source text for
      `fetch`/`XMLHttpRequest`/`WebSocket`/`EventSource`/`sendBeacon` identifiers
    - _Requirements: 1.4, 1.5_
  - [x] 11.3 Write `packages/web/test/static/imports.static.test.ts`
    - Every file outside `src/worker/exhume.worker.ts` imports only
      `@exhumed/core`/`react`/`react-dom`/relative/local-asset; only that one file
      imports `exhumeDbf`/`exhumeAccess`
    - _Requirements: 18.1_
  - [x] 11.4 Write `packages/web/test/static/deps.static.test.ts`
    - `packages/web/package.json` dependencies equal exactly `@exhumed/core`,
      `react`, `react-dom`; `packages/core/package.json` dependencies remain `{}`
    - _Requirements: 18.3, 18.4_

- [x] 12. Checkpoint — ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 13. Build the theme: design tokens, motion file, and contrast function
  - [x] 13.1 Write the property test for the contrast function
    - Generate arbitrary valid 6-digit hex color pairs
    - **Property 32: The contrast-ratio function is bounded and symmetric**
    - **Validates: Requirements 16.1, 16.2**
  - [x] 13.2 Implement `contrastRatio` and `TokenPair`/`TOKEN_PAIRS` in
        `packages/web/src/theme/contrast.ts`
    - No import; pure sRGB-to-relative-luminance WCAG 2.1 formula
    - _Requirements: 16.1, 16.2, 16.3_
  - [x] 13.3 Create `packages/web/src/theme/tokens.css` with every color,
        font-family, spacing, radius, shadow, and duration custom property from the
        design's palette table
    - _Requirements: 15.1, 15.2_
  - [x] 13.4 Write `packages/web/test/theme/tokens.contrast.test.ts`
    - Parses the literal values from `tokens.css`, computes each `TOKEN_PAIRS` entry
      with `contrastRatio`, and fails below its stated minimum
    - _Requirements: 16.3, 16.4, 14.7_
  - [x] 13.5 Create `packages/web/src/theme/motion.css` with every `@keyframes`/
        `animation`/`transition` declaration used by the app, each repeated inside a
        `prefers-reduced-motion: reduce` block that disables it
    - _Requirements: 15.9, 14.8_
  - [x] 13.6 Write `packages/web/test/theme/motion.reduced.test.ts`
    - Parses `motion.css` and asserts every declared animation/transition property
      name has a matching disabling rule in the reduced-motion block
    - _Requirements: 15.9, 14.8_
  - [x] 13.7 Write `packages/web/test/theme/no-color-literal.static.test.ts`
    - Scans every `.css` file other than `tokens.css` for a hex/`rgb()`/`hsl()`
      literal or a `@font-face` outside `tokens.css`
    - _Requirements: 15.1_

- [x] 14. Vendor the fonts
  - [x] 14.1 Add the Spectral and Space Mono `.woff2` files under
        `packages/web/src/assets/fonts/spectral/` and
        `packages/web/src/assets/fonts/space-mono/`, each with its `OFL.txt`
    - _Requirements: 15.3, 15.4_
  - [x] 14.2 Add `@font-face` declarations for both families in `tokens.css`
    - _Requirements: 15.3, 15.4_
  - [x] 14.3 Write `packages/web/test/theme/fonts.license.test.ts`
    - Asserts `OFL.txt` exists beside each vendored font family's files
    - _Requirements: 15.4_

- [x] 15. Checkpoint — ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 16. Build the zero-dependency ZIP writer
  - [x] 16.1 Add `packages/web/test/zip/zip-arbitraries.ts`
    - Entry-name generators (ASCII, non-ASCII, empty) and byte-content generators
      (empty, small, varying), plus a size-descriptor mode for the limit tests
    - _Requirements: 9.2, 9.4, 9.5_
  - [x] 16.2 Write the ZIP round-trip property test
    - Implement a minimal test-only ZIP reader (local header + central directory
      walk) as the oracle
    - **Property 36: ZIP round trip — every entry's name and bytes are recovered**
    - **Validates: Requirements 9.2, 9.3, 9.4**
  - [x] 16.3 Write the determinism property test
    - **Property 37: Calling `buildZip` twice on equal input produces identical
      bytes**
    - **Validates: Requirements 9.3**
  - [x] 16.4 Write the limits-and-totality property test
    - Use size descriptors rather than real multi-gigabyte buffers
    - **Property 38: `buildZip` fails closed over its stated limits, without
      throwing**
    - **Validates: Requirements 9.5, 9.7**
  - [x] 16.5 Implement `buildZip` in `packages/web/src/zip/writer.ts`
    - STORE method, table-based CRC-32, UTF-8 name flag, fixed 1980-01-01 DOS
      timestamp, 65,535-entry and 4,294,967,295-byte limits
    - _Requirements: 9.2, 9.3, 9.4, 9.5, 9.6, 9.7_
  - [x] 16.6 Write `packages/web/test/zip/deps.static.test.ts`
    - Confirms `writer.ts` imports nothing beyond relative paths
    - _Requirements: 9.6_

- [x] 17. Checkpoint — ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 18. Build the worker protocol and client
  - [x] 18.1 Add `packages/web/test/worker/arbitraries.ts`
    - Generated byte buffers including valid Jet/ACE headers and arbitrary bytes
      (reusing the shape of `classifyInput`'s own core test generators), generated
      memo-presence/format combinations, and a fake injectable exhumation
      call-counter
    - _Requirements: 3.2, 3.6, 4.2_
  - [x] 18.2 Write the classification-agreement property test
    - **Property 9: Classification agrees between the 19-byte prefix and the full
      buffer**
    - **Validates: Requirements 3.1, 3.2, 3.3**
  - [x] 18.3 Write the memo-routing property test
    - **Property 11: Memo bytes reach only `exhumeDbf`, and only for a Dbf_Input**
    - **Validates: Requirements 3.6**
  - [x] 18.4 Write the single-call property test
    - **Property 16: `exhumeDbf`/`exhumeAccess` run exactly once per run, only in
      the worker**
    - **Validates: Requirements 4.2**
  - [x] 18.5 Write the table-preview property test
    - **Property 19: A table preview request returns at most the preview limit,
      matching that table**
    - **Validates: Requirements 4.7, 11.1**
  - [x] 18.6 Implement `packages/web/src/worker/exhume.worker.ts`
    - `'run'`/`'preview'` message handling, classify-then-dispatch, call
      `buildOutputSet`, build the first-table (or requested-table) preview bounded
      to `PREVIEW_LIMIT` rows
    - _Requirements: 3.1, 3.2, 3.3, 3.6, 4.2, 4.6, 4.7, 11.1_
  - [x] 18.7 Implement `packages/web/src/model/table-preview.ts`
    - `TablePreview` type and the row-slicing helper the worker and `requestPreview`
      share
    - _Requirements: 4.7, 11.1_
  - [x] 18.8 Implement `packages/web/src/worker/client.ts`
    - `createWorkerClient`, run id counter, `cancel()` terminate-and-recreate
    - _Requirements: 4.1, 4.4_
  - [x] 18.9 Write the stale-run-id property test
    - **Property 18: A stale run id's result is always discarded**
    - **Validates: Requirements 4.5**
  - [x] 18.10 Write a unit test for transferable, non-copying buffer handoff
    - Spies on `postMessage`'s transfer-list argument
    - _Requirements: 4.1_

- [x] 19. Checkpoint — ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 20. Build `strings.ts` and the banned-term test
  - [x] 20.1 Implement `packages/web/src/strings.ts`
    - Every user-visible string and string template, covering intake, format,
      verdict, errors, footer, size-advisory, and accessibility-label text
    - _Requirements: 13.1, 13.4, 13.5, 13.6, 1.6_
  - [x] 20.2 Write `packages/web/test/strings.banned.test.ts`
    - Calls every template function in `strings.ts` with representative arguments
      and checks each resulting string against Core's `BANNED_TERMS`, the extra
      theme-word list, the no-exclamation rule, and the no-emoji rule
    - _Requirements: 13.2, 13.3_
  - [x] 20.3 Write `packages/web/test/strings.only-module.static.test.ts`
    - Scans JSX/TSX source for string literals in text-rendering positions outside
      `strings.ts`, excluding file-derived and Core-derived values
    - _Requirements: 13.1_

- [x] 21. Checkpoint — ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 22. Build the Intake_Tray and file-selection state
  - [x] 22.1 Add `packages/web/test/components/arbitraries.ts`
    - Generated `File`-like descriptors (name, size, byte content including valid
      Jet/ACE headers), generated multi-file selection attempts
    - _Requirements: 2.3, 2.4, 2.5, 2.6, 3.5_
  - [x] 22.2 Write the file-selection-reflects-input property test
    - **Property 12: Selecting a file reflects its name, size, and detected format
      exactly**
    - **Validates: Requirements 2.4**
  - [x] 22.3 Write the memo-field-visibility property test
    - **Property 13: The memo field's presence follows classification alone**
    - **Validates: Requirements 2.5, 2.6**
  - [x] 22.4 Write the multi-file-selection-rejected property test
    - **Property 14: Selecting more than one file for the Input_File slot changes
      nothing**
    - **Validates: Requirements 2.3**
  - [x] 22.5 Write the extension-mismatch-note property test
    - **Property 10: An extension/content mismatch is reported with both facts**
    - **Validates: Requirements 3.5**
  - [x] 22.6 Implement `packages/web/src/components/IntakeTray.tsx`
    - Native file input plus drop target, selected-file facts display, memo field,
      mismatch note, drag-over highlight styled per the design's intake-tray texture
    - _Requirements: 2.1, 2.2, 2.4, 2.5, 2.6, 2.7, 3.4, 3.5, 15.6_
  - [x] 22.7 Write a unit test for the single-candidate-file rejection message
    - _Requirements: 2.3_
  - [x] 22.8 Write a unit test for discarding the memo file on format replacement
    - _Requirements: 2.7_

- [x] 23. Checkpoint — ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 24. Build the run lifecycle: start, size checks, cancel, start over
  - [x] 24.1 Write the size-threshold property test
    - **Property 20: The size advisory and refusal thresholds are mutually
      exclusive and correct**
    - **Validates: Requirements 4.8, 4.9**
  - [x] 24.2 Write the start-over-resets-state property test
    - **Property 15: Start Over always returns to the same empty state**
    - **Validates: Requirements 2.9**
  - [x] 24.3 Write the cancel-restores-state property test
    - **Property 17: Cancel restores the pre-run state and terminates the worker**
    - **Validates: Requirements 4.4**
  - [x] 24.4 Implement `packages/web/src/components/SizeAdvisory.tsx`
    - _Requirements: 4.8, 4.9_
  - [x] 24.5 Implement `packages/web/src/components/RunStatus.tsx`
    - Status message, Cancel control, live-region text
    - _Requirements: 4.3, 14.4_
  - [x] 24.6 Implement `packages/web/src/model/run-state.ts` and wire the state
        machine into `packages/web/src/components/App.tsx`
    - Idle/selecting/running/done/failed transitions, Start/Cancel/Start Over
      handlers, run id tracking against the worker client
    - _Requirements: 2.8, 2.9, 4.3, 4.4, 4.5, 4.10_
  - [x] 24.7 Write a unit test for the Start control's disabled/enabled state
    - _Requirements: 2.8_
  - [x] 24.8 Write a unit test for the missing-module-Worker message
    - Deletes `window.Worker` for the test
    - _Requirements: 4.10_

- [x] 25. Checkpoint — ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 26. Build the Verdict and Stamp
  - [x] 26.1 Write the Verdict-derivation property test
    - **Property 21: The Verdict is a total, three-way function of outcome and
      warning counts**
    - **Validates: Requirements 10.1, 10.2, 13.6**
  - [x] 26.2 Implement the Verdict derivation function in
        `packages/web/src/model/verdict.ts`
    - _Requirements: 10.1, 10.2, 13.6_
  - [x] 26.3 Implement `packages/web/src/components/Stamp.tsx`
    - Rotated stamp graphic bounded to ±3deg, plain-text Verdict sibling, colored by
      the per-Verdict stamp token
    - _Requirements: 10.1, 15.5_

- [x] 27. Checkpoint — ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 28. Build the Report_View and diagnostic rendering
  - [x] 28.1 Add `packages/web/test/report-view/arbitraries.ts`
    - Generated `Report`/`AccessFileReport` values reusing
      `core/test/report/arbitraries.ts`'s hostile-text and hostile-diagnostic
      generators, including unregistered diagnostic codes
    - _Requirements: 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9, 10.10_
  - [x] 28.2 Write the report-completeness property test
    - **Property 22: The Report_View shows every stated fact of a report**
    - **Validates: Requirements 10.3, 10.4, 10.5, 10.6, 10.8, 10.10**
  - [x] 28.3 Write the diagnostic-paging property test
    - **Property 23: Diagnostic paging always reaches every diagnostic, with an
      accurate count**
    - **Validates: Requirements 10.7, 10.11**
  - [x] 28.4 Write the no-markup-injection property test
    - **Property 24: Hostile report text is never parsed as markup**
    - **Validates: Requirements 10.9**
  - [x] 28.5 Write the scoped-header/caption property test for rendered data tables
    - **Property 31: Rendered data tables carry a caption and scoped header cells**
    - **Validates: Requirements 14.6**
  - [x] 28.6 Implement `packages/web/src/components/DiagnosticList.tsx`
    - Paged rendering, `explanationFor` lookup, monospaced code, severity as a word
    - _Requirements: 10.5, 10.6, 10.7, 10.11, 14.6_
  - [x] 28.7 Implement `packages/web/src/components/ReportView.tsx`
    - Statement, source, rows, checks, columns sections; renders all text as text
      (no `dangerouslySetInnerHTML`/`innerHTML`/`insertAdjacentHTML`)
    - _Requirements: 10.3, 10.4, 10.9, 10.10, 14.6_
  - [x] 28.8 Write `packages/web/test/static/no-raw-html.static.test.ts`
    - Scans source for `dangerouslySetInnerHTML`, `innerHTML`, `insertAdjacentHTML`
    - _Requirements: 10.9_

- [x] 29. Checkpoint — ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 30. Build the row preview
  - [x] 30.1 Add `packages/web/test/row-preview/arbitraries.ts`
    - Generated rows of `DbfValue`/`AccessValue` including `null`, `0`, `-0`, `""`,
      arbitrary `Uint8Array`s, booleans, and strings longer than
      `Cell_Display_Limit` built from surrogate pairs
    - _Requirements: 11.2, 11.3, 11.4, 11.5_
  - [x] 30.2 Write the value-distinction property test
    - **Property 25: The row preview distinguishes `null`, `0`, `""`, bytes, and
      booleans**
    - **Validates: Requirements 11.2, 11.3, 11.4**
  - [x] 30.3 Write the cell-truncation property test
    - **Property 26: Long preview cells are truncated with an accurate remainder
      count**
    - **Validates: Requirements 11.5**
  - [x] 30.4 Implement `packages/web/src/components/RowPreview.tsx`
    - Bounded row rendering, deleted-column marker, value-kind formatting, cell
      truncation, row-count statement, caption and scoped headers
    - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 11.7, 11.8, 14.6_

- [x] 31. Checkpoint — ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 32. Build the Access table list
  - [x] 32.1 Add `packages/web/test/table-list/arbitraries.ts`
    - Generated `AccessFileReportTable`/`TableNamingEntry` lists including zero
      tables and names that collide after slugifying
    - _Requirements: 12.1, 12.2, 12.5, 12.6_
  - [x] 32.2 Write the table-list-shape property test
    - **Property 27: The Access table list shows every table's five facts in
      order**
    - **Validates: Requirements 12.1, 12.5**
  - [x] 32.3 Write the table-selection property test
    - **Property 28: Choosing a table shows that table alone as selected**
    - **Validates: Requirements 12.2, 12.3**
  - [x] 32.4 Implement `packages/web/src/components/TableList.tsx`
    - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.5, 12.6_
  - [x] 32.5 Write a unit test for the keyboard operability of the table list
    - Tab reaches each entry; Enter and Space both select it
    - _Requirements: 12.4_
  - [x] 32.6 Write a unit test for the zero-table case
    - Asserts the no-tables statement and that the file-level report still shows
    - _Requirements: 12.6_

- [x] 33. Checkpoint — ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 34. Build the download panel and ZIP control
  - [x] 34.1 Add `packages/web/test/download-panel/arbitraries.ts`
    - Generated `OutputFile[]` lists (varying outcome and table count) and a fake
      `URL.createObjectURL`/anchor-click/`URL.revokeObjectURL` harness
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 8.1, 8.2, 8.3, 8.4, 9.1_
  - [x] 34.2 Write the no-orphan-CSV grouping property test
    - **Property 33: A CSV is never offered, and never zipped, without both of its
      reports**
    - **Validates: Requirements 7.1, 7.2, 7.3, 7.4**
  - [x] 34.3 Write the single-file-download property test
    - **Property 34: A download control is correctly labelled, typed, triggered,
      and cleaned up**
    - **Validates: Requirements 8.1, 8.2, 8.3, 8.4**
  - [x] 34.4 Write the ZIP-naming property test
    - **Property 35: The ZIP control downloads a correctly named archive**
    - **Validates: Requirements 9.1**
  - [x] 34.5 Implement `packages/web/src/components/DownloadPanel.tsx`
    - Output_Group layout (reports before CSV), single-file download controls with
      correct media type, the ZIP control calling `buildZip`
    - Also wires the done-phase result view into `App.tsx` (Stamp, ReportView, TableList and
      per-table ReportView for Access, RowPreview or the no-table statement, DownloadPanel,
      Start Over), with the example test `test/run/app-done.test.tsx`
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 8.1, 8.2, 8.3, 8.4, 8.5, 9.1_
  - [x] 34.6 Write a unit test for the keyboard operability of the download controls
    - _Requirements: 8.5_

- [x] 35. Checkpoint — ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 36. Build the Footer and accessibility scaffolding
  - [x] 36.1 Implement `packages/web/src/components/Footer.tsx`
    - _Requirements: 1.6_
  - [x] 36.2 Write the accessible-name property test
    - **Property 29: Every interactive control has a correct, non-empty accessible
      name**
    - **Validates: Requirements 14.2**
  - [x] 36.3 Write the tab-order property test
    - **Property 30: Tab order reaches every interactive control regardless of
      count**
    - **Validates: Requirements 14.1**
  - [x] 36.4 Wire heading levels and landmark regions (`header`, `main`, `footer`)
        across `App.tsx` and its children
    - _Requirements: 14.5_
  - [x] 36.5 Write a unit test for heading-level and landmark structure in each
        run phase
    - _Requirements: 14.5_
  - [x] 36.6 Write a unit test for the focus-indicator CSS class presence on every
        interactive element
    - _Requirements: 14.3_
  - [x] 36.7 Write a unit test for live-region announcement and focus movement
    - For each terminal state (done, failed, cancelled), asserts the live region's
      text updates and that focus moves to the result heading or the message
    - _Requirements: 14.4_

- [x] 37. Checkpoint — ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 38. Build the visual texture components
  - [x] 38.1 Add the paper-grain PNG asset and the vignette CSS to
        `packages/web/src/theme/`
    - _Requirements: 15.8_
  - [x] 38.2 Add the unearthing-reveal keyframes to `motion.css` and apply the
        animation class to `ReportView`'s root on the `done` transition
    - _Requirements: 15.7_
  - [x] 38.3 Write a unit test asserting the reveal animation class is absent (or
        a zero-duration variant is applied) when `prefers-reduced-motion: reduce`
        is simulated
    - _Requirements: 15.7, 15.9, 14.8_
  - [x] 38.4 Write `packages/web/test/static/no-animation-lib.static.test.ts`
    - Confirms no animation/CSS-framework/icon-font/router/state-library package
      appears in `packages/web/package.json`
    - _Requirements: 15.11_

- [x] 39. Checkpoint — ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 40. Build error-handling surfaces
  - [x] 40.1 Add `packages/web/test/errors/arbitraries.ts`
    - Generated file names, size values, failure-reason strings, and Error-like
      objects with hostile message/stack text
    - _Requirements: 17.2, 17.3, 17.4, 17.6, 17.7_
  - [x] 40.2 Write the file-read-failure property test
    - **Property 39: A file-read failure is reported with the file's name and the
      browser's reason, and starts no run**
    - **Validates: Requirements 17.2**
  - [x] 40.3 Write the worker-failure property test
    - **Property 40: A worker failure is reported with the file's name and size,
      and offers recovery**
    - **Validates: Requirements 17.3, 17.4**
  - [x] 40.4 Write the download-failure property test
    - **Property 41: A download-creation failure names the file and the reason,
      without crashing the app**
    - **Validates: Requirements 17.6**
  - [x] 40.5 Write the no-raw-stack-trace property test
    - **Property 42: Raw exception detail never appears outside an opened detail
      control**
    - **Validates: Requirements 17.7**
  - [x] 40.6 Implement the error-message wiring in `App.tsx` (file-read try/catch,
        worker `onerror`, download try/catch) and a togglable technical-detail
        element
    - _Requirements: 17.2, 17.3, 17.4, 17.6, 17.7_
  - [x] 40.7 Implement a top-level React error boundary around `<App />`
    - _Requirements: 17.7_
  - [x] 40.8 Write a unit test for the unreadable-memo-sidecar case using a real
        damaged memo fixture, asserting the main table is kept and the warning
        appears through `ReportView`
    - _Requirements: 17.8_

- [x] 41. Checkpoint — ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 42. Build output tests and finish accessibility/visual coverage
  - [x] 42.1 Write `packages/web/test/build/build-output.test.ts`
    - Runs `vite build`, asserts `dist/` contains exactly one HTML entry plus
      JS/CSS/font/image assets, and that no built file contains a remote
      `http://`/`https://` URL outside a source-crediting comment
    - _Requirements: 18.5, 1.5_
  - [x] 42.2 Write `packages/web/test/a11y/a11y-controls.test.tsx`
    - Keyboard-simulates Tab/Enter/Space across a representative multi-table
      rendered state
    - _Requirements: 14.1_
  - [x] 42.3 Write `packages/web/test/static/no-storage-writes.test.ts`
    - Spies on `localStorage`/`sessionStorage`/`indexedDB`/`document.cookie`/Cache
      API across a full fake-worker run
    - _Requirements: 1.7_
  - [x] 42.4 Write `packages/web/test/static/footer-present.test.ts`
    - One assertion per `RunState` phase
    - _Requirements: 1.6_

- [x] 43. Checkpoint — ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 44. Write the end-to-end smoke test
  - [~] 44.1 Add `packages/web/e2e/smoke.spec.ts` (Playwright)
    - Builds `dist/`, serves it locally, uploads a real sample `.dbf` file, waits
      for the `RECOVERED` stamp, checks the preview table, downloads the ZIP and
      asserts it is non-empty, runs `axe-core` and asserts no serious/critical
      violation, resizes to 320px width and asserts no horizontal scroll on
      `document.body`
    - _Requirements: 14.9, 9.1, 10.1, 11.1_
  - [~] 44.2 Add `packages/web/playwright.config.ts` and an npm script
        `test:e2e` in `packages/web/package.json`
    - _Requirements: 14.9_

- [ ] 45. Update documentation
  - [~] 45.1 Add a Web App section to `README.md` describing the static build, the
        Content-Security-Policy, the Output_Set parity with the CLI, and the
        "files never leave the browser" guarantee
    - _Requirements: 1.1, 1.2, 5.1, 5.3_

- [~] 46. Final checkpoint — full verification
  - Run each of the following from the repository root, redirecting combined
    stdout/stderr to a log file under a local, gitignored `./tmp/` directory and
    echoing each command's exit code immediately after it runs, so a failure in one
    command does not prevent the rest from running and every result is visible in
    one pass. Build core first so every other package resolves `@exhumed/core`'s
    new exports.
    ```sh
    mkdir -p tmp
    npm run build -w @exhumed/core > tmp/build-core.log 2>&1; echo "build core: $?"
    npx vitest --run --root packages/core > tmp/vitest-core.log 2>&1; echo "vitest core: $?"
    npx vitest --run -c vitest.browser.config.ts --root packages/core > tmp/vitest-core-browser.log 2>&1; echo "vitest core browser: $?"
    npx vitest --run --root packages/cli > tmp/vitest-cli.log 2>&1; echo "vitest cli: $?"
    npx vitest --run --root packages/mcp > tmp/vitest-mcp.log 2>&1; echo "vitest mcp: $?"
    npx vitest --run --root packages/web > tmp/vitest-web.log 2>&1; echo "vitest web: $?"
    npm run build -w @exhumed/web > tmp/build-web.log 2>&1; echo "build web: $?"
    npx tsc --noEmit -p packages/core/tsconfig.json > tmp/tsc-core.log 2>&1; echo "tsc core: $?"
    npx tsc --noEmit -p packages/cli/tsconfig.json > tmp/tsc-cli.log 2>&1; echo "tsc cli: $?"
    npx tsc --noEmit -p packages/mcp/tsconfig.json > tmp/tsc-mcp.log 2>&1; echo "tsc mcp: $?"
    npx tsc --noEmit -p packages/web/tsconfig.json > tmp/tsc-web.log 2>&1; echo "tsc web: $?"
    npx eslint . > tmp/eslint.log 2>&1; echo "eslint: $?"
    npx prettier --check . > tmp/prettier.log 2>&1; echo "prettier: $?"
    ```
  - Ensure all commands succeed, ask the user if questions arise.

## Notes

- Property and unit test sub-tasks are required; property tests come first, per the
  workspace testing rule.
- `packages/web` never imports `packages/cli` or `packages/mcp`; it imports only
  `@exhumed/core`, `react`, `react-dom`, relative paths, and its own assets.
- `packages/web/test/arbitraries.ts`-style generators reuse
  `packages/core/test/report/arbitraries.ts`, `test/writer/`, and `test/access-writer/`
  rather than duplicating fixture construction, per the `access-surfaces` precedent.
- Property tests run a minimum of 100 iterations each and carry a comment tag of the
  form `// Feature: web-app, Property N: <title>`.
- The Core/CLI byte-parity integration test (task 8) and any test reading
  `samples/` live only in `packages/core/test/output-set/` (configured to the
  `node` vitest project only) or `packages/web/e2e/`, never in a context that would
  violate core's no-`Buffer`/no-`node:*` rule for its own `src/`.
- The end-to-end Playwright suite (task 44) and the `jsdom`/`@testing-library/react`
  dependencies (tasks 22+) are listed in requirements.md's Decisions as needing user
  approval; this plan assumes approval is granted before those tasks run, consistent
  with the user's instruction to produce specs only and seek approval separately.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "1.3"] },
    { "id": 2, "tasks": ["1.4", "2.1", "2.2"] },
    { "id": 3, "tasks": ["2.3"] },
    { "id": 4, "tasks": ["3"] },
    { "id": 5, "tasks": ["4.1", "4.2"] },
    { "id": 6, "tasks": ["5.1", "5.2", "5.3", "5.4"] },
    { "id": 7, "tasks": ["5.5"] },
    { "id": 8, "tasks": ["5.6"] },
    { "id": 9, "tasks": ["6"] },
    { "id": 10, "tasks": ["7.1", "7.2"] },
    { "id": 11, "tasks": ["7.3"] },
    { "id": 12, "tasks": ["8.1"] },
    { "id": 13, "tasks": ["9"] },
    { "id": 14, "tasks": ["10.1"] },
    { "id": 15, "tasks": ["10.2", "10.5"] },
    { "id": 16, "tasks": ["10.3"] },
    { "id": 17, "tasks": ["10.4"] },
    { "id": 18, "tasks": ["11.1", "11.2", "11.3", "11.4"] },
    { "id": 19, "tasks": ["12"] },
    { "id": 20, "tasks": ["13.1"] },
    { "id": 21, "tasks": ["13.2"] },
    { "id": 22, "tasks": ["13.3"] },
    { "id": 23, "tasks": ["13.4"] },
    { "id": 24, "tasks": ["13.5", "13.7"] },
    { "id": 25, "tasks": ["13.6"] },
    { "id": 26, "tasks": ["14.1"] },
    { "id": 27, "tasks": ["14.2"] },
    { "id": 28, "tasks": ["14.3"] },
    { "id": 29, "tasks": ["15"] },
    { "id": 30, "tasks": ["16.1"] },
    { "id": 31, "tasks": ["16.2", "16.3", "16.4"] },
    { "id": 32, "tasks": ["16.5"] },
    { "id": 33, "tasks": ["16.6"] },
    { "id": 34, "tasks": ["17"] },
    { "id": 35, "tasks": ["18.1"] },
    { "id": 36, "tasks": ["18.2", "18.3", "18.4", "18.5"] },
    { "id": 37, "tasks": ["18.6", "18.7"] },
    { "id": 38, "tasks": ["18.8"] },
    { "id": 39, "tasks": ["18.9", "18.10"] },
    { "id": 40, "tasks": ["19"] },
    { "id": 41, "tasks": ["20.1"] },
    { "id": 42, "tasks": ["20.2", "20.3"] },
    { "id": 43, "tasks": ["21"] },
    { "id": 44, "tasks": ["22.1"] },
    { "id": 45, "tasks": ["22.2", "22.3", "22.4", "22.5"] },
    { "id": 46, "tasks": ["22.6"] },
    { "id": 47, "tasks": ["22.7", "22.8"] },
    { "id": 48, "tasks": ["23"] },
    { "id": 49, "tasks": ["24.1", "24.2", "24.3"] },
    { "id": 50, "tasks": ["24.4", "24.5"] },
    { "id": 51, "tasks": ["24.6"] },
    { "id": 52, "tasks": ["24.7", "24.8"] },
    { "id": 53, "tasks": ["25"] },
    { "id": 54, "tasks": ["26.1"] },
    { "id": 55, "tasks": ["26.2"] },
    { "id": 56, "tasks": ["26.3"] },
    { "id": 57, "tasks": ["27"] },
    { "id": 58, "tasks": ["28.1"] },
    { "id": 59, "tasks": ["28.2", "28.3", "28.4", "28.5"] },
    { "id": 60, "tasks": ["28.6"] },
    { "id": 61, "tasks": ["28.7"] },
    { "id": 62, "tasks": ["28.8"] },
    { "id": 63, "tasks": ["29"] },
    { "id": 64, "tasks": ["30.1"] },
    { "id": 65, "tasks": ["30.2", "30.3"] },
    { "id": 66, "tasks": ["30.4"] },
    { "id": 67, "tasks": ["31"] },
    { "id": 68, "tasks": ["32.1"] },
    { "id": 69, "tasks": ["32.2", "32.3"] },
    { "id": 70, "tasks": ["32.4"] },
    { "id": 71, "tasks": ["32.5", "32.6"] },
    { "id": 72, "tasks": ["33"] },
    { "id": 73, "tasks": ["34.1"] },
    { "id": 74, "tasks": ["34.2", "34.3", "34.4"] },
    { "id": 75, "tasks": ["34.5"] },
    { "id": 76, "tasks": ["34.6"] },
    { "id": 77, "tasks": ["35"] },
    { "id": 78, "tasks": ["36.1", "36.2", "36.3"] },
    { "id": 79, "tasks": ["36.4"] },
    { "id": 80, "tasks": ["36.5", "36.6", "36.7"] },
    { "id": 81, "tasks": ["37"] },
    { "id": 82, "tasks": ["38.1", "38.2"] },
    { "id": 83, "tasks": ["38.3", "38.4"] },
    { "id": 84, "tasks": ["39"] },
    { "id": 85, "tasks": ["40.1"] },
    { "id": 86, "tasks": ["40.2", "40.3", "40.4", "40.5"] },
    { "id": 87, "tasks": ["40.6", "40.7"] },
    { "id": 88, "tasks": ["40.8"] },
    { "id": 89, "tasks": ["41"] },
    { "id": 90, "tasks": ["42.1", "42.2", "42.3", "42.4"] },
    { "id": 91, "tasks": ["43"] },
    { "id": 92, "tasks": ["44.1", "44.2"] },
    { "id": 93, "tasks": ["45.1"] },
    { "id": 94, "tasks": ["46"] }
  ]
}
```
