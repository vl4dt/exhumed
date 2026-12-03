# Implementation Plan: Verification report

## Overview

Source of truth: `requirements.md` (R1-R17, Interface, Assumptions 1-5). Architecture, module
layout, signatures, Properties 1-17, canonical encoding, and the registries: `design.md`.
Constraints: `.kiro/steering/` (`tech.md`, `testing.md`, `format-archaeology.md`, `product.md`).

Scope: `packages/core` only. Out of scope here: CLI, MCP server, web app, CSV export,
`.mdb`/`.accdb` parsing, deployment.

This spec amends the existing `dbf-parser` package. `parseDbf` moves off the package root
(Assumption 2); every task that touches the export surface or an existing test/doc referencing
`parseDbf` from the root is called out explicitly below so nothing is missed.

Conventions for every task:

- TypeScript `strict`. No `any`, `as any`, `@ts-ignore`. No `throw`. No `Buffer`, `TextEncoder`,
  `node:*`, or DOM globals in `packages/core/src` or `packages/core/test`.
- Tests assert on `Diagnostic.code` and `Check.id`, never on `message`/`description` text.
- Property tests are tagged `// Feature: verification-report, Property N: <title>` immediately
  above the test, at a minimum of 100 iterations.
- `- [ ]` marks an optional task (tests). All other tasks are required.

## Tasks

- [x] 1. Move `parseDbf` off the package root
  - Rename today's `packages/core/src/index.ts` to `packages/core/src/dbf-parse.ts` (content
    unchanged except its own doc comment, which may note the new file name).
  - Create a new `packages/core/src/index.ts` that re-exports only the types listed in
    `design.md` "Public export surface" (`Diagnostic`, `ParseResult`, `DiagnosticCode`,
    `Codepage`, `DbfColumn`, `DbfTable`, `DbfValue`, `Family`). Do not export `parseDbf` or any
    function yet (`exhumeDbf`, `buildReport`, `renderReportText` are added in later tasks and
    exported when they exist).
  - Update every import of `parseDbf` under `packages/core/test/**` and
    `packages/core/vitest.golden-setup.ts` that currently reads `from '../src/index.js'` (or
    `'./src/index.js'`) to read `from '../src/dbf-parse.js'` (or `'./src/dbf-parse.js'`), with no
    change to behavior. Grep for every such import before editing so none is missed.
  - _Requirements: Assumption 2_

- [x] 2. Checkpoint - core still compiles and the existing suite still passes
  - Run `vitest --run`, `tsc --noEmit`, and `eslint .` for `packages/core`. The dbf-parser
    suite must pass unchanged (it now imports `parseDbf` from `dbf-parse.js`). Ask the user if
    questions arise.

- [x] 3. Pure SHA-256 (`src/hash/sha256.ts`)
  - [x] 3.1 Implement `createSha256` and `sha256Hex`
    - `Sha256` with `update(chunk)` and `digestHex()`, FIPS 180-4, 32-bit words via `number`
      with explicit masking, no `BigInt`. Internal 64-byte scratch buffer carries a partial
      block across calls; a 64-bit bit-length counter is tracked as two 32-bit halves. No
      `crypto` global, no `node:*`, no `Buffer`, no `TextEncoder`.
    - _Requirements: 8.1, 8.2, 8.3_
  - [x] 3.2 Write NIST known-answer tests
    - Named fixed tests `sha256-nist-empty`, `sha256-nist-abc`, `sha256-nist-448-bit`,
      `sha256-nist-million-a`, each asserting the published digest.
    - _Requirements: 8.4_
  - [x] 3.3 Write property test for chunk-invariance, non-mutation, and node:crypto cross-check
    - **Property 10: SHA-256 is chunk-invariant, non-mutating, and matches a reference**
    - **Validates: Requirements 8.3, 8.5, 8.6, 8.7**
    - The `node:crypto` comparison lives in a test-only module under `packages/core/test/`,
      never imported by `src/`.

