# Implementation Plan

- [-] 1. Write bug condition exploration test
  - **Property 1: Bug Condition** - Catalog empty deleted slots carry their own code at file level
  - **CRITICAL**: This test MUST FAIL on unfixed code. Failure confirms the bug exists
  - **DO NOT attempt to fix the test or the code when it fails**
  - **NOTE**: This test encodes the expected behavior and validates the fix when it passes after implementation
  - **GOAL**: Surface counterexamples and confirm root cause 1 from the design: the warning is raised for `MSysObjects` by `decodeCatalogRows`, and no `AccessTable.diagnostics` holds it
  - Extend the test-only writer in `packages/core/test/access-writer/` (`model.ts`, `writer.ts`) so a spec can put 1 to 5 empty deleted slots (`emptyDeletedOverflow`) into `MSysObjects`. Keep the writer out of shipped code and add a case to `writer.test.ts`
  - Write the property in `packages/core/test/report/` with `fast-check` and `vitest`, composing arbitraries so shrinking works. Cover Jet3, Jet4 and ACE, with 0 to 4 tables and no empty slots in the tables
  - Bug condition from design: `countEmptyDeletedSlots(catalogDataPages(input)) > 0`
  - Assert for `exhumeAccess(bytes)`: exactly one `MDB_CATALOG_DELETED_SLOT_EMPTY` in `fileReport.diagnostics`; zero `MDB_DELETED_SLOT_EMPTY` there; the diagnostic offset lies in a catalog data page and within `[0, bytes.length]`; no table report and no `AccessTable.diagnostics` entry holds either code; the explanation for the new code is registered and does not say "per table"
  - Add a mixed-file case: empty slots in the catalog and in one user table give one catalog code at file level and one `MDB_DELETED_SLOT_EMPTY` in that table's report
  - Assert on `Diagnostic.code` only, never on message text. No `Buffer`, no `node:*`
  - Run on UNFIXED code
  - **EXPECTED OUTCOME**: Test FAILS (the observed code is `MDB_DELETED_SLOT_EMPTY` at file level, with every table's diagnostics free of it)
  - Document counterexamples. If a user table does hold the entry, root cause 1 is refuted: stop and return to design
  - Commit the shrunk failing cases as regression cases in `packages/core/test/corpus/`
  - Mark task complete when the test is written, run, and the failure is documented
  - _Requirements: 1.1, 1.2, 1.3, 2.1, 2.2, 2.3_

- [~] 2. Write preservation property tests (BEFORE implementing fix)
  - **Property 2: Preservation** - Everything else in the reports is unchanged
  - **Property 3: Attribution** - Empty deleted slots of a user table stay in that table's report
  - **IMPORTANT**: Follow observation-first methodology
  - Observe on UNFIXED code: for generated files with no catalog empty slot, record the file-level report, per-table reports, rows and checksums
  - Observe on UNFIXED code: for generated files with empty slots in a user table, exactly one `MDB_DELETED_SLOT_EMPTY` is in that table's report, `summary.warningCount` counts it, and the file-level list lacks it
  - Observe on UNFIXED code: for the generated files used in task 1, the per-table reports and rows (these must not change after the fix)
  - Write property-based tests in `packages/core/test/report/` that assert these observed values across Jet3, Jet4 and ACE, and assert idempotence (two runs deeply equal, input bytes not mutated) and offsets within `[0, input.length]`
  - Add a DBF guard: the existing DBF report properties and golden tests stay green, and a DBF `exhume` output equals the recorded output byte for byte
  - Assert on `Diagnostic.code` only
  - Run on UNFIXED code
  - **EXPECTED OUTCOME**: Tests PASS (baseline to preserve)
  - Mark task complete when tests are written, run, and passing on unfixed code
  - _Requirements: 2.4, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6_

- [ ] 3. Fix for the catalog deleted-slot code and explanations

  - [~] 3.1 Implement the fix in core
    - Add an optional code selector to `decodeTable` in `packages/core/src/access/rows.ts`, defaulting to `MDB_DELETED_SLOT_EMPTY`. Offset, expected and found stay the same
    - Pass `MDB_CATALOG_DELETED_SLOT_EMPTY` from `decodeCatalogRows` in `packages/core/src/access/catalog.ts`
    - Register `MDB_CATALOG_DELETED_SLOT_EMPTY` in `packages/core/src/codes.ts` (warning, requirement `R4.12`). Rename and reuse no existing code
    - Add its explanation and reword the `MDB_DELETED_SLOT_EMPTY` explanation in `packages/core/src/report/explanations.ts` (records-office tone, no "per table" for the catalog, no banned words)
    - Correct the comments in `rows.ts`, `catalog.ts` and `access-parse.ts` so they say which object each warning concerns
    - Update `.kiro/specs/access-parser/requirements.md` (add R4.12, say "per user table" in R6.13) and `design.md` to match
    - Leave `access-file-report.ts`, `access-exhume.ts` and the adapter unchanged
    - _Bug_Condition: isBugCondition(input) where countEmptyDeletedSlots(catalogDataPages(input)) > 0_
    - _Expected_Behavior: Property 1 and Property 3 from design_
    - _Preservation: Property 2 from design_
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6_

  - [~] 3.2 Update the core unit tests that name the code
    - `packages/core/test/codes/access.test.ts`: keep the `MDB_DELETED_SLOT_EMPTY` user-table trigger and add a trigger for `MDB_CATALOG_DELETED_SLOT_EMPTY`, so every code in `codes.ts` has a test that triggers it
    - `packages/core/test/access/rows-empty-deleted.test.ts`: add a case for the code selector
    - `packages/core/test/report/explanations.test.ts` and the `render-access*` tests: cover the new entry, and update any pinned explanation text or code list
    - Assert on `Diagnostic.code` only
    - _Requirements: 2.1, 2.3, 2.4, 2.5_

  - [~] 3.3 Add real-sample regression tests in the CLI package
    - Create `packages/cli/test/access-catalog-deleted-slot.test.ts`. Core cannot read `samples/`, so the real files are read here
    - For `jackcess/overflowTestV2000.mdb`, `testV2007.accdb` and `unsupportedFieldsTestV2007.accdb`: assert one `MDB_CATALOG_DELETED_SLOT_EMPTY` at file level, no deleted-slot code in any per-table report, the `MDB_COLUMN_TYPE_UNKNOWN` and `MDB_COLUMN_TYPE_UNSUPPORTED` codes still in the `Test` table report, exit code 1, and each diagnostic offset within the file length
    - Assert on `Diagnostic.code` only
    - Update `expectedWarnings` in `packages/cli/test/access-samples.test.ts` (lines 214 to 218) to the new code, and assert placement at file level instead of accepting either place
    - Build core first (`npm run build -w packages/core`) if the CLI tests import core from `dist`
    - _Requirements: 2.1, 2.2, 3.1, 3.6_

  - [~] 3.4 Update the MCP and web tests that pin the code
    - `packages/mcp/test/exhume-access-samples.test.ts` (lines 78, 90, 102): change the three code lists to the new code and assert file-level placement
    - Run `packages/web` tests and the MCP tests, and update any test that lists the old code for these samples. No source change is expected in `packages/cli/src`, `packages/mcp/src` or `packages/web/src`
    - Document the byte changes in the commit message: CLI `<stem>.report.json` and `<stem>.report.txt`, the MCP `fileReport` and the web file-level report change for files with catalog empty slots. Per-table reports, CSV, DBF output and exit codes do not
    - _Requirements: 2.2, 3.1, 3.4, 3.6_

  - [~] 3.5 Verify bug condition exploration test now passes
    - **Property 1: Expected Behavior** - Catalog empty deleted slots carry their own code at file level
    - **IMPORTANT**: Re-run the SAME test from task 1. Do NOT write a new test
    - **EXPECTED OUTCOME**: Test PASSES (confirms bug is fixed)
    - _Requirements: 2.1, 2.2, 2.3_

  - [~] 3.6 Verify preservation tests still pass
    - **Property 2: Preservation** - Everything else in the reports is unchanged
    - **Property 3: Attribution** - Empty deleted slots of a user table stay in that table's report
    - **IMPORTANT**: Re-run the SAME tests from task 2. Do NOT write new tests
    - **EXPECTED OUTCOME**: Tests PASS (confirms no regressions)
    - _Requirements: 2.4, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6_

- [~] 4. Checkpoint - Ensure all tests pass
  - Run `vitest --run` in `packages/core`, `packages/cli`, `packages/mcp` and `packages/web`
  - Run `npm run test:browser -w packages/core` (golden-file tests in browser and edge runtimes)
  - Run `npm run typecheck` (tsc, all workspaces)
  - Run `npx eslint .` and `npx prettier --check .`
  - Ensure all tests pass, ask the user if questions arise
