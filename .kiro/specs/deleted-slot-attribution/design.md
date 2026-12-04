# Deleted Slot Attribution Bugfix Design

## Overview

On three real samples, `MDB_DELETED_SLOT_EMPTY` appears only in the file-level Access report, and the per-table reports show 0 warnings. The brief for this spec assumed the warning belongs to the user tables and is misplaced. Reading the code and running the built core on the samples shows otherwise. Each table's `AccessTable.diagnostics` does not contain the warning, so the report builder is not dropping it. The warning is raised by `decodeCatalogRows` in `packages/core/src/access/catalog.ts`, which calls `decodeTable` on `MSysObjects` and pushes the result into the file-wide `warnings`. `decodeTable` raises `MDB_DELETED_SLOT_EMPTY` for any table it reads, so the catalog and the user tables share one code.

The fix is not to move the warning into a user table. A catalog slot belongs to no user table, and attributing it to one would be a false statement in the verification report. The fix is to split the code: a new `MDB_CATALOG_DELETED_SLOT_EMPTY` for the catalog, file-level by design, and an accurate explanation for each code. User tables keep `MDB_DELETED_SLOT_EMPTY` in their own reports, which this spec pins with a property test.

This differs from the brief's expected behavior (warning in each affected table's report). The requirements in `bugfix.md` record the corrected expectation.

## Glossary

- **Bug_Condition (C)**: The system catalog holds one or more deleted slots with no recoverable bytes, so `decodeTable` run on `MSysObjects` raises `MDB_DELETED_SLOT_EMPTY`.
- **Property (P)**: The catalog warning carries its own code, is listed once at file level, is absent from every per-table report, and has an accurate explanation. A user-table warning stays in its table's report.
- **Preservation**: Everything else in the file-level and per-table reports, all DBF output, exit codes, and row data.
- **decodeTable**: Function in `packages/core/src/access/rows.ts` that decodes the rows of one table and raises `MDB_DELETED_SLOT_EMPTY`. It is used for user tables (`access-parse.ts`) and for `MSysObjects` (`access/catalog.ts`).
- **decodeCatalogRows**: Function in `packages/core/src/access/catalog.ts` that decodes `MSysObjects` and appends `decodeTable` diagnostics to the file-wide warnings.
- **fileLevelDiagnostics**: Function in `packages/core/src/report/access-file-report.ts` that removes from the file-wide list the diagnostics claimed by tables, one-for-one.
- **System catalog**: `MSysObjects`, the file's internal list of tables and objects.
- **Empty deleted slot**: A deleted row slot whose body is zero bytes, or overflow-flagged with fewer than 4 bytes.

## Bug Details

### Bug Condition

The bug manifests when `MSysObjects` holds an empty deleted slot. `decodeTable` has no knowledge of which table it decodes, so it emits the user-table code. The warning is returned through `catalog.warnings`, not through any `AccessTable.diagnostics`, so `fileLevelDiagnostics` correctly finds nothing to exclude and the warning stays at file level. The comments, the registry and the explanation describe the user-table case only.

**Formal Specification:**
```
FUNCTION isBugCondition(input)
  INPUT: input of type AccessFileBytes
  OUTPUT: boolean

  RETURN countEmptyDeletedSlots(catalogDataPages(input)) > 0
END FUNCTION
```

### Examples

- `samples/access/jackcess/overflowTestV2000.mdb`: one table `Table1` (TDEF page 24). File-level report holds `MDB_DELETED_SLOT_EMPTY` at offset 59697 (page 14, "1 empty deleted slots"). Page 14 is not a data page of `Table1`. Table report: 0 warnings. Expected: file-level `MDB_CATALOG_DELETED_SLOT_EMPTY`, table report unchanged.
- `testV2007.accdb`: offset 71155 (page 17, "2 empty deleted slots"), four tables, all with 0 warnings. Expected: file-level catalog code only.
- `unsupportedFieldsTestV2007.accdb`: offset 70287 (page 17, "14 empty deleted slots"). Table `Test` reports 3 warnings, none of them a deleted-slot warning. Expected: table report unchanged; file-level catalog code.
- A generated file with an empty deleted slot in a user table: the warning is in that table's report and not at file level today. Expected: unchanged.
- Edge case: a file with empty deleted slots in both the catalog and a user table. Expected: one `MDB_CATALOG_DELETED_SLOT_EMPTY` at file level and one `MDB_DELETED_SLOT_EMPTY` in the table's report.

