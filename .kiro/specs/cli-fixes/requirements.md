# Requirements Document

## Introduction

Two defects in `packages/cli`. First, the summary lines print written file paths unescaped, so a path that holds a newline, a control character or an unpaired surrogate breaks the one-line summary, and a path that holds the separator `, ` cannot be told apart from two paths. Paths come from the input file name and `--out-dir`, which a bookkeeper may not control. Second, a DBF run reads the target file twice. This spec fixes both and changes nothing else. Output for ordinary paths and all memo lookup behaviour stay as they are.

## Glossary

- **CLI**: The command-line surface in `packages/cli`.
- **Summary_Line**: The single stdout line the CLI prints after a run. `formatSummaryLine` builds it for DBF input and `formatAccessSummaryLine` builds it for Access input.
- **Path_Token**: The text that represents one written path inside a Summary_Line.
- **Ordinary_Path**: A path with no control character, no unpaired surrogate, no `, ` sequence, no leading double quote and a length of at least one character.
- **Escaper**: The function `escapeControlAndSurrogates` exported by `@exhumed/core`.
- **Path_Separator**: The two-character sequence `, ` (comma, space) placed between Path_Tokens.
- **Quoted_Token**: A Path_Token wrapped in double quotes, in which each double quote and each backslash of the path is written as a doubled character, and the rest is escaped by the Escaper.
- **Usage_Error_Text**: The message that `formatUsageError` builds, written to stderr.
- **Memo_Note**: A line the CLI writes to stderr about memo sidecar ambiguity or an unreadable sidecar.
- **Target_File**: The input file named on the command line.
- **FsAccess**: The file-system seam in `packages/cli/src/fs-access.ts`.
- **Memo_Lookup**: The search for a `.dbt` or `.fpt` sidecar beside a DBF Target_File, including its notes and errors.

## Requirements

### Requirement 1: Summary-line path escaping

**User Story:** As a bookkeeper, I want the summary line to stay on one line and name every written file unambiguously, so that I can trust which files were written even when a file name came from an old system.

#### Acceptance Criteria

1. THE CLI SHALL build each Path_Token of a Summary_Line from the written path by applying the Escaper.
2. THE CLI SHALL emit a Summary_Line that contains no character in U+0000 to U+001F and no character in U+007F to U+009F.
3. WHEN a written path is an Ordinary_Path, THE CLI SHALL emit that path in the Summary_Line without change.
4. WHEN a written path contains the Path_Separator, THE CLI SHALL emit that path as a Quoted_Token.
5. WHEN the Escaper changes a written path, THE CLI SHALL emit that path as a Quoted_Token.
6. WHEN a written path begins with a double quote, THE CLI SHALL emit that path as a Quoted_Token.
7. WHEN a written path is the empty string, THE CLI SHALL emit that path as a Quoted_Token.
8. THE CLI SHALL emit Path_Tokens in the Summary_Line from which each written path can be recovered exactly, given the Summary_Line and the rule that tokens are separated by the Path_Separator.
9. WHEN the DBF Summary_Line is built from Ordinary_Paths, THE CLI SHALL emit the same bytes as before this change.
10. WHEN the Access Summary_Line is built from Ordinary_Paths, THE CLI SHALL emit the same bytes as before this change.
11. WHEN more than 10 paths are written for an Access file, THE CLI SHALL apply Path_Token formatting to the 10 printed paths and keep the existing count of omitted paths.

### Requirement 2: Escaped paths in messages

**User Story:** As a bookkeeper, I want error and note messages that quote a path to stay readable on the terminal, so that a strange file name cannot scramble or hide the message.

#### Acceptance Criteria

1. THE CLI SHALL apply the Escaper to the expected text and the found text that Usage_Error_Text carries, so that the message keeps its fixed two-line form of one `Usage error. Expected: ... Found: ....` line followed by the line `Run with --help for usage.`.
2. THE CLI SHALL apply the Escaper to every Memo_Note before writing the note to stderr, so that each note occupies one line.
3. WHEN the expected text and the found text hold only printable ASCII characters, THE CLI SHALL emit Usage_Error_Text with the same bytes as before this change.
4. WHEN a Memo_Note holds only printable ASCII characters, THE CLI SHALL emit the note with the same bytes as before this change.
5. THE CLI SHALL leave the path strings it passes to FsAccess unchanged.

### Requirement 3: Single read of the target

**User Story:** As a bookkeeper, I want each input file read once, so that a run does less work and sees one consistent copy of the file.

#### Acceptance Criteria

1. WHEN the CLI runs on a DBF Target_File, THE CLI SHALL call FsAccess `readFile` for the Target_File exactly once.
2. WHEN the CLI runs on an Access Target_File, THE CLI SHALL call FsAccess `readFile` for the Target_File exactly once.
3. WHEN the CLI runs on an Access Target_File, THE CLI SHALL call neither FsAccess `readDir` nor FsAccess `readFile` for a memo sidecar.
4. WHEN the CLI runs on a DBF Target_File, THE CLI SHALL perform the Memo_Lookup with the same matching rules, notes and errors as before this change.
5. IF FsAccess cannot read the Target_File, THEN THE CLI SHALL report the same error text and the same exit code as before this change.
6. WHEN the CLI runs on any readable Target_File, THE CLI SHALL write the same output files, with the same bytes, as before this change.
7. THE CLI SHALL keep the exported function `locateInputs` with its existing parameters and results.