- [x] 4. Canonical encoding (`src/report/canonical.ts`)
  - [x] 4.1 Implement value and header encoders
    - `encodeColumnHeader`, `encodeDeletionHeader`, `encodeValue` (null/boolean/number/string/
      `Uint8Array` branches exactly as `design.md` "Canonical encoding" specifies: `-0` folds to
      `+0`, every NaN becomes the canonical quiet-NaN bit pattern, hand-written UTF-8 with
      unpaired surrogates in generalized 3-byte form, 4-byte big-endian length prefixes).
      `CANONICAL_ENCODING_NOTE` as a single exported constant.
    - _Requirements: 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 7.9, 7.14_
  - [x] 4.2 Write the hand-computed canonical-encoding vector test
    - Three-row `number` column with values `[0, null, -0]`; computed checksum equals a
      hand-derived digest, and `[0, null, -0]` encodes identically to `[0, null, 0]`.
    - _Requirements: 7.5, 7.3_

- [x] 5. Checksums (`src/report/checksum.ts`)
  - [x] 5.1 Implement `columnChecksum` and `deletionFlagsChecksum`
    - Feed the header then each value's encoding to `createSha256()`, in row order. Zero rows:
      header only. `deletionFlagsChecksum` returns `null` when `hasDeletionConcept` is `false`.
    - _Requirements: 7.1, 7.2, 7.10, 4.5, 4.9_
  - [x] 5.2 Write property test for checksum sensitivity and independence
    - **Property 9: Column checksum sensitivity and independence**
    - **Validates: Requirements 7.1, 7.11, 7.12, 7.13**

- [x] 6. Generic table shape and the DBF adapter
  - [x] 6.1 Create `src/report/generic-table.ts`
    - `GenericColumn`, `GenericTable` exactly as `design.md` specifies.
    - _Requirements: 15.3, 15.4_
  - [x] 6.2 Create `src/report/dbf-adapter.ts`
    - `dbfTableToGeneric(table)`: transposes rows into per-column `values`, copies `deleted`,
      `declaredRowCount`/`computedRowCount` from `table.header`, `hasDeletionConcept: true`.
    - _Requirements: 15.4_
  - [x] 6.3 Write new generic-table generators
    - Create `packages/core/test/report/arbitraries.ts`: `arbGenericValue`,
      `arbGenericColumn`, `arbGenericTable`, `arbHostileDiagnostic`, `arbSafeAlphabetString`,
      `arbHostileText`, `arbInconsistentParseResult`, composed with `fc.record`/`fc.array`/
      `fc.oneof`/`fc.chain`/`fc.map` only.
    - _Requirements: testing.md "Generators"_

- [x] 7. Checkpoint - hashing and generic-table foundations pass
  - Run `vitest --run`, `tsc --noEmit`, `eslint .`. Ask the user if questions arise.

- [x] 8. Loss reasons (`src/report/loss.ts`)
  - [x] 8.1 Implement `computeLossReasons` and `LOSS_REASON_EXPLANATIONS`
    - The five conditions (`UNINTERPRETED_BYTES`, `POSSIBLE_NUMERIC_PRECISION_LOSS`,
      `REPLACEMENT_CHARACTERS_PRESENT`, `MEMO_RETURNED_AS_BYTES`, `MEMO_NOT_PROVIDED`) in the
      fixed order the requirement introduces them, each gated exactly as `design.md` specifies.
    - _Requirements: 5.3, 5.4, 5.5, 5.6, 5.7, 5.8_
  - [x] 8.2 Write the loss-reason registry completeness test
    - `Object.keys(LOSS_REASON_EXPLANATIONS)` equals the `LossReason` union members; every entry
      non-empty.
    - _Requirements: 5.10_
  - [x] 8.3 Write property test for loss-reason triggering and ordering
    - **Property 8: Loss reasons trigger exactly on their stated condition, in fixed order**
    - **Validates: Requirements 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9**

- [x] 9. Explanation registry (`src/report/explanations.ts`)
  - [x] 9.1 Implement `EXPLANATIONS`, `UNREGISTERED_EXPLANATION`, `explanationFor`
    - `EXPLANATIONS` typed `Record<DiagnosticCode, Explanation>` so a new `CODES` key without an
      entry is a compile error. Three non-empty, dry, archival-tone strings per entry (no
      `Banned_Term`, no exclamation mark, no emoji, no source identifier other than the code).
    - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.5, 11.7_
  - [x] 9.2 Write the explanation-registry enforcement test
    - `Object.keys(EXPLANATIONS)` equals `Object.keys(CODES)` (not hard-coded to a count); every
      entry's three strings are non-empty and pass the tone scan.
    - _Requirements: 11.3, 11.4, 11.8_