## Expected Behavior

### Preservation Requirements

**Unchanged Behaviors:**
- Exit code 1 and `recovered_with_warnings` for files with any warning, so the three samples keep their exit codes and outcomes.
- Per-table reports, CSV, row counts and checksums for the three samples, and for every other Access file.
- DBF, memo and CSV output byte-for-byte.
- User-table attribution through `AccessTable.diagnostics` and the one-for-one file-level exclusion.
- Name, severity, buffer tag and meaning of every existing code.

**Scope:**
All inputs where the catalog has no empty deleted slot are unaffected, including every DBF input. For inputs where the condition holds, only the code, the explanation and the file-level report entry change. `decodeRow` on a single slot is unchanged.

## Hypothesized Root Cause

1. **Shared code across two callers (most likely, partly confirmed)**: `decodeTable` raises `MDB_DELETED_SLOT_EMPTY` for the catalog table as well as user tables, and the catalog path routes it to file-level warnings. Confirmed on the samples: `AccessTable.diagnostics` has no such entry, the offsets lie on pages 14 and 17, and the `tdefPage` of each user table is a different page (24; 62, 67, 79, 83; 65).
2. **Builder matching failure (refuted by reading)**: `fileLevelDiagnostics` matches by `[code, offset, message, expected, found]`. It only removes entries that tables claim. No table claims this one, so there is nothing to match.
3. **Missing attribution field (refuted)**: `Diagnostic` has no table field and the parser does not need one, because each table's diagnostics are collected on the table itself.
4. **Offset outside the table's page range (confirmed as a symptom, not a cause)**: the offsets are outside every user table's pages because they are inside the catalog's pages.

The exploration test confirms cause 1. It builds files with the test writer in which only the catalog holds an empty deleted slot, parses them, and asserts that the warning is absent from every `AccessTable.diagnostics`, present once in the file-wide warnings, and that its offset lies inside a catalog data page. On the unfixed code the assertion on the new code fails, and the diagnostic code observed is `MDB_DELETED_SLOT_EMPTY`. A second case with the empty slot in a user table confirms that user-table attribution already works. If the first assertion about table diagnostics fails, the hypothesis is refuted and the spec returns to design.

## Correctness Properties

Property 1: Bug Condition - Catalog empty deleted slots carry their own code at file level

_For any_ Access file where the system catalog holds one or more empty deleted slots (isBugCondition returns true), the fixed `exhumeAccess` SHALL list exactly one `MDB_CATALOG_DELETED_SLOT_EMPTY` in the file-level diagnostics, at an offset inside a catalog data page and within `[0, input.length]`, SHALL NOT list `MDB_DELETED_SLOT_EMPTY` for it, SHALL leave every per-table report free of both codes unless that table has its own empty deleted slots, and SHALL give the code an explanation that names the internal list of tables and objects and does not say "per table".

**Validates: Requirements 2.1, 2.2, 2.3**

Property 2: Preservation - Everything else in the reports is unchanged

_For any_ Access file where the system catalog holds no empty deleted slot (isBugCondition returns false), the fixed code SHALL produce the same file-level report, per-table reports, rows and exit code as the original code. For any file, the fixed code SHALL produce the same per-table reports and rows as the original code. For any DBF input, output SHALL be byte-identical.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5, 3.6**

Property 3: Attribution - Empty deleted slots of a user table stay in that table's report

_For any_ generated Access file whose user table holds `n >= 1` empty deleted slots, the fixed `exhumeAccess` SHALL list exactly one `MDB_DELETED_SLOT_EMPTY` in that table's report, with `summary.warningCount` and the diagnostic summary counting it, and SHALL NOT list it in the file-level diagnostics.

**Validates: Requirements 2.4, 3.3**

## Fix Implementation

### Changes Required

Assuming the root cause analysis is correct:

**File**: `packages/core/src/access/rows.ts`

**Function**: `decodeTable`

