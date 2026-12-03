# Requirements Document

## Introduction

`packages/web` is the browser surface of Exhumed. It is a static single-page app built
with Vite, React, and TypeScript `strict`. A bookkeeper picks or drops one `.dbf`,
`.mdb`, or `.accdb` file, optionally adds a memo sidecar for a `.dbf` file, and receives
the same Output_Set the CLI writes, with the same file names and the same bytes: for a
dBase file, `{stem}.csv`, `{stem}.report.json`, and `{stem}.report.txt`; for an Access
file, the file-level report pair plus a CSV and a report pair per table. The files are
offered one at a time and as one ZIP archive. The app also shows the verification report
and a bounded row preview on screen.

Parsing runs in a Web Worker through `exhumeDbf` and `exhumeAccess` from `@exhumed/core`.
The app has no server code, makes no network request for file contents, and loads nothing
from a third party at run time. Fonts and images are bundled.

Three existing facts shape this spec:

1. The CSV serializer (`tableToCsv`, `encodeRawToken`) lives in `packages/cli/src/csv/`,
   and the JSON and text report assembly lives inline in `packages/cli/src/write.ts` and
   `access-write.ts`. The web app cannot import `packages/cli`. Byte parity is kept by
   moving these pure serializers into `packages/core` and having both surfaces call them
   (Requirement 6), following the `renderAccessFileReportOutput` precedent of the
   `access-surfaces` spec.
2. `explanationFor` (plain-language meaning, effect, and action for a diagnostic code) is
   not exported from `packages/core`. The file-level Access report carries no
   `diagnosticSummary`, so the web app needs it exported (Requirement 6).
3. `product.md` bans spooky copy, exclamation marks, emoji, and marketing adjectives. The
   Kiroween theme therefore lives in the visuals. Every UI string stays dry
   (Requirements 13 and 15).

Out of scope: any change to the DBF or Access parsers, to `Report` or `AccessFileReport`
schemas, to the MCP server, or to existing CLI behavior. The MCP server keeps its own
`csv.ts` copy; unifying it is a separate follow-up. Editing `tech.md` is out of scope.

## Glossary

- **Web_App**: The browser application in `packages/web` defined by this spec.
- **Core**: The `@exhumed/core` package.
- **CLI**: The `packages/cli` program. It is the reference for Output_Set names and
  contents. The Web_App never imports it.
- **Input_File**: The one `.dbf`, `.mdb`, or `.accdb` file the user selected.
- **Memo_File**: The optional `.dbt` or `.fpt` file the user selected for a Dbf_Input.
- **Dbf_Input**: An Input_File that Core's `classifyInput` classifies as `DBF`.
- **Access_Input**: An Input_File that Core's `classifyInput` classifies as `ACCESS`.
- **Intake_Tray**: The on-screen region where the user picks or drops files. It contains
  a native file input.
- **Exhume_Worker**: The Web Worker that runs `exhumeDbf` or `exhumeAccess` and builds the
  Output_Set.
- **Main_Thread**: The browser's UI thread.
- **Run**: One processing attempt, from the user starting it to a result, a failure, or a
  cancellation. Each Run has a numeric run id.
- **Stem**: The Input_File name with only its final extension removed, as the CLI derives
  it.
- **Safe_Stem**: The Stem after the Web_App replaces every character that is unsafe in an
  archive entry name (Requirement 5.4) with an underscore.
- **Output_File**: One file of the Output_Set: a name, a kind (`CSV`, `REPORT_JSON`, or
  `REPORT_TEXT`), a table index (or none, for the Access file-level pair), and its text.
- **Output_Set**: Every Output_File for one Input_File. For a Dbf_Input it is the CSV (when
  a table was produced), the report JSON, and the report text. For an Access_Input it is
  the file-level report pair plus, for each table, a CSV and a report pair.
- **Output_Group**: The Output_Files that belong to one table, or the file-level pair of an
  Access_Input. The download panel is organized by Output_Group.
- **Table_Slug**: The filename-safe table name that Core's `slugifyTableNames` derives.
- **Verdict**: One of `RECOVERED`, `RECOVERED WITH WARNINGS`, or `UNREADABLE`, derived
  from the reports by the same worst-outcome rule the CLI uses for its exit code.
- **Stamp**: The on-screen rendering of the Verdict as an archival stamp. Its text is the
  Verdict.
