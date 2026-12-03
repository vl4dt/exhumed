# Requirements Document

## Introduction

`packages/cli` is a Node.js command-line program that exhumes a `.dbf` file on
the local filesystem. It reads the `.dbf` file and, if present, its memo
sidecar (`.dbt` or `.fpt`), calls `@exhumed/core`, and writes three outputs to
disk: a normalized table, a verification report as JSON, and the same report
rendered as text. The table is never written without its report. The CLI
performs no network access and records no telemetry. It supports `.dbf` only;
`.mdb`/`.accdb` is a later spec's concern.

This is the first spec for `packages/cli`. The package does not exist yet in
the repository.

## Glossary

- **CLI**: The command-line program defined by this spec, published as
  `packages/cli`, invoked as `exhumed <dbf-path> [options]`.
- **Core**: The published surface of `@exhumed/core`: `exhumeDbf`,
  `buildReport`, `renderReportText`, and the `Exhumation`/`Report`/`DbfTable`
  types.
- **Target_File**: The `.dbf` file path given on the command line.
- **Memo_Sidecar**: The `.dbt` or `.fpt` file the CLI locates next to
  Target_File by matching its base name case-insensitively.
- **Exhumation**: The value `exhumeDbf` returns: `{ ok, table, report }`.
- **Table_Writer**: The CLI component that renders an `Exhumation`'s `table`
  field as CSV text.
- **Report_Writer**: The CLI component that writes a `Report` as JSON text
  and as the text `renderReportText` produces.
- **Output_Set**: The three files the CLI writes for one run: the table CSV,
  the report JSON, and the report text.
- **Run_Outcome**: One of `RECOVERED_CLEAN`, `RECOVERED_WITH_WARNINGS`,
  `UNREADABLE`, or `USAGE_ERROR`, computed by the CLI from an Exhumation and
  from argument parsing, and used to select the process exit code.
- **Overwrite_Flag**: The command-line flag `--force` that permits the CLI to
  replace an existing output file.
- **Stem**: The base name of Target_File with its final extension removed,
  used to derive default Output_Set file names.

## Requirements

### Requirement 1: Locate and read input files

**User Story:** As a bookkeeper, I want to point the CLI at a `.dbf` file and have it find the matching memo file on its own, so that I do not have to know the internal file layout.

#### Acceptance Criteria

1. THE CLI SHALL accept exactly one positional argument naming Target_File.
2. WHEN Target_File does not exist or cannot be read, THE CLI SHALL report Run_Outcome `USAGE_ERROR` naming Target_File and the reason, and SHALL write no Output_Set file.
3. WHEN Target_File exists and is readable, THE CLI SHALL read its full contents into a `Uint8Array` and pass it to Core.
4. WHEN a file in Target_File's directory matches Stem followed by `.dbt` or `.fpt`, compared case-insensitively, THE CLI SHALL read that file's full contents into a `Uint8Array` and pass it to Core as the memo argument.
5. IF more than one file in Target_File's directory matches Stem followed by `.dbt` or `.fpt` case-insensitively, THEN THE CLI SHALL pass the lexicographically first matching file name to Core as the memo argument and SHALL record a diagnostic-style note of the ambiguity in the report's plain-text rendering preface.
6. WHEN no file in Target_File's directory matches Stem followed by `.dbt` or `.fpt` case-insensitively, THE CLI SHALL call Core without a memo argument.
7. IF a matched Memo_Sidecar exists but cannot be read, THEN THE CLI SHALL call Core without a memo argument and SHALL record a note of the unreadable sidecar in the report's plain-text rendering preface.
8. THE CLI SHALL perform no network access while locating or reading files.

### Requirement 2: Produce the table and the report together

**User Story:** As a bookkeeper, I want every converted table to come with a verification report, so that I never receive data without a record of what was checked.

#### Acceptance Criteria

1. WHEN Target_File and an optional Memo_Sidecar have been read, THE CLI SHALL call Core's `exhumeDbf` exactly once with their bytes.
2. WHEN the Exhumation has `ok: true`, THE CLI SHALL write all three Output_Set files: the table CSV, the report JSON, and the report text.
3. WHEN the Exhumation has `ok: false`, THE CLI SHALL write the report JSON and the report text, and SHALL write no table CSV file.
4. THE CLI SHALL NOT write a table CSV file in any run where the report JSON file was not also written.
5. THE CLI SHALL write the report JSON file as the unmodified `Report` value from the Exhumation, serialized with `JSON.stringify` and no field added, removed, or renamed.
6. THE CLI SHALL write the report text file as the unmodified return value of Core's `renderReportText` called with the Exhumation's report.

