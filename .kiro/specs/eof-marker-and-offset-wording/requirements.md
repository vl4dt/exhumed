# Requirements Document

## Introduction

Two changes to `packages/core`, both approved by the user.

1. The DBF parser stays silent when a file ends exactly after its last whole record, which is the case of a file whose trailing `0x1A` EOF marker was cut off. The workspace rule `format-archaeology` states that a missing EOF marker yields a warning. This change adds that warning under a new stable code.
2. The wording of verification-report requirement 10.5 said that diagnostic offsets are copied unchanged. The builder writes a non-finite offset as `-1`. The requirement text was amended to match the existing behavior, and this spec records the amendment and pins it with tests.

## Glossary

- **Parser**: The DBF parser exposed as `parseDbf` in `packages/core/src/dbf-parse.ts`, including `checkRemainder` in `packages/core/src/dbf/layout.ts`.
- **Exhumer**: The function `exhumeDbf` that runs the Parser and builds a Report.
- **Report_Builder**: The code in `packages/core/src/report/build.ts` that builds the Report.
- **Diagnostic**: A record with `code`, `message`, `offset`, `expected`, and `found`, defined in `packages/core/src/result.ts`.
- **Code_Registry**: The `CODES` object in `packages/core/src/codes.ts`.
- **Explanation_Registry**: The `EXPLANATIONS` object in `packages/core/src/report/explanations.ts`, typed so that every registered code requires an entry.
- **EOF_Marker**: The byte `0x1A` that follows the last record of a DBF file.
- **Record_End**: The offset `p`, equal to the computed header length plus the count of whole records times the record length.
- **Missing_Marker_Code**: The new code `DBF_EOF_MARKER_MISSING`.
- **Test_Writer**: The test-only DBF writer in `packages/core/test/writer/`, with its generators in `packages/core/test/arbitraries.ts`.
- **Golden_Files**: The committed files in `packages/core/test/golden/`, namely the `*.json` parse results and the `*.report.txt` reports.
- **Non_Finite_Offset**: A Diagnostic `offset` equal to `NaN`, `Infinity`, or `-Infinity`.

## Requirements

### Requirement 1: Missing EOF marker warning

**User Story:** As a bookkeeper, I want a warning when a DBF file has no end-of-file marker, so that a file cut short at its last byte is not reported as complete.

#### Acceptance Criteria

1. THE Code_Registry SHALL contain the code `DBF_EOF_MARKER_MISSING` with severity `warning` and buffer `dbf`.
2. WHEN the header of a DBF file fits in the input and no bytes remain after Record_End, THE Parser SHALL return a warning Diagnostic with code `DBF_EOF_MARKER_MISSING`.
3. THE Parser SHALL set `offset` of the `DBF_EOF_MARKER_MISSING` Diagnostic to Record_End, as an absolute offset into the input.
4. THE Parser SHALL set `expected` of the `DBF_EOF_MARKER_MISSING` Diagnostic to a text naming the byte `0x1A` at Record_End.
5. THE Parser SHALL set `found` of the `DBF_EOF_MARKER_MISSING` Diagnostic to a text stating that the input ends at Record_End.
6. WHEN the header of a DBF file fits in the input and the byte at Record_End is `0x1A`, THE Parser SHALL return no `DBF_EOF_MARKER_MISSING` Diagnostic.
7. WHEN bytes remain at Record_End and the first of them is not `0x1A`, THE Parser SHALL return the existing `DBF_RECORD_TRUNCATED` Diagnostic and SHALL return no `DBF_EOF_MARKER_MISSING` Diagnostic.
8. WHILE the header of a DBF file does not fit in the input, THE Parser SHALL return no `DBF_EOF_MARKER_MISSING` Diagnostic.
9. WHEN the Parser returns `DBF_EOF_MARKER_MISSING`, THE Parser SHALL return every record that is fully present, and the result SHALL have `ok: true`.
10. THE Parser SHALL leave the codes, offsets, `expected` texts, and `found` texts of all other Diagnostics unchanged.

### Requirement 2: Explanation of the new code

**User Story:** As a bookkeeper, I want the verification report to explain a missing end-of-file marker in plain words, so that I know whether the missing marker affects my data.

#### Acceptance Criteria

1. THE Explanation_Registry SHALL contain an entry for `DBF_EOF_MARKER_MISSING` with the fields `meaning`, `effect`, and `action`.
2. THE `meaning` of the `DBF_EOF_MARKER_MISSING` entry SHALL state that the file ends without the end-of-file marker that follows the last record.
3. THE `effect` of the `DBF_EOF_MARKER_MISSING` entry SHALL state that all complete records were returned and that the file may have been cut short after its last record.
4. THE `action` of the `DBF_EOF_MARKER_MISSING` entry SHALL state that the row count should be compared with another source, and that a complete copy of the file should be obtained if the row count differs.
5. THE `DBF_EOF_MARKER_MISSING` entry SHALL avoid the report terms banned by the verification-report spec, claims of correctness, exclamation marks, and emoji.
6. WHEN a Report contains a `DBF_EOF_MARKER_MISSING` Diagnostic, THE Report_Builder SHALL include that code in `diagnosticSummary` with its registered explanation.