- **Report_View**: The on-screen presentation of the verification report.
- **Preview_Limit**: 50 rows.
- **Cell_Display_Limit**: 200 characters (Unicode code points) per previewed cell.
- **Diagnostic_Page_Size**: 100 diagnostics per page in the on-screen diagnostic list.
- **Size_Advisory_Threshold**: 33,554,432 bytes (32 MiB).
- **Size_Limit**: 536,870,912 bytes (512 MiB).
- **UI_Strings**: The single module in `packages/web/src/strings.ts` that holds every
  user-visible string and string template of the Web_App.
- **Design_Tokens**: The CSS custom properties defined in `packages/web/src/theme/tokens.css`.
- **Token_Pair**: A foreground token and background token that the Web_App uses together,
  listed with a required minimum contrast ratio.
- **ZIP_Writer**: The module in `packages/web` that builds a ZIP archive with the STORE
  method (no compression) and no third-party code.
- **Banned_Terms**: Core's `BANNED_TERMS` list.

## Requirements

### Requirement 1: Keep file contents in the browser

**User Story:** As a bookkeeper handling confidential client files, I want proof that the
app does not send my file anywhere, so that I can use it without breaching client
confidentiality.

#### Acceptance Criteria

1. THE Web_App SHALL be a static single-page app whose build output consists of one HTML
   file plus JavaScript, CSS, font, and image files, with no server-side code.
2. THE Web_App SHALL include in `index.html` of the built output a `Content-Security-Policy`
   meta tag whose directives are: `default-src 'none'`, `script-src 'self'`,
   `style-src 'self'`, `font-src 'self'`, `img-src 'self'`, `connect-src 'none'`,
   `worker-src 'self'`, `base-uri 'none'`, `form-action 'none'`, and `object-src 'none'`.
3. THE Web_App SHALL omit `unsafe-inline`, `unsafe-eval`, `*`, and every `http:` or
   `https:` source from the Content-Security-Policy.
4. THE Web_App SHALL contain no call to `fetch`, `XMLHttpRequest`, `WebSocket`,
   `EventSource`, or `navigator.sendBeacon` in its own source files.
5. THE Web_App SHALL contain no analytics, telemetry, error-reporting, or third-party
   script, and SHALL load no resource from a remote origin at run time, including fonts,
   styles, scripts, and images.
6. WHILE the Web_App is displayed in any state, THE Web_App SHALL show a footer that states
   that files are processed in this browser and are never uploaded.
7. THE Web_App SHALL write no file contents to `localStorage`, `sessionStorage`,
   `IndexedDB`, cookies, or the Cache API.

### Requirement 2: Choose the input

**User Story:** As a bookkeeper, I want to pick or drop one file and optionally add its
memo file, so that I can start a conversion without knowing the internal file layout.

#### Acceptance Criteria

1. THE Intake_Tray SHALL provide a native file input that accepts exactly one Input_File,
   and SHALL accept the same file by drag-and-drop onto the tray.
2. THE Intake_Tray SHALL impose no restriction on file extension in its file picker.
3. IF the user supplies more than one file to the Intake_Tray for the Input_File slot, THEN
   THE Web_App SHALL select none of them, keep its previous state, and show a message that
   states that one file at a time is accepted and that the memo file is added in its own
   field.
4. WHEN the user selects an Input_File, THE Web_App SHALL display its name, its size in
   bytes, and the format detected from its contents (Requirement 3).
5. WHERE the Input_File is a Dbf_Input, THE Web_App SHALL offer an optional Memo_File field
   with a native file input labelled with the accepted extensions `.dbt` and `.fpt`.
6. WHERE the Input_File is an Access_Input, THE Web_App SHALL omit the Memo_File field and
   SHALL state that Access files have no memo file.
7. WHEN the user replaces a Dbf_Input with an Access_Input while a Memo_File is selected,
   THE Web_App SHALL discard the Memo_File and state that it was discarded.
8. WHEN the user activates the Start control with an Input_File selected, THE Web_App SHALL
   begin one Run.
9. WHEN the user activates the Start Over control, THE Web_App SHALL discard the Input_File,
   the Memo_File, the results, and every object URL, SHALL stop any Run in progress, and
   SHALL move keyboard focus to the Intake_Tray.
10. THE Web_App SHALL read a file's contents only after the user starts a Run, except for
    the first 19 bytes read to detect the format (Requirement 3).

### Requirement 3: Classify the input from its bytes