### Requirement 3: Render the table as CSV without losing distinctions

**User Story:** As a bookkeeper, I want the exported table to distinguish a blank value from a zero and from a true empty string, so that I do not misinterpret recovered data.

#### Acceptance Criteria

1. THE Table_Writer SHALL write one CSV header row naming every column in the table, in column order, followed by one row per table row, in row order.
2. THE Table_Writer SHALL include a leading column named `_deleted` whose value is `1` when a row's `deleted` flag is `true` and `0` when it is `false`.
3. WHEN a column value is `null`, THE Table_Writer SHALL write the empty CSV field with no quotes.
4. WHEN a column value is the number `0`, THE Table_Writer SHALL write the field `0`.
5. WHEN a column value is the empty string `""`, THE Table_Writer SHALL write a pair of double quotes (`""`) so the field is distinguishable from the `null` field in the parsed CSV.
6. WHEN a column value is a boolean, THE Table_Writer SHALL write `true` or `false`.
7. WHEN a column value is a `Uint8Array`, THE Table_Writer SHALL write the value as an unquoted-safe text token that encodes the raw bytes losslessly, prefixed so it is distinguishable from a decoded text value. A string value or column name that itself starts with `=RAW:` SHALL be written as a quoted field even when it contains no other special character, so that an unquoted `=RAW:` field is always a bytes token and a quoted `=RAW:` field is always text (Assumption 1).
8. WHEN a column value is a string containing a comma, a double quote, or a line break, THE Table_Writer SHALL wrap the field in double quotes and double every double quote inside it, per RFC 4180.
9. THE Table_Writer SHALL join fields with `,` and rows with `\r\n`, per RFC 4180.
10. FOR ALL table values accepted by the Table_Writer, writing the value to a CSV field and then parsing that field back with a CSV-quoting-aware reader implemented for this spec's tests SHALL produce a value that the CLI's own equality check treats as equivalent to the original, distinguishing `null`, `0`, and `""`.

### Requirement 4: Name and place output files predictably

**User Story:** As a bookkeeper, I want output files named after my input file and placed somewhere I choose, so that converting many files does not create confusing or colliding names.

#### Acceptance Criteria

1. WHERE no output option is given, THE CLI SHALL write Output_Set files named `{Stem}.csv`, `{Stem}.report.json`, and `{Stem}.report.txt` in Target_File's directory.
2. WHERE the option `--out-dir <dir>` is given, THE CLI SHALL write Output_Set files named `{Stem}.csv`, `{Stem}.report.json`, and `{Stem}.report.txt` inside `<dir>` instead of Target_File's directory.
3. IF an Output_Set file's path already exists and Overwrite_Flag was not given, THEN THE CLI SHALL report Run_Outcome `USAGE_ERROR` naming the existing path, and SHALL write no Output_Set file for that run.
4. WHERE Overwrite_Flag is given, THE CLI SHALL replace an existing Output_Set file at the computed path.
5. IF `--out-dir <dir>` is given and `<dir>` does not exist, THEN THE CLI SHALL create `<dir>` before writing Output_Set files.

### Requirement 5: Report outcomes with readable exit codes

**User Story:** As a bookkeeper, I want the program's exit code to tell me whether my data came through clean, came through with warnings, or could not be read, so that I can decide what to do next without reading a log file.

#### Acceptance Criteria

1. WHEN the Exhumation has `ok: true` and the report's `summary.warningCount` is `0`, THE CLI SHALL set Run_Outcome to `RECOVERED_CLEAN` and SHALL exit with code `0`.
2. WHEN the Exhumation has `ok: true` and the report's `summary.warningCount` is greater than `0`, THE CLI SHALL set Run_Outcome to `RECOVERED_WITH_WARNINGS` and SHALL exit with code `1`.
3. WHEN the Exhumation has `ok: false`, THE CLI SHALL set Run_Outcome to `UNREADABLE` and SHALL exit with code `2`.
4. IF the command-line arguments cannot be parsed, name no Target_File, name more than one Target_File, or fail validation in Requirement 1 or Requirement 4, THEN THE CLI SHALL set Run_Outcome to `USAGE_ERROR` and SHALL exit with code `64`.
5. THE CLI SHALL print a one-line summary to its standard output stating Run_Outcome and the paths of every Output_Set file written, using the terminology defined in product.md (`recovered`, `verified`, `unreadable`).
6. THE CLI SHALL NOT print an exclamation mark, an emoji, or any term from `BANNED_TERMS` (`packages/core/src/report/statement.ts`) in its own standard-output or standard-error text.

