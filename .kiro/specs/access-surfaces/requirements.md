# Requirements Document

## Introduction

Exhumed's Access parser (`exhumeAccess` in `@exhumed/core`) parses a `.mdb`/`.accdb`
file into an `AccessDatabase`, a file-level `AccessFileReport` (schema version 2), and
one per-table `Report` (schema version 1) per `AccessTable`, in table order. None of
this is reachable from the CLI or the MCP server yet, and there is no plain-text
renderer for `AccessFileReport` (`renderReportText` only renders schema-version-1
`Report`s).

This spec wires the finished Access parser into both surfaces:

1. `packages/core`: a plain-text renderer for `AccessFileReport`.
2. `packages/cli`: dispatch between `.dbf` and Access input, and a multi-table output
   set (one CSV and one pair of reports per table, plus one file-level report pair).
3. `packages/mcp`: an Access-aware tool, a bounded per-table preview, and an optional
   on-disk output set.
4. A single, dependency-respecting place for the table-name-to-filename mapping both
   surfaces use.

Scope is wiring and rendering only. The Access parser itself (`packages/core/src/access*`,
`packages/core/src/report/access-*`) is unchanged by this spec.

## Glossary

- **Access_File**: A `.mdb` or `.accdb` file on the local filesystem (Jet3, Jet4, or
  ACE engine), identified by its page-0 engine name, `"Standard Jet DB"` or
  `"Standard ACE DB"` (R1, access-parser spec), not by extension alone.
- **Dbf_File**: A `.dbf` file, as defined by the existing `cli`/`mcp` specs.
  Dbf_File and Access_File are mutually exclusive classifications of one input file.
- **Table_Name**: The `name` field of an `AccessFileReportTable` entry (equivalently
  `AccessTable.name`): the Access table name as stored in the file. May contain
  spaces, punctuation, Unicode characters, be a Windows reserved device name
  (`CON`, `PRN`, `AUX`, `NUL`, `COM1`-`COM9`, `LPT1`-`LPT9`), or collide with another
  Table_Name after sanitizing.
- **Table_Slug**: The sanitized, deterministic, collision-free filename stem the
  System derives from a Table_Name and its table index, used to name that table's
  output files.
- **Naming_Manifest**: The ordered list, in table order, that records each
  Table_Name's resulting Table_Slug, carried in the file-level report output (not a
  separate file) so a bookkeeper can match an output file back to its Access table.
- **File_Report**: The `AccessFileReport` for one Access_File.
- **Table_Report**: One element of `AccessExhumation.tableReports`: a `Report` for
  one Access table.
- **Output_Set**: For one input file, every file the CLI or the MCP `outputDir`
  option writes for it: for a Dbf_File, the existing three files; for an Access_File,
  one CSV, one report JSON, and one report text file per table, plus one file-level
  report JSON and one file-level report text file.
- **CLI**: The `packages/cli` program, extended by this spec to dispatch and to write
  a multi-file Output_Set for an Access_File.
- **MCP_Server**: The `packages/mcp` program, extended by this spec with Access
  support.
- **Exhume_Tool**: The MCP tool a Client calls to exhume a file. This spec decides
  (Assumption 3) whether this is the existing `exhume_dbf` tool, extended, or a new
  `exhume_access` tool.
- **Render_Tool**: The MCP tool a Client calls to render a report as text. This spec
  decides (Assumption 3) whether `render_report` is extended to accept either report
  kind or a new tool is added.
- **File_Outcome**: One of `RECOVERED_CLEAN`, `RECOVERED_WITH_WARNINGS`,
  `UNREADABLE`, computed for an Access_File from the File_Report and every
  Table_Report (Requirement 9).

## Requirements

### Requirement 1: Render an Access file-level report as text

**User Story:** As a bookkeeper, I want the file-level facts about an Access
conversion in a plain-text report, so that I can read what the tool found without
opening JSON.

#### Acceptance Criteria