**User Story:** As a bookkeeper with a misnamed file, I want the app to decide the format
from the file contents, so that a wrong extension does not send the file to the wrong
parser.

#### Acceptance Criteria

1. WHEN the user selects an Input_File, THE Web_App SHALL call Core's `classifyInput` on the
   first 19 bytes of the file, or on all bytes of a file shorter than 19 bytes.
2. WHEN a Run begins, THE Exhume_Worker SHALL call Core's `classifyInput` on all bytes of
   the Input_File and SHALL call `exhumeAccess` for `ACCESS` or `exhumeDbf` for `DBF`.
3. FOR ALL byte sequences, `classifyInput` of the first 19 bytes SHALL equal `classifyInput`
   of the whole sequence.
4. THE Web_App SHALL use the file extension for no decision. It SHALL use the extension only
   to show the following note.
5. IF the extension of the Input_File names a format other than the detected format, THEN
   THE Web_App SHALL show a note that states the file name extension, the detected format,
   and that the file contents were used.
6. THE Web_App SHALL pass bytes of the Memo_File to Core only as the second argument of
   `exhumeDbf`, and SHALL pass no memo argument to `exhumeAccess`.

### Requirement 4: Process in a Web Worker

**User Story:** As a bookkeeper with a large file, I want the page to stay responsive while
the file is processed, so that I can see that the work is in progress.

#### Acceptance Criteria

1. WHEN a Run begins, THE Web_App SHALL read the Input_File and the Memo_File into
   `Uint8Array` values and SHALL transfer their buffers to the Exhume_Worker without
   copying.
2. THE Exhume_Worker SHALL call `exhumeDbf` or `exhumeAccess` exactly once per Run, and
   THE Main_Thread SHALL call neither.
3. WHILE a Run is in progress, THE Web_App SHALL show a status message that names the
   Input_File and its size, and SHALL offer a Cancel control.
4. WHEN the user activates the Cancel control, THE Web_App SHALL terminate the Exhume_Worker,
   discard the Run, and return to the state before the Run began with the selected files
   kept.
5. WHEN the Exhume_Worker reports a result for a Run id that is not the current Run id, THE
   Web_App SHALL discard that result.
6. WHEN the Exhume_Worker completes a Run, THE Exhume_Worker SHALL return the Output_Set as
   UTF-8 bytes in transferable buffers, the reports as plain data, the Table_Slug list for
   an Access_Input, and a preview of the first table.
7. WHEN the user requests a preview of a table other than the one already shown, THE Web_App
   SHALL request it from the Exhume_Worker, which SHALL return at most Preview_Limit rows.
8. WHEN the Input_File size exceeds the Size_Advisory_Threshold and does not exceed the
   Size_Limit, THE Web_App SHALL show before the Run begins a note that states the file
   size, that large files use more memory, and that processing may take several minutes,
   and SHALL still allow the Run.
9. IF the Input_File or the Memo_File exceeds the Size_Limit, THEN THE Web_App SHALL refuse
   to start the Run and SHALL show a message that states the file size found, the limit,
   and that the command-line program has no such limit.
10. IF the browser does not provide module Web Workers, THEN THE Web_App SHALL show a
    message that states that processing requires Web Worker support, and SHALL start no Run.

### Requirement 5: Produce the same Output_Set as the CLI

**User Story:** As an accountant who runs both the web app and the CLI, I want identical
files from both, so that a report produced in one place can be filed with output from the
other.

#### Acceptance Criteria

1. THE Web_App SHALL name each Output_File exactly as the CLI names it for the same Stem:
   for a Dbf_Input `{stem}.csv`, `{stem}.report.json`, and `{stem}.report.txt`; for an
   Access_Input `{stem}.report.json`, `{stem}.report.txt`, and for each table
   `{stem}.{slug}.csv`, `{stem}.{slug}.report.json`, and `{stem}.{slug}.report.txt`.
2. THE Web_App SHALL derive the Stem as the Input_File name with only its final extension
   removed, using the rule of Core's `outputStem`.
3. FOR ALL Input_Files and Memo_Files, THE Web_App SHALL produce Output_Files whose bytes
   equal, byte for byte, the files the CLI writes for the same inputs, except as Criterion 4
   states for unsafe names.