### Requirement 6: Readable messages for usage and file errors

**User Story:** As a bookkeeper, I want error messages written in plain language, so that I know what went wrong without reading source code.

#### Acceptance Criteria

1. WHEN Run_Outcome is `USAGE_ERROR`, THE CLI SHALL print a message to standard error stating what was expected and what was found, in the dry, archival tone specified by product.md, with no stack trace.
2. THE CLI SHALL print its usage message, listing the positional argument and every option, WHEN invoked with `--help` or with arguments that fail to parse.
3. THE CLI SHALL print its version string, read from `packages/cli/package.json` at build time, WHEN invoked with `--version`.

### Requirement 7: Operate locally with no network and no telemetry

**User Story:** As an MSP processing a client's abandoned database, I want assurance that the CLI never sends file contents anywhere, so that I can use it on confidential data.

#### Acceptance Criteria

1. THE CLI SHALL import no module that performs network I/O.
2. THE CLI SHALL send no data about Target_File, Memo_Sidecar, or their contents to any process other than the file system calls needed to read Target_File and Memo_Sidecar and to write Output_Set files.
3. THE CLI SHALL record no usage telemetry.

### Requirement 8: Depend only on Node built-ins and Core

**User Story:** As a maintainer, I want the CLI's dependency surface kept minimal, so that the package stays simple to audit and ship.

#### Acceptance Criteria

1. THE CLI's `package.json` `dependencies` field SHALL list only `@exhumed/core`.
2. THE CLI SHALL parse its command-line arguments using `node:util`'s `parseArgs`.
3. THE CLI SHALL perform all file-system access through `node:fs` and `node:path`.
4. THE CLI SHALL NOT import any package outside Node built-ins and `@exhumed/core` in its `src` directory.

## Assumptions

1. **Table output format is CSV.** The requirements-gathering step must pick one normalized-table format to specify precisely; CSV is chosen because it is the format bookkeepers already open in a spreadsheet, needs no second schema beyond RFC 4180, and `.dbf`'s own ecosystem (dBase, FoxPro) treats CSV as the standard interchange format. A later spec may add `--format json` or other formats; this spec defines CSV only. Raw-byte values (from `Uint8Array`, e.g. unparsed memo content or unrecognized field types) are written as a prefixed, lossless text token rather than decoded, because CSV has no byte-string type; this is why Requirement 3.7 exists and why the report (which already flags such columns `lossy` with reason `UNINTERPRETED_BYTES` or `MEMO_RETURNED_AS_BYTES`) is the authority on whether information was lost, not the CSV file itself. Because a text value may itself begin with `=RAW:`, the writer quotes every string value and column name that starts with `=RAW:` (decision made by the orchestrator on the user's behalf): an unquoted `=RAW:` cell is always a bytes token, and a quoted one is always text. Header names follow the same rule as string values.
2. **Default output location is next to the input file.** Writing `{Stem}.csv`, `{Stem}.report.json`, `{Stem}.report.txt` beside Target_File by default, with `--out-dir` as the only override, matches how the comparable `dbf2csv`/`mdbtools` command-line tools behave and avoids requiring an option for the common case of converting one file at a time.
3. **Overwrite protection defaults on.** Refusing to overwrite an existing Output_Set file unless `--force` is given protects a bookkeeper from silently destroying a previous conversion's report when re-running the tool; this matches the no-destructive-action-without-confirmation principle.
4. **Exit code scheme.** `0` (clean), `1` (recovered with warnings), `2` (unreadable), `64` (usage error, the traditional `EX_USAGE` value from BSD `sysexits.h`) was chosen so that shell scripts invoking the CLI in bulk can distinguish "proceed," "proceed but check the report," "this file needs a different tool," and "the command itself was wrong," which are four different responses a script or operator would take.
5. **Memo sidecar matching is case-insensitive exact-stem match only.** The CLI does not search subdirectories or accept an explicit memo path option in this spec; if a project later needs an explicit override, that is a follow-up requirement.