**Specific Changes**:
1. **Caller-selected code**: add an optional parameter (for example an options argument with `emptyDeletedCode`) defaulting to `MDB_DELETED_SLOT_EMPTY`. The parameter selects the code only. Offset, expected and found are unchanged.
2. **Comments**: replace "one warning per table" with a statement of which object the warning concerns.

**File**: `packages/core/src/access/catalog.ts`

**Function**: `decodeCatalogRows`

3. **Catalog code**: pass `MDB_CATALOG_DELETED_SLOT_EMPTY` so the catalog's warning is distinct. Keep it in `catalog.warnings`, which `parseAccess` places in the file-wide list. Update the function comment.

**File**: `packages/core/src/codes.ts`

4. **Registry**: add `MDB_CATALOG_DELETED_SLOT_EMPTY` as a warning with the same buffer tag as its sibling and requirement `R4.12`. Do not rename or reuse any other code. Update the comment on the `MDB_DELETED_SLOT_EMPTY` entry if any.

**File**: `packages/core/src/report/explanations.ts`

5. **Explanations**: add an entry for the new code (meaning: the internal list of tables and objects holds deleted entries whose contents were overwritten; effect: no table data is affected and nothing was left out of the output; action: none needed). Reword `MDB_DELETED_SLOT_EMPTY` to say the warning is raised once for the table whose report lists it. Use the records-office tone, no banned words.

**File**: `.kiro/specs/access-parser/requirements.md` and `design.md`

6. **Documents**: add R4.12 for the catalog code, and change R6.13 and the design text that say "per table" so they say "per user table".

**Not changed**: `access-file-report.ts` (`fileLevelDiagnostics` is correct), `access-parse.ts`, `access-exhume.ts`, the adapter, the CLI, MCP and web sources. They pass diagnostics through by code.

## Testing Strategy

### Validation Approach

First surface a counterexample on the unfixed code, then confirm the fix and preservation. Property tests use `fast-check` with `vitest`. Files are produced by the test-only writer in `packages/core/test/access-writer/`. Assertions use `Diagnostic.code`, never message text. Core tests use no `Buffer` and no `node:*`. Real-sample regressions live in `packages/cli/test`, because core cannot read `samples/`.

The writer cannot yet write an empty deleted slot in `MSysObjects`. `CatalogRowSpec` has no deleted or `emptyDeletedOverflow` field. A test-only extension (an optional `emptyDeletedOverflow` count or flag on catalog rows, or an `AccessSpec.catalogEmptyDeleted` count) is part of the exploration task. It does not ship and is not an unrequested feature.

### Exploratory Bug Condition Checking

**Goal**: Confirm that the warning comes from the catalog and that no user table holds it. Refute or confirm root cause 1.

**Test Plan**: Generate Access specs (Jet3, Jet4, ACE) with 0 to 4 tables and 1 to 5 empty deleted slots in the catalog, and none in the tables. Run `exhumeAccess`. Run on the UNFIXED code to observe failures.

**Test Cases**:
1. **Catalog slot code**: file-level diagnostics contain exactly one `MDB_CATALOG_DELETED_SLOT_EMPTY` (fails on unfixed code, which raises `MDB_DELETED_SLOT_EMPTY`).
2. **Offset in catalog page**: the diagnostic's offset lies in a catalog data page (page numbers from the writer's catalog layout).
3. **Tables clean**: no table report lists either code.
4. **Explanation**: the explanation for the new code is registered and does not contain "per table" (fails on unfixed code, no entry).
5. **Mixed file**: empty slots in the catalog and in one table give one catalog code at file level and one table code in that table's report.

**Expected Counterexamples**:
- File-level code is `MDB_DELETED_SLOT_EMPTY` while every `AccessTable.diagnostics` is empty of it, which confirms cause 1.
- If a table does hold the entry on unfixed code, cause 1 is refuted and the design returns to the matching logic.

### Fix Checking

**Goal**: Verify that for all inputs where the bug condition holds, the fixed function produces the expected behavior.