4. IF the Stem contains `/`, `\`, `:`, a NUL character, or another C0 or C1 control
   character, THEN THE Web_App SHALL replace each such character with `_`, use the result
   as the Safe_Stem for every Output_File name, and show a note that states the original
   name and the Safe_Stem.
5. THE Web_App SHALL encode every Output_File text as UTF-8 with no byte order mark.
6. THE Web_App SHALL produce the Output_Set through Core's `buildOutputSet` and no other
   code path, so that the CLI and the Web_App share one definition of names and contents.
7. FOR ALL Output_Sets, THE Web_App SHALL give the Output_Files names that are distinct when
   compared case-insensitively.

### Requirement 6: Share the serializers through Core

**User Story:** As a maintainer, I want one definition of the output files, so that the web
app and the CLI cannot drift apart.

#### Acceptance Criteria

1. THE Core SHALL export `tableToCsv`, the `CsvTable` type, `encodeRawToken`, and
   `decodeRawToken`, moved without change of behavior from `packages/cli/src/csv/`.
2. THE Core SHALL export `outputStem(fileName: string): string`, which removes only the
   final extension of a file name by the rule Node's `path.extname` applies.
3. THE Core SHALL export `buildOutputSet(stem: string, input: OutputSetInput)`, which returns
   an ordered list of Output_Files, or a failure when an Access exhumation holds a different
   number of tables than table reports.
4. THE `buildOutputSet` function SHALL return Output_Files in this order: for a dBase
   exhumation, the report JSON, the report text, then the CSV when a table was produced;
   for an Access exhumation, the file-level report JSON, the file-level report text, then
   for each table in table order its report JSON, its report text, and its CSV.
5. THE `buildOutputSet` function SHALL build a dBase report JSON with `JSON.stringify` of the
   report, a report text with `renderReportText`, and a CSV with `tableToCsv`.
6. THE `buildOutputSet` function SHALL build the Access file-level pair with
   `renderAccessFileReportOutput`, using `slugifyTableNames` over the names in
   `fileReport.tables`, and the per-table files as in Criterion 5.
7. WHEN an exhumation is `ok: false`, THE `buildOutputSet` function SHALL return no CSV
   Output_File.
8. THE Core SHALL export `explanationFor` and the `Explanation` type.
9. THE CLI SHALL take file names and file contents from `buildOutputSet`, SHALL import
   `tableToCsv` from Core, and SHALL keep every existing CLI behavior and test result
   unchanged.
10. THE `buildOutputSet`, `outputStem`, and `tableToCsv` functions SHALL return without
    throwing for any input, SHALL use no `Buffer`, no `TextEncoder`, and no `node:*`
    import, and SHALL leave the input unchanged.

### Requirement 7: Offer no table without its reports

**User Story:** As an accountant, I want every CSV to travel with its verification report,
so that a table never reaches a client without proof of what was checked.

#### Acceptance Criteria

1. THE Web_App SHALL offer a CSV download for a table only in the same Output_Group as, and
   in the same view as, the report JSON and report text downloads of that table.
2. THE Web_App SHALL list the reports of an Output_Group before its CSV.
3. THE Web_App SHALL include every report Output_File in the ZIP whenever it includes a CSV.
4. WHEN an exhumation is `ok: false`, THE Web_App SHALL offer reports only and SHALL state
   that no table was produced.
5. THE Web_App SHALL contain no download path for a CSV that does not pass through the
   Output_Group model.

### Requirement 8: Download single files

**User Story:** As a bookkeeper, I want to download any one output file, so that I can
file the report and the table separately.

#### Acceptance Criteria

1. THE Web_App SHALL show for each Output_File a download control labelled with the file
   name and its size in bytes.
2. WHEN the user activates the download control of an Output_File, THE Web_App SHALL start a
   browser download of the file's bytes under the file's Output_File name.
3. THE Web_App SHALL set the media type to `text/csv;charset=utf-8` for a CSV,
   `application/json` for a report JSON, and `text/plain;charset=utf-8` for a report text.
4. WHEN a download has started, THE Web_App SHALL revoke the object URL it created for it.
5. THE Web_App SHALL make every download control reachable and operable with the keyboard.

### Requirement 9: Download one ZIP of the Output_Set

**User Story:** As a bookkeeper converting an Access file with many tables, I want one
download that holds every output file, so that I do not click through dozens of files.

#### Acceptance Criteria

1. THE Web_App SHALL offer one control that downloads every Output_File of the Output_Set
   in one ZIP archive named `{safe_stem}.exhumed.zip`.
2. THE ZIP_Writer SHALL place every Output_File at the archive root, in Output_Set order,
   with the Output_File name as the entry name.
3. THE ZIP_Writer SHALL write each entry with the STORE method, a correct CRC-32, general
   purpose flag bit 11 (UTF-8 names) set, and the fixed timestamp 1980-01-01 00:00:00, so
   that the same Output_Set always yields the same archive bytes.
4. FOR ALL lists of entries, a ZIP reader SHALL recover every entry name and every entry's
   bytes from the archive the ZIP_Writer produces (round trip).
5. IF an Output_Set has more than 65,535 entries, or any entry or the total archive exceeds
   4,294,967,295 bytes, THEN THE ZIP_Writer SHALL return a failure that states the limit
   exceeded, and THE Web_App SHALL show it and keep the single-file downloads available.
6. THE ZIP_Writer SHALL use no third-party code and no runtime dependency.
7. THE ZIP_Writer SHALL return without throwing for any input.

### Requirement 10: Show the verification report

**User Story:** As a bookkeeper, I want to read what was checked and what was found, on
screen, so that I can decide whether to rely on the output.

#### Acceptance Criteria

1. WHEN a Run completes, THE Report_View SHALL show the Stamp with the Verdict, and SHALL
   show the Verdict as text that is readable without the stamp styling.
2. THE Web_App SHALL derive the Verdict as follows: `UNREADABLE` when the file report (for
   an Access_Input) or the report (for a Dbf_Input) has outcome `UNREADABLE`;
   `RECOVERED WITH WARNINGS` when the outcome is `RECOVERED` and the warning count of the
   file report or of any table report is greater than 0; `RECOVERED` otherwise.
3. THE Report_View SHALL show, for each report: the statement field, the source facts (input
   byte lengths and SHA-256 digests where present, version, and the codepage or text
   encoding used), the row counts (declared, computed, returned, deleted, live), the check
   results, the error and warning counts, and the failed-check count.
4. THE Report_View SHALL show, for each column of a table report: its position, name,
   source type, normalized type, length, whether the conversion is lossy and why, and its
   checksum with the algorithm name.
5. THE Report_View SHALL show every diagnostic with its code, severity word (`Error` or
   `Warning`), byte offset in decimal and hexadecimal, record number where present,
   message, expected text, and found text, and SHALL show the meaning, effect, and action
   of its code taken from Core's explanation text.
6. THE Report_View SHALL show the diagnostic code in a monospaced face and SHALL show the
   severity as a word, with no dependence on color alone.
7. WHEN a report holds more than Diagnostic_Page_Size diagnostics, THE Report_View SHALL
   show the first Diagnostic_Page_Size, state "Showing N of M", and offer a control that
   shows the next Diagnostic_Page_Size, until all M are shown.
8. WHEN an Output_File text or report field contains a control character, an unpaired
   surrogate, or a bidirectional override character, THE Report_View SHALL display it as a
   visible `\uXXXX` escape.
9. THE Report_View SHALL render file-derived text as text, and THE Web_App SHALL contain no
   use of `dangerouslySetInnerHTML`, `innerHTML`, or `insertAdjacentHTML`.
10. THE Report_View SHALL state, in the words of the report's statement field, that the
    report lists checks and their results and does not state that the conversion is
    correct.
11. FOR ALL reports, THE Report_View SHALL show every diagnostic, either on the page or
    behind a control that states how many remain.

### Requirement 11: Preview rows

**User Story:** As a bookkeeper, I want to look at the first rows of the recovered table,
so that I can see whether the data looks like the data I expect.

#### Acceptance Criteria

1. THE Web_App SHALL show a preview of at most Preview_Limit rows of one table, with the
   column names as the header.
2. THE preview SHALL mark a deleted record with the word `deleted` in a dedicated first
   column.
3. THE preview SHALL display `null`, the number `0`, and the empty string as three visibly
   different forms: a `NULL` marker, `0`, and `""`.
4. THE preview SHALL display a value of raw bytes as the `=RAW:` token that Core's
   `encodeRawToken` produces, and a boolean as `true` or `false`.
5. IF a cell's text exceeds Cell_Display_Limit, THEN THE preview SHALL show the first
   Cell_Display_Limit characters followed by a marker that states how many characters were
   left out.
6. WHEN the table holds more rows than Preview_Limit, THE Web_App SHALL state the number of
   rows shown and the number of rows in the table.
7. WHEN the table holds no rows, THE Web_App SHALL state that the table holds no rows.
8. WHEN the Exhumation is `ok: false`, THE Web_App SHALL show no preview and SHALL state
   that no table was produced.

### Requirement 12: List and choose Access tables

**User Story:** As a bookkeeper converting an Access file, I want to see its tables and
choose which one to look at, so that I can check each table before I rely on it.

#### Acceptance Criteria

1. WHERE the Input_File is an Access_Input with at least one table, THE Web_App SHALL list
   every table with its zero-based number, its name, its Table_Slug, its row count, and its
   diagnostic count.
2. WHEN a table list entry is chosen, THE Web_App SHALL show that table's report and
   preview, and SHALL mark the chosen entry as selected.
3. WHEN a Run completes for an Access_Input with at least one table, THE Web_App SHALL select
   the first table.
4. THE Web_App SHALL make the table list operable with the keyboard, with each entry
   reachable by Tab and chosen by Enter or Space.
5. THE Web_App SHALL show each Table_Slug next to the file name of the CSV it names.
6. WHEN an Access_Input holds no table, THE Web_App SHALL state that the file holds no
   tables and SHALL show the file-level report.

### Requirement 13: Keep every UI string dry and in one module

**User Story:** As a records-office user, I want the app to speak plainly, so that nothing
overstates what was checked.

#### Acceptance Criteria

1. THE Web_App SHALL define every user-visible string and string template in UI_Strings
   and in no other module, except text copied from an Input_File and text produced by Core.
2. THE UI_Strings SHALL contain no word from Banned_Terms, no exclamation mark, and no emoji
   or pictographic character.
3. THE UI_Strings SHALL contain none of the words `magic`, `seamless`, `haunted`, `grave`,
   `ghost`, `spooky`, `necromancy`, or `rise`, and no marketing adjective.
4. THE Web_App SHALL state, for each outcome, what was found, what was expected, and where,
   in the style of the CLI messages.
5. THE Web_App SHALL never state that a conversion is correct. It SHALL state what was
   checked and what passed.
6. THE UI_Strings SHALL provide the Verdict labels `RECOVERED`, `RECOVERED WITH WARNINGS`,
   and `UNREADABLE` as the only Stamp texts.

### Requirement 14: Operate by keyboard and assistive technology

**User Story:** As a bookkeeper who uses a keyboard or a screen reader, I want every
control to be operable and labelled, so that I can complete a conversion without a mouse.

#### Acceptance Criteria

1. THE Web_App SHALL make every interactive control reachable with Tab in reading order and
   operable with Enter or Space.
2. THE Web_App SHALL give every file input, button, and list entry a programmatic accessible
   name.
3. THE Web_App SHALL show a visible focus indicator on every focused control, with a
   contrast ratio of at least 3:1 against adjacent colors.
4. WHEN a Run starts, completes, fails, or is cancelled, THE Web_App SHALL announce the
   change in a live region and SHALL move keyboard focus to the result heading on
   completion or to the message on failure.
5. THE Web_App SHALL use one `h1`, heading levels that descend without skipping, and
   landmark regions for the header, the main content, and the footer.
6. THE Web_App SHALL mark data tables with header cells that have a `scope` attribute and a
   caption.
7. THE Web_App SHALL give normal text a contrast ratio of at least 4.5:1 and large text and
   interface component boundaries at least 3:1, against their backgrounds (WCAG 2.1 AA),
   in every Token_Pair.
8. WHILE the user's setting `prefers-reduced-motion: reduce` is active, THE Web_App SHALL
   run no CSS animation and no CSS transition, and SHALL show every state change
   immediately.
9. THE Web_App SHALL remain usable at a viewport width of 320 CSS pixels without horizontal
   scrolling of the page, with wide data tables scrolling inside their own keyboard-focusable
   container.

### Requirement 15: Present the interface as a records office after hours

**User Story:** As a hackathon judge and as a bookkeeper, I want an interface with a
distinct, polished character that never hides the facts, so that it is memorable and still
reads as a record.

#### Acceptance Criteria

1. THE Web_App SHALL define every color, font family, spacing step, radius, shadow, and
   duration used by its styles as a custom property in `tokens.css`, and no other style file
   SHALL contain a color literal.
2. THE Web_App SHALL use a dark palette by default: a deep ink background, aged-paper
   surfaces for report documents, one warm lantern accent, and one cold accent.
3. THE Web_App SHALL set data, file names, and diagnostic codes in a typewriter or
   monospaced face, and headings in a serif face.
4. THE Web_App SHALL bundle every font file in its build output, SHALL commit the license
   text of every font next to its files, and SHALL use only fonts licensed under the SIL
   Open Font License.
5. THE Web_App SHALL render the Verdict as a Stamp on the report document, with the Verdict
   text, an outline, and a rotation of at most 3 degrees.
6. THE Web_App SHALL render the Intake_Tray as an archive intake tray, with a visible
   boundary and a visible highlight while a file is dragged over it.
7. WHEN results appear, THE Web_App SHALL reveal the report document with a CSS-only
   unearthing effect of at most 900 ms.
8. THE Web_App SHALL render a subtle paper grain and edge vignette with CSS and a bundled
   image file, with no text placed on the grain at a contrast below the Token_Pair minimum.
9. THE Web_App SHALL define all animation and transition declarations only in `motion.css`,
   and `motion.css` SHALL disable all of them under `prefers-reduced-motion: reduce`.
10. THE Web_App SHALL show the outcome, the warning count, the error count, and every
    diagnostic code at full contrast and full size, with no decoration that covers,
    shortens, or softens them.
11. THE Web_App SHALL use no animation library, no icon font, and no CSS framework.

### Requirement 16: Compute and enforce contrast

**User Story:** As a maintainer, I want the colour pairs checked by a test, so that a token
edit cannot silently break legibility.

#### Acceptance Criteria

1. THE Web_App SHALL provide a pure function that computes the WCAG 2.1 contrast ratio of two
   sRGB colors, with no dependency.
2. FOR ALL pairs of colors, the contrast ratio SHALL be between 1 and 21 inclusive, and SHALL
   be the same when the two colors are swapped.
3. THE Web_App SHALL list every Token_Pair with its minimum ratio in one module, and a test
   SHALL read the values from `tokens.css` and fail when any pair is below its minimum.
4. THE Web_App SHALL document each Token_Pair and its computed ratio in the design document.

### Requirement 17: Report failure states in plain language

**User Story:** As a bookkeeper, I want a clear message when something fails, so that I know
whether my file or the browser is the cause.

#### Acceptance Criteria

1. IF a core exhumation returns `ok: false`, THEN THE Web_App SHALL show the Verdict
   `UNREADABLE`, the report, and the reports for download, and SHALL not treat this as an
   application error.
2. IF reading the Input_File or the Memo_File fails in the browser, THEN THE Web_App SHALL
   show a message that names the file and the reason the browser gave, and SHALL start no
   Run.
3. IF the Exhume_Worker raises an error event, or posts a message that does not match the
   protocol, THEN THE Web_App SHALL show a message that states that processing stopped, with
   the Input_File name and its size, and SHALL offer Start Over.
4. IF the Exhume_Worker cannot allocate memory, THEN THE Web_App SHALL show the same message
   and SHALL state the Input_File size and that the command-line program can process larger
   files.
5. IF building the Output_Set returns a failure, THEN THE Web_App SHALL show the failure
   reason and SHALL offer no download for that Output_Set.
6. IF creating a download fails, THEN THE Web_App SHALL show a message that names the file
   and the reason.
7. THE Web_App SHALL show no stack trace and no raw exception text outside a labelled
   technical detail that the user opens.
8. THE Web_App SHALL show an unreadable-memo case as the warnings that Core reports for the
   affected fields, and SHALL keep the main table.

### Requirement 18: Respect module boundaries and build rules

**User Story:** As a maintainer, I want the web package to follow the monorepo rules, so
that it stays portable and auditable.

#### Acceptance Criteria

1. THE Web_App SHALL import only `@exhumed/core`, `react`, `react-dom`, relative paths, and
   its own assets from its `src/` files, and SHALL import neither `packages/cli` nor
   `packages/mcp`.
2. THE Web_App SHALL compile with TypeScript `strict: true` and the options of
   `tsconfig.base.json`, with no `any`, no `as any`, and no `@ts-ignore`.
3. THE `packages/web` package SHALL declare as runtime dependencies only `@exhumed/core`,
   `react`, and `react-dom`.
4. THE `packages/core` package SHALL keep an empty `dependencies` object after this feature.
5. WHEN `npm run build -w @exhumed/web` runs, THE Web_App SHALL emit its static build output
   to `packages/web/dist/`.
6. THE Web_App SHALL load the Exhume_Worker from a file of its own origin.

## Decisions: Dependencies

`tech.md` says "web: framework undecided. Ask before adding any dependency." The user chose
Vite and React. This section lists every package `packages/web` needs. It adds none; no
`package.json` is edited by this spec. Exact versions are pinned at install time.

### Framework, approved by the user's choice

| Package               | Kind    | Reason                                                              |
| --------------------- | ------- | ------------------------------------------------------------------- |
| `react`               | runtime | UI library chosen by the user.                                      |
| `react-dom`           | runtime | Renders React in the browser.                                       |
| `vite`                | dev     | Dev server, bundler, and Web Worker bundling, chosen by the user.   |
| `@vitejs/plugin-react` | dev    | JSX transform for Vite.                                             |
| `@types/react`        | dev     | Types for React under `strict`.                                     |
| `@types/react-dom`    | dev     | Types for React DOM under `strict`.                                 |

### Already allowed by tech.md for all packages

`typescript`, `vitest`, `fast-check`, `eslint`, `typescript-eslint`, and `prettier`. The
web package declares `typescript`, `vitest`, and `fast-check` in its own `devDependencies`
as `packages/cli` does. ESLint and Prettier stay at the repository root.

### Needs user approval

| Package                  | Kind | One-line reason                                                                                     |
| ------------------------ | ---- | --------------------------------------------------------------------------------------------------- |
| `jsdom`                  | dev  | DOM environment for React component tests under vitest.                                             |
| `@testing-library/react` | dev  | Renders React components and queries them by accessible role and name in component tests.           |
| `@testing-library/dom`   | dev  | Required peer of `@testing-library/react`.                                                          |
| `playwright`             | dev  | End-to-end smoke test in a real Chromium; extends the core-only allowance in `tech.md` to web.      |
| `axe-core`               | dev  | Automated accessibility check run inside the end-to-end test.                                       |
| `@types/node`            | dev  | Types for `vite.config.ts` and Node-side tests; the CLI and MCP packages already use it.            |

### Considered and not requested

- A ZIP library (`fflate`, `jszip`): replaced by a zero-dependency STORE-only ZIP_Writer
  (design, "ZIP: build, do not buy").
- `@fontsource/*`: replaced by vendored font files with their license texts (design,
  "Fonts: vendor, do not depend").
- `happy-dom`: `jsdom` is chosen for broader accessibility-tree support.
- `@vitest/browser` and `@vitest/browser-playwright` for web: the end-to-end test drives
  Chromium through the `playwright` library from a Node-side test instead.
- An animation library, a CSS framework, a router, a state library, an icon library: not
  needed (Requirement 15.11).

## Assumptions

1. **Parity is structural, then tested.** The Output_Set definition moves into Core and
   both surfaces call it (Requirement 6). The web parity test then compares the web output
   with a reference recipe written in the test from Core primitives, which restates what
   `packages/cli/src/write.ts` and `access-write.ts` do. A separate CLI test asserts that
   the CLI's written files equal `buildOutputSet`. Together they give parity without the web
   package importing the CLI.
2. **The size limit is a browser limit, not a format limit.** The Size_Limit of 512 MiB
   protects against an out-of-memory failure that would look like a hang. The advisory
   threshold of 32 MiB warns earlier. Both values are constants in one module and are open
   to change (design, open questions).
3. **Drop accepts one file.** A drop of several files is refused so that the user never
   gets a silent pairing guess between a table and a memo file.
4. **The ZIP holds files at its root.** Operating-system extraction tools create a folder
   when an archive holds several top-level files, and a flat archive keeps the file names
   identical to the CLI output.
5. **The Verdict follows the CLI exit-code rule.** The Web_App restates the worst-outcome
   rule of `packages/cli/src/access-outcome.ts` and `outcome.ts`, because it cannot import
   the CLI. A test fixes the equivalence over the same inputs.
6. **Unsafe characters in a Stem differ from the CLI on purpose.** The CLI writes to a
   file system that accepts the name the user already has. A ZIP entry name with `/`, `\`,
   or `:` can be read as a path by an extraction tool. The Web_App replaces those characters
   and says so. For every other name the bytes and names equal the CLI's.
7. **The theme changes no copy rule.** `product.md` governs every string. The visual
   direction, "a records office after hours", uses color, type, texture, and motion only.