1. THE System SHALL export a function `renderAccessFileReportText(fileReport:
   AccessFileReport): string` from `packages/core/src/report/render.ts` (or a sibling
   module in `packages/core/src/report/`) and from the package root
   (`packages/core/src/index.ts`).
2. THE Render_Function SHALL produce text using LF line endings only, with no tab
   character, no ANSI escape sequence, and no timestamp, matching `renderReportText`'s
   existing rules (R14.9, R14.13 of the verification-report spec).
3. THE Render_Function SHALL write the `statement` field first, exactly as
   `renderReportText` writes it first for a `Report`.
4. THE Render_Function SHALL write, after the statement, the file's source facts
   (engine, format byte, page size, encryption, input byte length and digest), the
   encoding facts (codepage number and text encoding), a summary of the tables
   (`AccessFileReportTable` list: index, name, row count, diagnostic count), the
   skipped objects grouped by `type`, and the file-level diagnostics, in that fixed
   order.
5. WHEN a file-level diagnostic's `code` is a registered `DiagnosticCode` THEN THE
   Render_Function SHALL look up its explanation through the same explanation
   registry `renderReportText` uses (`explanationFor` in
   `packages/core/src/report/explanations.ts`) and write its meaning, effect, and
   action.
6. THE Render_Function SHALL pass every string value read from the Access_File
   (table names, skipped-object names, diagnostic message/expected/found text)
   through the same control-character-and-surrogate escaping `renderReportText` uses
   (`escapeControlAndSurrogates`), never writing an unescaped control character or
   unpaired surrogate.
7. IF the `AccessFileReport` argument has an unexpected shape (for example, after a
   caller constructs or mutates one by hand) THEN THE Render_Function SHALL return
   the same fixed fallback text style `renderReportText` returns on a malformed
   `Report`, and SHALL NOT throw.
8. FOR ALL valid `AccessFileReport` values, calling the Render_Function twice on
   deeply equal inputs SHALL produce identical strings (determinism, no
   wall-clock-derived or random content).
9. THE Render_Function SHALL NOT write any word from Core's `BANNED_TERMS` list,
   except where that word occurs inside text copied verbatim from the Access_File
   (table name, skipped-object name, or diagnostic text), matching the existing
   exemption rule for `renderReportText`.

### Requirement 2: Classify an input file as Access or DBF

**User Story:** As a bookkeeper, I want to point the CLI or the MCP server at a file
without telling it which parser to use, so that I do not have to know the file's
internal format.

#### Acceptance Criteria

1. WHEN the CLI or the MCP_Server receives an input file THEN THE System SHALL read
   bytes 0x04 through 0x12 (15 bytes) of the file and classify it as an Access_File
   WHEN those bytes equal the ASCII text `"Standard Jet DB"` or `"Standard ACE DB"`,
   and as a Dbf_File otherwise.
2. THE System SHALL use the Target_File's extension (`.mdb`, `.accdb` versus `.dbf`)
   as a hint for error messages and for locating a Memo_Sidecar only, never as the
   sole basis for choosing a parser.
3. WHEN an input file is classified as an Access_File THEN THE System SHALL NOT look
   for or read a Memo_Sidecar (`.dbt`/`.fpt`) for that file, because Access has no
   memo sidecar.
4. IF an input file is shorter than 19 bytes (so the engine-name field cannot be
   fully read) THEN THE System SHALL classify it as a Dbf_File and let `exhumeDbf`'s
   own header-length diagnostics describe the failure, so every input file reaches
   some parser and some diagnostic.

### Requirement 3: Derive a deterministic, collision-free filename per table

**User Story:** As a bookkeeper converting an Access file with unusual table names, I
want every table's output files named safely and distinctly, so that I can find each
table's CSV and report on disk regardless of what characters its name contains.

#### Acceptance Criteria