- [x] 10. Checks (`src/report/checks.ts`)
  - [x] 10.1 Implement the seven named check functions
    - `checkRowsReturnedEqualsComputed`, `checkRowsDeclaredEqualsComputed`,
      `checkEveryRowHasOneValuePerColumn`, `checkValuesMatchNormalizedType` (against the
      normalized-type -> JS-type table from `dbf-parser/requirements.md` R4),
      `checkDiagnosticOffsetsWithinBuffer`, `checkDiagnosticCodesRegistered`,
      `checkDeletedRowsRetained`. Each returns `{ outcome, detail }` and takes only the data it
      needs, per `design.md`.
    - _Requirements: 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 9.8, 9.10_
  - [x] 10.2 Write property test for check correctness, including constructed mismatches
    - **Property 11: Checks reflect their stated condition, including constructed mismatches**
    - **Validates: Requirements 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 9.8, 9.9, 9.10, 16.3**

- [x] 11. Checkpoint - loss reasons, explanations, and checks pass
  - Run `vitest --run`, `tsc --noEmit`, `eslint .`. Ask the user if questions arise.

- [x] 12. Report types and the Statement (`src/report/types.ts`, `src/report/statement.ts`)
  - [x] 12.1 Create `Report`, `ReportInput`, and every nested field type
    - Exactly the normative `Interface` section of `requirements.md`, field order matching the
      emission order (R2.4).
    - _Requirements: 2.1, 2.4, 15.1, 15.2, 15.3, 15.5_
  - [x] 12.2 Create the `Statement` constant and `Banned_Terms` list
    - The fixed sentence from the Glossary, and the word list from the Glossary's
      `Banned_Terms` entry.
    - _Requirements: 12.1_

- [x] 13. Report assembly (`src/report/build.ts`)
  - [x] 13.1 Implement `buildReport` for `ok: false`
    - `outcome: 'UNREADABLE'`, `columns: []`, `diagnostics` the error then the warnings,
      every other field `null`/`0` per R1.3, `checks` with the two diagnostic checks run and
      the rest `not_run` with a stated reason.
    - _Requirements: 1.2, 1.3, 9.9_
  - [x] 13.2 Implement `buildReport` for `ok: true`: source, rows, columns
    - Call `dbfTableToGeneric` once. Fill `source.format`/`inputs`/`version`/`codepage`
      (including the `codepageSelectionFor`/`isUnknownFamily` lookups), `rows.*` from the
      generic table and `checksum.ts`, and one `columns` entry per generic column (identity
      fields, the four counts, loss reasons, `checksum`).
    - _Requirements: 1.1, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 3.10, 4.1, 4.2, 4.3, 4.4,
      4.6, 4.7, 4.8, 5.1, 5.2, 5.9, 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 7.1_
  - [x] 13.3 Implement `buildReport`'s `checks`, `diagnostics`, `diagnosticSummary`, `summary`
    - Run the seven named checks (only for `ok: true`), compute `diagnostics` with `severity`/
      `buffer`/`registered`/`record` per `design.md`, group into `diagnosticSummary` sorted
      ascending by code with explanations, and compute `summary`.
    - _Requirements: 9.11, 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9, 11.6, 11.7,
      17.4, 17.5, 17.6_
  - [x] 13.4 Add the top-level defect guard
    - Wrap the body in `try`/`catch`; on defect, return the minimal `UNREADABLE` Report with one
      `REPORT_CONSTRUCTION` `failed` Check, per `design.md` "Error Handling".
    - _Requirements: 1.6_
  - [x] 13.5 Write property test for outcome and ok:false defaults
    - **Property 1: Outcome reflects parse result**
    - **Validates: Requirements 1.1, 1.2, 1.3, 12.3**
  - [x] 13.6 Write property test for never-throws totality, including mutually inconsistent input
    - **Property 4: Never throws, Report always produced**
    - **Validates: Requirements 1.5, 13.5, 13.6, 16.1**
  - [x] 13.7 Write property test for determinism, purity, and non-mutation
    - **Property 2: Determinism, purity, and non-mutation**
    - **Validates: Requirements 1.4, 1.7, 2.5, 8.6, 14.11, 16.4**
  - [x] 13.8 Write property test for JSON stability
    - **Property 3: JSON stability**
    - **Validates: Requirements 2.1, 2.2, 2.3, 2.7**
  - [x] 13.9 Write property test for row totals
    - **Property 6: Row totals agree with the table**
    - **Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 17.1, 17.2**
  - [x] 13.10 Write property test for column counts
    - **Property 7: Column counts partition every value exactly once**
    - **Validates: Requirements 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 17.3**
  - [x] 13.11 Write property test for diagnostics and diagnosticSummary
    - **Property 12: Diagnostics and diagnosticSummary are a faithful, grouped view**
    - **Validates: Requirements 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9, 11.6, 11.7, 17.4, 17.5, 17.6**
  - [x] 13.12 Write property test for no claim of correctness
    - **Property 13: Report carries no claim of correctness**
    - **Validates: Requirements 9.12, 12.1, 12.4, 12.5**