### Requirement 3: Truncation tests require the warning

**User Story:** As a maintainer, I want the test suite to demand a diagnostic whenever trailing bytes are cut, so that a regression in the missing-marker warning fails a test.

#### Acceptance Criteria

1. FOR ALL valid files written with an EOF_Marker and ALL cut points `n` with `n` below the file length, THE Exhumer SHALL return a Report with at least one Diagnostic, including the cut that removes only the EOF_Marker.
2. FOR ALL valid files written with an EOF_Marker, THE Parser SHALL return `DBF_EOF_MARKER_MISSING` with `offset` equal to the file length minus 1 WHEN the file is cut at that offset.
3. FOR ALL valid files written without an EOF_Marker and with at least one column, THE Parser SHALL return exactly one `DBF_EOF_MARKER_MISSING` Diagnostic.
4. FOR ALL valid files written with an EOF_Marker, THE Parser SHALL return no `DBF_EOF_MARKER_MISSING` Diagnostic.
5. THE test suite SHALL contain at least one test that triggers `DBF_EOF_MARKER_MISSING` and asserts on `code`, `offset`, `expected`, and `found`, without asserting on `message`.
6. THE test suite SHALL contain a named example test for a file whose only defect is a removed trailing `0x1A`.

### Requirement 4: Generators and golden files

**User Story:** As a maintainer, I want generated valid files to carry the EOF marker, so that round-trip properties do not report a warning on a file that is complete.

#### Acceptance Criteria

1. THE Test_Writer generators SHALL write the EOF_Marker for every generated valid file that has at least one column, unless the test requests its absence through an explicit option.
2. WHERE a test requests a valid file without an EOF_Marker, THE Test_Writer generators SHALL list `DBF_EOF_MARKER_MISSING` in `expected.warningCodes`.
3. WHILE a generated valid file has no columns, THE Test_Writer generators SHALL list `DBF_EOF_MARKER_MISSING` in `expected.warningCodes`, because a marker in that file would be read as a record (dbf-parser R6.3).
4. THE round-trip property SHALL continue to assert that the warning codes of a parsed valid file equal `expected.warningCodes`.
5. THE Golden_Files SHALL equal the output of the changed Parser, after a review of each changed line.
6. THE Golden_Files SHALL differ from their prior content only by Diagnostics, summaries, counts, and check totals that follow from `DBF_EOF_MARKER_MISSING`.

### Requirement 5: Diagnostic offset wording

**User Story:** As an auditor, I want the specification text for diagnostic offsets to match the behavior of the report, so that I can rely on the specification.

#### Acceptance Criteria

1. THE verification-report requirements SHALL state in requirement 10.5 that `offset` is copied unchanged when finite.
2. THE verification-report requirements SHALL state in requirement 10.5 that a Non_Finite_Offset is written as `-1` because the Report must be JSON-representable (requirement 2.2).
3. THE verification-report requirements SHALL state in requirement 10.5 that the check `DIAGNOSTIC_OFFSETS_WITHIN_BUFFER` evaluates the original offset and fails on a Non_Finite_Offset.
4. THE verification-report design SHALL repeat the amended wording in Property 12 and in the note that refers to the unchanged copy.
5. FOR ALL Diagnostics with a finite offset, THE Report_Builder SHALL write that offset unchanged into the Diagnostic entry.
6. FOR ALL Diagnostics with a Non_Finite_Offset, THE Report_Builder SHALL write `-1` into the Diagnostic entry, and THE check `DIAGNOSTIC_OFFSETS_WITHIN_BUFFER` SHALL have the outcome `failed`.
7. THE Report_Builder SHALL keep its current behavior for offsets, with no change to `packages/core/src/report/build.ts`.

### Requirement 6: Toolchain

**User Story:** As a maintainer, I want the full toolchain to pass, so that the change meets the workspace rules.

#### Acceptance Criteria

1. THE change SHALL leave `packages/core` free of `Buffer`, `node:*` imports, `throw` statements outside a converting try/catch, `any`, and `@ts-ignore`.
2. WHEN the change is complete, THE vitest suites for the Node and edge runtimes SHALL pass.
3. WHEN the change is complete, THE browser golden tests started by `npm run test:browser` in `packages/core` SHALL pass.
4. WHEN the change is complete, `tsc`, `eslint`, and `prettier --check` run from the repository root SHALL report no errors.
5. THE change SHALL weaken no existing property.