1. THE System SHALL expose a pure function, taking the ordered list of Table_Names
   (or `AccessFileReportTable` entries) for one Access_File and returning one
   Table_Slug per table in the same order, placed in `packages/core` (a pure function,
   no I/O, consistent with tech.md's core-has-zero-dependencies rule) so that
   `packages/cli` and `packages/mcp` both call it without either depending on the
   other.
2. FOR ALL lists of Table_Names, the Naming_Function SHALL return one Table_Slug per
   input table, in the same order as the input (no table is dropped, reordered, or
   duplicated in the output).
3. FOR ALL lists of Table_Names, every character of every returned Table_Slug SHALL
   be an ASCII letter, digit, hyphen, or underscore, so the slug is safe as a
   filename stem on Windows, macOS, and Linux without further escaping.
4. FOR ALL lists of Table_Names, every returned Table_Slug SHALL be 128 characters or
   fewer (bounded length), independent of the length of the source Table_Name.
5. FOR ALL lists of Table_Names, every pair of distinct table indices SHALL receive
   distinct Table_Slugs (collision-free), including when two Table_Names are equal,
   differ only in characters the sanitizer strips, differ only in letter case, or
   sanitize to a Windows reserved device name. Distinctness SHALL be judged
   case-insensitively (ASCII-lowercased comparison), because macOS and Windows
   filesystems fold case.
6. FOR ALL lists of Table_Names, calling the Naming_Function twice with the same
   input list SHALL return the same list of Table_Slugs (deterministic; no
   dependency on Set/Map iteration order, locale, or wall clock).
7. THE System SHALL record, for each table, its index, its original Table_Name, and
   its resulting Table_Slug as the Naming_Manifest, carried as an added field on the
   values the CLI and MCP compute from `AccessFileReportTable` entries (not a new
   core report field; see Design for placement), so a bookkeeper can match a
   `{slug}.csv` file back to the Access table that produced it by reading the
   file-level report text or JSON that the CLI and MCP already write.

### Requirement 4: Write a complete, correctly named output set for a multi-table Access file (CLI)

**User Story:** As a bookkeeper, I want one command to convert every table in an
Access file to CSV with its own verification report, so that I can hand each table's
output to whoever needs it.

#### Acceptance Criteria

1. WHEN the CLI exhumes an Access_File THEN THE CLI SHALL write, for each table in
   `tableReports`, one CSV file and one report JSON file and one report text file
   named from that table's Table_Slug, plus one file-level report JSON file and one
   file-level report text file named from the Target_File's Stem, all in the
   directory Requirement 4 of the `cli` spec already selects (`--out-dir` or the
   input file's directory).
2. THE CLI SHALL NOT write a table's CSV file unless that table's report JSON and
   report text files are also written in the same run, preserving the existing
   never-a-table-without-its-report rule for every table of a multi-table file.
3. WHEN the Access_File fails to parse (`exhumeAccess` returns `ok: false`) THEN THE
   CLI SHALL write only the file-level report JSON and report text files (outcome
   `UNREADABLE`), and SHALL NOT write any table CSV or table report file.
4. THE CLI SHALL check every path in the computed Output_Set for existence before
   writing any of them and, without `--force`, SHALL write none of them when any one
   already exists (all-or-nothing overwrite protection extended from one file's
   Output_Set to the whole multi-file Output_Set), naming the first existing path
   found in the refusal message.
5. THE CLI SHALL print, after a successful write, one stdout summary line stating the
   File_Outcome, the number of tables recovered, and the number of files written,
   followed by at most 10 of the written paths and, WHEN more than 10 files were
   written, a trailing count of how many further paths were omitted, so a bookkeeper
   converting a file with many tables is not flooded with output.
6. THE CLI SHALL reuse `tableToCsv` and the raw-bytes-token/quoting rules
   (`packages/cli/src/csv/write-csv.ts`) unchanged for every per-table CSV; this spec
   adds no new CSV encoding rule.

### Requirement 5: Compute an exit code for a multi-table Access result (CLI)

**User Story:** As a bookkeeper running the CLI in a batch script, I want one exit
code per Access file that reflects the worst outcome across the whole file, so that
my script can react correctly without reading every table's report.

#### Acceptance Criteria

1. IF `exhumeAccess` returns `ok: false` for the Target_File THEN THE CLI SHALL exit
   with code 2 (unreadable), matching the existing Dbf_File `UNREADABLE` exit code.
2. IF `exhumeAccess` returns `ok: true` and the File_Report's `summary.warningCount`
   is greater than 0, or any Table_Report's `summary.warningCount` is greater than 0
   THEN THE CLI SHALL exit with code 1 (recovered with warnings).
3. IF `exhumeAccess` returns `ok: true` and the File_Report's `summary.warningCount`
   is 0 and every Table_Report's `summary.warningCount` is 0 THEN THE CLI SHALL exit
   with code 0 (clean).
4. THE CLI SHALL continue to exit with code 64 for a usage error and SHALL NOT call
   `exhumeAccess` or `exhumeDbf` when argument parsing fails, matching the existing
   Dbf_File behavior.

### Requirement 6: Exhume an Access file through an MCP tool call

**User Story:** As an operator of an AI agent, I want to call one tool to inspect an
Access file's tables, so that the agent can read verified data from a format Access
itself can no longer open.

#### Acceptance Criteria

1. THE MCP_Server SHALL expose Access exhumation through the Exhume_Tool (name and
   extension-versus-new-tool decision recorded in Requirement 10/Assumption 3), which
   SHALL accept a path, apply the same path-safety checks (`resolveRealPathWithinRoot`,
   Allowed_Root clamp) the existing `exhume_dbf` path handling uses, and SHALL classify
   the file per Requirement 2 before choosing `exhumeAccess` or `exhumeDbf`.
2. WHEN the Exhume_Tool is called against an Access_File without `outputDir` THEN THE
   MCP_Server SHALL return the File_Report, the Naming_Manifest, and a bounded preview
   of one table, selected by a `table` input parameter (by Table_Name or by index);
   WHEN `table` is omitted THEN THE MCP_Server SHALL preview the first table in
   `tableReports` order.
3. THE MCP_Server SHALL NOT return a Table_Report or a table preview inline for every
   table of a multi-table Access_File in one response; a Client wanting another
   table's preview SHALL call the Exhume_Tool again with a different `table` value.
4. THE MCP_Server SHALL bound a single table preview to at most 50 rows and to a
   serialized size such that the whole tool response (File_Report, Naming_Manifest,
   notes, and preview together) stays within the existing 1 MiB response-size bound
   `packages/mcp/src/preview.ts` already enforces for `.dbf` previews.
5. WHEN the requested `table` value does not match any table's Table_Name or index
   THEN THE MCP_Server SHALL return a Tool_Error naming the supplied value and SHALL
   NOT call `exhumeAccess` a second time or crash.

### Requirement 7: Write an on-disk output set for an Access file through MCP

**User Story:** As an operator of an AI agent working on a bookkeeper's machine, I
want the agent to write the full converted tables to a directory I chose, so that the
bookkeeper can open them without going through the agent's chat window.

#### Acceptance Criteria

1. WHEN the Exhume_Tool is called against an Access_File with an `outputDir`
   parameter THEN THE MCP_Server SHALL write the same Output_Set Requirement 4
   defines for the CLI (one CSV, one report JSON, one report text per table, plus one
   file-level report JSON and text) inside `outputDir`, using the same Naming_Function
   as the CLI.
2. THE MCP_Server SHALL reject an `outputDir` that resolves outside Allowed_Root with
   the existing outside-root Tool_Error, and SHALL reject an `outputDir` that does not
   already exist with the existing output-directory-missing Tool_Error, without
   creating it, matching the existing single-file `outputPath` checks.
3. THE MCP_Server SHALL reject a final path component that is a symbolic link with the
   existing symlink-refusal Tool_Error, checked for every file the Output_Set would
   write, before writing any of them.
4. WITHOUT an `overwrite: true` input THEN THE MCP_Server SHALL refuse to write the
   Output_Set when any one of its files already exists, naming the first existing
   path, and SHALL write none of the Output_Set's files (all-or-nothing, matching
   Requirement 4.4's CLI rule).
5. WHEN the Exhume_Tool call with `outputDir` succeeds THEN THE MCP_Server SHALL
   return the File_Report, the Naming_Manifest, and the count and total byte size of
   files written, and SHALL NOT include a table preview in that response.

### Requirement 8: Mirror the Access report schemas in zod with a compile-time equality check

**User Story:** As a maintainer, I want the MCP server's input/output validation to
stay in lockstep with Core's Access report types, so that a change to Core's types
that the MCP schemas do not yet reflect fails the build instead of passing silently
wrong data to a Client.

#### Acceptance Criteria

1. THE MCP_Server SHALL define a zod schema mirroring `AccessFileReport` and a zod
   schema mirroring `AccessExhumation`'s shape used in tool output, in
   `packages/mcp/src/schemas.ts`, alongside the existing `ReportSchema` mirror.
2. THE MCP_Server SHALL define a compile-time type equality assertion between
   `z.infer` of each new schema and the corresponding Core type, using the same
   `Identical`/`AssertEqual` pattern `schemas.ts` already uses for `ReportSchema` and
   `Report`, so a field added to, removed from, or retyped in `AccessFileReport`
   without a matching schema change fails `tsc`, not a test run.
3. THE MCP_Server SHALL validate every Exhume_Tool output against its output schema
   (`outputSchema` in `registerTool`), matching the existing `exhume_dbf` registration
   pattern.

### Requirement 9: Render either report kind as text through MCP

**User Story:** As an operator of an AI agent, I want to render either a `.dbf`
table's report or an Access file's report as text through the same kind of tool call,
so that I do not need to know in advance which format produced a given report.

#### Acceptance Criteria

1. THE MCP_Server SHALL expose rendering an `AccessFileReport` as text through the
   Render_Tool (decision recorded in Requirement 10/Assumption 3: extend
   `render_report` to accept either report kind, or add a new tool), calling
   Requirement 1's `renderAccessFileReportText` exactly once per call and returning
   its result unmodified as the sole text block, mirroring how `handleRender` already
   calls `renderReportText` for a `Report`.
2. IF the Render_Tool's input matches neither the `Report` schema nor the
   `AccessFileReport` schema THEN THE MCP_Server SHALL return the existing
   not-a-recognized-report Tool_Error and SHALL NOT call either render function.

### Requirement 10: Keep every new MCP error message dry and free of banned terms

**User Story:** As a bookkeeper reading an agent's output, I want Access-related
errors from the MCP server written in the same dry, literal tone as every other
error, so that nothing in the output overstates what happened.

#### Acceptance Criteria

1. THE MCP_Server SHALL define every new error summary (table not found, output
   directory checks for the Access Output_Set) as a fixed template string in
   `packages/mcp/src/errors.ts`, following the existing `ERROR_SUMMARIES` pattern:
   no string interpolates a thrown error's message or stack, and no string contains
   an exclamation mark, an emoji, or a Core `BANNED_TERMS` word.
2. THE MCP_Server's existing lint-rule and banned-term test coverage (`errors.property.test.ts`,
   `render-reject.property.test.ts` and siblings) SHALL be extended to run its checks
   against every new fixed template string added for this spec.

## Assumptions

1. **Classification reads bytes, not the extension.** The access-parser spec's own
   header check already compares bytes 0x04-0x12 against the two known engine-name
   strings (`packages/core/src/access/header.ts`, `ENGINE_NAME_OFFSET = 0x04`,
   `ENGINE_NAME_LENGTH = 15`). Reading the same 15 bytes before dispatch, rather than
   trusting `.mdb`/`.accdb`/`.dbf`, means a mis-renamed file still gets the right
   parser and nothing in `cli`/`mcp` duplicates or drifts from the parser's own
   definition of "is this an Access file." The extension remains useful only for
   choosing whether to look for a Memo_Sidecar and for phrasing a usage message.

2. **Multi-table output uses one CSV/report-pair per table, not one combined file.**
   A bookkeeper needs each table openable on its own in a spreadsheet, and Access
   tables frequently differ in shape, so one CSV per table (matching the existing
   single-table Dbf_File behavior, just repeated per table) was chosen over
   concatenating tables into one CSV or one JSON array of tables. The file-level
   report is a genuinely separate artifact (it describes facts no single table owns:
   engine, encoding, skipped objects) and is written once per file, not once per
   table.

3. **MCP exposes Access through a new `exhume_access` tool and a `render_report`
   extended to accept either report kind**, rather than overloading `exhume_dbf`.
   `exhume_dbf`'s name, description, and input/output schema are part of its already
   -shipped contract (`.kiro/specs/mcp/tasks.md`, task 16, already closed); changing
   what `dbfPath` means out from under an existing Client, or adding Access-only
   fields to `ExhumeOutput`, would be a silent behavior change for every existing
   caller. A new, separately named `exhume_access` tool is clearer for an LLM client
   choosing a tool by name and description, and needs its own input shape anyway
   (`table` selector, no `memoPath`). `render_report`, by contrast, already takes one
   opaque `report` object and returns one text block; its output never depended on
   which kind of report was passed in, so widening its input schema to a union of
   `Report` and `AccessFileReport` is backward compatible for every existing caller
   that passes a `Report`.

4. **The table-naming function lives in `packages/core`.** It is a pure function
   (Table_Name list in, Table_Slug list out) with no filesystem access, which
   `tech.md`'s "core is allowed: pure function, no I/O" rule for this feature permits
   even though core's stated scope is parsing, normalization, and verification
   reports. Placing it in `packages/core/src/report/` (alongside
   `access-file-report.ts`) instead of duplicating it in both `packages/cli` and
   `packages/mcp`, or adding a `packages/cli` dependency to `packages/mcp` (or vice
   versa), keeps the two surfaces' filenames identical for the same input without
   violating the module-boundary rule that dependencies point toward core only.

5. **The Naming_Manifest is carried in the output, not as a separate manifest file.**
   Both the CLI's `{stem}.report.json`/`.report.txt` and the MCP's File_Report
   response already exist and are read first by a bookkeeper or agent orienting
   themselves; adding the per-table Table_Slug there (as an added field alongside
   `AccessFileReportTable.name`, computed by the CLI/MCP layer rather than by core's
   report builder, since core's `AccessFileReport` schema itself is out of scope for
   this spec) avoids introducing a fourth kind of output file that could itself be
   missing or stale.

6. **Exit-code "worst outcome" ranks UNREADABLE above RECOVERED_WITH_WARNINGS above
   RECOVERED_CLEAN**, matching the existing single-table scheme's ordering and the
   `sysexits.h`-inspired rationale already recorded in the `cli` spec's Assumption 4:
   a script scanning many Access files should treat any file it could not read at all
   as worse than one it read with warnings.

7. **The CLI's 10-path cap on the summary line is a new, Access-only constant.** The
   existing single-table summary line never omits a path because it writes at most
   three files; a 10-path cap (with an explicit count of the remainder) is chosen as
   a round number large enough to show every file of a typical small Access file
   (under ~8 tables) while still bounding output for a file with hundreds of tables.

8. **Password-protected/encrypted Access files are refused, not decrypted.** The
   access-parser spec already detects encryption and reports it; this spec adds no
   new handling beyond passing that existing outcome through to the file-level report
   and the CLI/MCP summary, per product.md's non-goals and this task's stated
   out-of-scope item 7.