- [x] 14. Checkpoint - report assembly passes
  - Run `vitest --run`, `tsc --noEmit`, `eslint .`. Any failing property is a builder bug or a
    generator bug; do not weaken a property to make it pass. Ask the user if questions arise.

- [x] 15. Rendering (`src/report/escape.ts`, `src/report/render.ts`)
  - [x] 15.1 Implement `escapeControlAndSurrogates`
    - C0 (including LF, DEL) and C1 controls escaped as two-digit uppercase hex; unpaired
      surrogates escaped as four-digit uppercase hex; valid pairs and everything else copied
      through unchanged.
    - _Requirements: 14.9_
  - [x] 15.2 Implement `renderReportText`
    - Fixed section order (statement+outcome, source, rows, columns, checks, diagnostic
      summary, diagnostics); `UNREADABLE` special-cases the outcome and error explanation right
      after the statement; copied-from-file strings passed through the escaper, builder/renderer
      strings not; per-code diagnostic cap (`maxPerCode`, default 20) with an omission line.
    - _Requirements: 14.1, 14.2, 14.3, 14.4, 14.5, 14.6, 14.7, 14.8, 14.10_
  - [x] 15.3 Write property test for rendered-text ordering, completeness, and capping
    - **Property 14: Rendered text is ordered, complete, and capped**
    - **Validates: Requirements 14.2, 14.4, 14.5, 14.6, 14.7, 14.8, 14.10, 14.12**
  - [x] 15.4 Write property test for escaping and character safety
    - **Property 15: Rendering escapes hostile characters and stays within a safe character set**
    - **Validates: Requirements 14.3, 14.9, 14.13, 14.14**

- [x] 16. Entry point (`src/exhume.ts`)
  - [x] 16.1 Implement `exhumeDbf`
    - Calls `parseDbf` (from `./dbf-parse.js`), computes `ReportInput` with `sha256Hex` over
      `bytes` and `memo` when present, calls `buildReport`, returns the `Exhumation` union.
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.6_
  - [x] 16.2 Write property test for entry-point coupling
    - **Property 5: Entry-point coupling**
    - **Validates: Requirements 13.3, 13.4, 13.10, 13.11**

- [x] 17. Public export surface (`src/index.ts`)
  - [x] 17.1 Export `exhumeDbf`, `buildReport`, `renderReportText`, and the new types
    - Add `exhumeDbf` (from `./exhume.js`), `buildReport` (from `./report/build.js`),
      `renderReportText` (from `./report/render.js`), and the `Report`, `ReportInput`,
      `Exhumation` types to `src/index.ts`. Confirm `parseDbf` is still not exported (task 1).
    - _Requirements: 13.7, 13.8_
  - [x] 17.2 Write the export-surface fixed test
    - Create `packages/core/test/static/exports.test.ts`: the compiled root exports
      `exhumeDbf`, `buildReport`, `renderReportText` as functions, and does not export
      `parseDbf`.
    - _Requirements: 13.7, 13.8_

- [x] 18. Checkpoint - rendering and the public surface pass
  - Run `vitest --run`, `tsc --noEmit`, `eslint .`. Ask the user if questions arise.

- [x] 19. Truncation safety and round-trip fidelity at the report layer
  - [x] 19.1 Write property test for truncation safety
    - **Property 16: Truncation safety at the report layer**
    - **Validates: Requirements 16.2**
  - [x] 19.2 Write property test for round-trip fidelity against an independent count
    - **Property 17: Round-trip fidelity against an independent count**
    - **Validates: Requirements 16.6**