**Pseudocode:**
```
FOR ALL input WHERE isBugCondition(input) DO
  result := exhumeAccess_fixed(input)
  ASSERT count(result.fileReport.diagnostics, MDB_CATALOG_DELETED_SLOT_EMPTY) = 1
  ASSERT count(result.fileReport.diagnostics, MDB_DELETED_SLOT_EMPTY) = 0
  ASSERT offsetOf(that diagnostic) IN catalogDataPageRanges(input)
  ASSERT FOR ALL report IN result.tableReports: NOT report lists the catalog code
END FOR
```

### Preservation Checking

**Goal**: Verify that for all inputs where the bug condition does not hold, the fixed function produces the same result as the original function.

**Pseudocode:**
```
FOR ALL input WHERE NOT isBugCondition(input) DO
  ASSERT exhumeAccess_original(input) = exhumeAccess_fixed(input)
END FOR
```

**Testing Approach**: Property-based testing, with the original behavior captured on the unfixed code first.

**Test Plan**: On the unfixed code, record the full `AccessExhumation` JSON for generated files without catalog empty slots, and the per-table reports for files with them. Write properties that assert the same values after the fix. Each of the five invariants in `testing.md` already has property tests for the parser; they must keep passing unchanged.

**Test Cases**:
1. **No catalog empty slot**: file report, table reports and rows are equal to the recorded behavior.
2. **User-table empty slot**: exactly one `MDB_DELETED_SLOT_EMPTY` in the owning table's report, none at file level, `warningCount` counts it.
3. **Per-table reports with catalog slots**: table reports of files with catalog empty slots match the recorded unfixed output.
4. **DBF**: outputs of the existing DBF properties and golden tests are unchanged.
5. **Exit code**: any warning gives exit code 1.

### Unit Tests

- The code registry contains the new code with severity `warning`, and a test triggers it (required by `testing.md`: every code has a test that triggers it). `codes/access.test.ts` gets the new case, and the existing `MDB_DELETED_SLOT_EMPTY` case keeps a user-table file.
- `explanations.test.ts` covers the new entry and its wording.
- `rows-empty-deleted.test.ts` keeps its `decodeTable` cases and adds one for the code option.

### Property-Based Tests

- Property 1 (exploration), Property 2 and Property 3 above, in `packages/core/test/report/`.
- Offsets of every diagnostic stay within `[0, input.length]` (bounds-safety invariant) for generated files with catalog empty slots.
- Idempotence: two runs of `exhumeAccess` on the same bytes give deeply equal results.

### Integration Tests

Existing tests that pin the current placement or the old code, to update or confirm:

- `packages/cli/test/access-samples.test.ts` (`expectedWarnings`, lines 214 to 218): lists `MDB_DELETED_SLOT_EMPTY` for the three samples and collects codes from the file-level and table reports together, so it accepts either place. Change the three entries to `MDB_CATALOG_DELETED_SLOT_EMPTY` and assert the code is at file level and not in any table report.
- `packages/mcp/test/exhume-access-samples.test.ts` (sample table, lines 78, 90, 102): the same code list. Update the three entries and assert the placement.
- `packages/core/test/codes/access.test.ts` (line 178): keeps the user-table trigger. Add the catalog trigger.
- `packages/core/test/access/rows-empty-deleted.test.ts`: calls `decodeTable` directly; passes unchanged.
- `packages/core/test/report/access-file-report.test.ts`, `render-access*.test.ts`, `explanations.test.ts`: check for pinned explanation text or code lists.
- Web tests under `packages/web/test` and MCP schema tests: no reference to the code was found. The web app and MCP show the per-table and file-level reports as built by core, so they pick up the change without source edits. Confirm by running them.

Report byte changes. CLI file-level report files (`<stem>.report.json`, `<stem>.report.txt`) change for the three samples: the code and the explanation text. Per-table report files, CSV files and exit codes do not change. Access files without catalog empty slots, and all DBF outputs, are byte-identical. The MCP `fileReport` and the web file-level report change the same way.

Add regression cases in `packages/cli/test` (for example `access-catalog-deleted-slot.test.ts`) that run the three real samples through `exhumeAccess` or the CLI and assert on codes: one catalog code at file level, none in the table reports, `MDB_COLUMN_TYPE_*` codes still in the table report of `unsupportedFieldsTestV2007.accdb`, and exit code 1. Commit small synthetic failing cases found by property runs in `packages/core/test/corpus/`.