- [x] 20. Fixed tests and golden files
  - [x] 20.1 Write the zero-byte-input example test
    - `exhumeDbf(new Uint8Array(0))` gives `outcome: 'UNREADABLE'` and a diagnostic with code
      `DBF_HEADER_TRUNCATED`.
    - _Requirements: 16.5_
  - [x] 20.2 Write the golden report-text test
    - Reuse a dbf-parser golden fixture (e.g. `ledger`); commit its full `renderReportText`
      output as text; compare byte-for-byte under the existing Node and edge-runtime vitest
      projects (`vitest.config.ts`), and under the browser project
      (`vitest.browser.config.ts`) when that target is run.
    - _Requirements: 9.5 (cross-reference), 11.7_

- [x] 21. Update existing tests and documentation that reference `parseDbf` from the package root
  - [x] 21.1 Audit and fix remaining root-import references
    - Grep `packages/core/test/**`, `packages/core/vitest.golden-setup.ts`, and any `.md` file
      under the repository (including `README.md` and `.kiro/specs/dbf-parser/*.md`) for
      `from '../src/index.js'` / `from './src/index.js'` style imports of `parseDbf`, and for
      prose that tells a reader to import `parseDbf` from the package root. Update each to the
      new `dbf-parse.js` path or to `exhumeDbf`, matching what task 1 already moved. This task
      catches anything task 1 missed once the rest of the surface exists.
    - _Requirements: Assumption 2, 13.7_
  - [x] 21.2 Update `README.md`
    - Document the two outputs (table and verification report), the `exhumeDbf` entry point as
      the recommended way to parse a `.dbf` file, and that `parseDbf` without a report is no
      longer part of the package's public surface. Keep the dry, archival tone (no exclamation
      marks, no marketing adjectives, no banned terms per `product.md`).
    - _Requirements: 13.7, 13.8, product.md_

- [x] 22. Final checkpoint
  - Run `prettier --check .`, `tsc --noEmit`, `eslint .`, `vitest --run` (Node and edge-runtime
    projects), and the browser golden-file target (`npm run test:browser` in
    `packages/core`) for `packages/core`. Every requirement R1-R17 is covered by a task above.
    Ask the user if questions arise.

## Notes

- Tasks marked `*` are optional test tasks and are not implemented unless explicitly requested;
  all other tasks are implemented in order.
- Task 1 must land before any task that imports `parseDbf`, since every later task's test
  imports move to `dbf-parse.js`.
- Task 6.3's new generators are a dependency for every property test task from 8.3 onward that
  constructs `GenericTable`/`GenericColumn` values directly instead of going through the
  dbf-parser's writer.
- Task 13 (report assembly) is the largest task; its sub-tasks are ordered so the `ok: false`
  shape (13.1) lands before the `ok: true` shape (13.2), and the defect guard (13.4) wraps both.
- Checkpoints (2, 7, 11, 14, 18, 22) give natural stopping points; the final checkpoint (22) is
  the only one that also runs `prettier`, the edge-runtime project, and the browser target.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2"] },
    { "id": 2, "tasks": ["3.1", "4.1", "6.1"] },
    { "id": 3, "tasks": ["3.2", "3.3", "4.2", "6.2"] },
    { "id": 4, "tasks": ["5.1"] },
    { "id": 5, "tasks": ["5.2", "6.3"] },
    { "id": 6, "tasks": ["7"] },
    { "id": 7, "tasks": ["8.1", "9.1", "10.1", "12.1", "12.2"] },
    { "id": 8, "tasks": ["8.2", "8.3", "9.2", "10.2"] },
    { "id": 9, "tasks": ["11"] },
    { "id": 10, "tasks": ["13.1"] },
    { "id": 11, "tasks": ["13.2"] },
    { "id": 12, "tasks": ["13.3"] },
    { "id": 13, "tasks": ["13.4"] },
    { "id": 14, "tasks": ["13.5", "13.6", "13.7", "13.8", "13.9", "13.10", "13.11", "13.12"] },
    { "id": 15, "tasks": ["14"] },
    { "id": 16, "tasks": ["15.1"] },
    { "id": 17, "tasks": ["15.2"] },
    { "id": 18, "tasks": ["15.3", "15.4", "16.1"] },
    { "id": 19, "tasks": ["16.2", "17.1"] },
    { "id": 20, "tasks": ["17.2"] },
    { "id": 21, "tasks": ["18"] },
    { "id": 22, "tasks": ["19.1", "19.2", "20.1", "20.2", "21.1"] },
    { "id": 23, "tasks": ["21.2"] },
    { "id": 24, "tasks": ["22"] }
  ]
}
```
