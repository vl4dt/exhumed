# Exhumed demo guide

This guide is for the project owner. It covers trying Exhumed as a user, testing it by hand, and preparing the hackathon demo, the video and the presentation.

Every step uses the real sample files in `samples/`. Interface labels are copied from `packages/web/src/strings.ts`. Command output is copied from real runs.

## How this guide was checked

On 2026-12-03 the command line and the MCP server were run on each sample named below. The row counts, warning counts and diagnostic codes in this guide come from those runs. The web app uses the same core, so its reports carry the same numbers. The web labels and messages come from `strings.ts` and the components.

Browser behavior was read from the code and was not watched in a browser: focus rings, the animations, the DevTools steps, and the exact look of each screen. Check those steps once yourself. Steps that depend on this are marked "not run in a browser".

## a. Setup, done once

### Node and npm

The repository declares no Node version. `package.json` has no `engines` field, and there is no `.nvmrc` or `.node-version` file.

The project was built with Node 25 (v25.9.0) and npm 11. Node 22 or later should work if the dependencies' own engine ranges allow it:

| Package  | Declared Node range                    |
| -------- | -------------------------------------- |
| `vite`   | `^20.19.0 \|\| >=22.12.0`              |
| `vitest` | `^20.0.0 \|\| ^22.0.0 \|\| >=24.0.0`   |
| `eslint` | `^20.19.0 \|\| ^22.13.0 \|\| >=24`     |
| `jsdom`  | `^22.22.2 \|\| ^24.15.0 \|\| >=26.0.0` |

The `jsdom` range does not include Node 25, so npm may print an engine warning on Node 25. `jsdom` is used by the web component tests only. Check your version with:

```
node --version
npm --version
```

### Install

From the repository root:

```
cd /Users/ricardo/Projects/Devpost/Kiroween2026/exhumed
npm install
```

### Build

Build everything:

```
npm run build
```

Or build one surface:

| Surface    | Command                          | Output                                |
| ---------- | -------------------------------- | ------------------------------------- |
| Core       | `npm run build -w @exhumed/core` | `packages/core/dist`                  |
| CLI        | `npm run build -w exhumed`       | `packages/cli/dist/bin.js`            |
| MCP server | `npm run build -w @exhumed/mcp`  | `packages/mcp/dist/main.js`           |
| Web app    | `npm run build -w @exhumed/web`  | `packages/web/dist` (a static folder) |

Each of these commands, and `npm run build`, finished with exit code 0 on 2026-12-03.

## b. Try the web app as a user

### Start the web app

There are two ways to serve it. They differ in one respect that matters for the privacy demo.

| Mode       | Commands                                                                | URL printed              |
| ---------- | ----------------------------------------------------------------------- | ------------------------ |
| Preview    | `npm run build -w @exhumed/web`, then `npm run preview -w @exhumed/web` | `http://localhost:4173/` |
| Dev server | `npm run dev -w @exhumed/web`                                           | `http://localhost:5173/` |

Use the preview for the demo and for everything in walkthrough 10. The preview serves the built page, which carries the Content-Security-Policy. The dev server removes that policy from the page, because the development tools need inline scripts and a WebSocket. On 2026-12-03 the preview page contained the policy line and the dev server page did not.

Stop either server with Ctrl-C in its terminal. Use Chrome for these steps.

### What every screen has

- The title "Exhumed" and the line "Recovers dBase, FoxPro, Clipper and Access tables and reports what was checked."
- The section "Select a file", with the hint "Drop one .dbf, .mdb or .accdb file here, or use the button." and the button "Choose file".
- A status line. Before any selection it reads "No file selected. No run is in progress."
- The button "Start", disabled until a file is selected.
- The footer: "Files are processed in this browser and are not uploaded."

### What a result has

When a run completes, focus moves to the heading "Result". The page then shows, in this order:

1. The stamp, with the text "Verdict: " followed by one of RECOVERED, RECOVERED WITH WARNINGS or UNREADABLE.
2. The "Verification report" of the file.
3. For an Access file, the table list, then the "Verification report" of the selected table.
4. The "Table preview", limited to the first 50 rows.
5. The "Downloads" section.
6. The button "Start over".

The stamp is RECOVERED only when no warnings were raised. It is RECOVERED WITH WARNINGS when the file report or any table report has at least one warning. The report's own `outcome` field stays RECOVERED in that case, because that field is either RECOVERED or UNREADABLE. Expect to see both words side by side and do not read them as a contradiction.

### Walkthrough 1. A dBase file with a memo file

Files: `samples/dbf/codebase/PEOPLE.DBF` and `samples/dbf/codebase/PEOPLE.FPT`.

1. Click "Choose file". Select `PEOPLE.DBF`.
2. Look for the line "Selected: PEOPLE.DBF. Size: 418 bytes. Detected from contents: dBase file." The section "Memo file (optional)" appears, with the hint "Accepted extensions: .dbt and .fpt." The status line reads "File selected. The run has not started."
3. Click "Choose memo file". Select `PEOPLE.FPT`. Look for "Memo file: PEOPLE.FPT. Size: 1.0 KiB (1,024 bytes)."
4. Click "Start". The status line reads "Run completed for PEOPLE.DBF."

The web app does not look for a memo file by itself. The command line does. In the browser you select the memo file.

What a good result looks like:

- **Stamp:** RECOVERED WITH WARNINGS. The reason is one warning, `DBF_LANGUAGE_DRIVER_ABSENT`. The file has no language driver byte (it found `0x00` at offset 29), so Exhumed assumed CP1252 and says so. Verified: the command line run on this file exited with code 1, and its report lists that one warning.
- **Source:** Format "dBase file". Input size "418 bytes". Memo file size "1.0 KiB (1,024 bytes)". Both SHA-256 digests. Version FOXPRO_2, version byte F5. Text encoding CP1252, with the sentence "Default codepage used. The file carries no language driver byte."
- **Rows:** Declared 2, Computed 2, Returned 2, Deleted 0, Live 2.
- **Checks:** "Checks failed" 0. Seven checks, each with the result "passed".
- **Columns:** 8 columns: F_NAME, L_NAME, ADDRESS, AGE, BIRTH_DATE, MARRIED, AMOUNT, COMMENT. COMMENT has normalized type memo and reads "No loss reported". Each column has a SHA-256 checksum.
- **Diagnostics:** Errors 0, Warnings 1. The entry shows the code `DBF_LANGUAGE_DRIVER_ABSENT`, the severity "Warning", Offset 29, Offset (hexadecimal) 0x0000001D, and the Meaning, Effect and Action text.
- **Table preview:** the caption "First 2 of 2 rows returned." The first column is "Record status", then the 8 table columns. Row 1: Sarah, Webber, 132-43 St., 35, BIRTH_DATE 1960-02-12, MARRIED true, 147.99, "New Customer". Row 2: John, Albridge, 1232-76 Ave., 37, 1958-10-23, false, 98.99, and COMMENT shows "[null]". These values are from the CSV the command line wrote; the preview shows the same values.
- **Downloads:** the group "File report" with three buttons: "Download PEOPLE.report.json (12.4 KiB (12,732 bytes))", "Download PEOPLE.report.txt (4.9 KiB (5,052 bytes))" and "Download PEOPLE.csv (193 bytes)". Below them the button "Download PEOPLE.exhumed.zip, 3 files in one archive". The ZIP is named `PEOPLE.exhumed.zip`.

Two variations, for contrast:

- **Without the memo file.** Click "Start over", select only `PEOPLE.DBF`, and click "Start". Expect two warnings: `DBF_LANGUAGE_DRIVER_ABSENT` and `MEMO_FILE_MISSING`. The COMMENT column reads "Loss reported". Verified with the command line on a copy of `PEOPLE.DBF` that had no `.FPT` beside it: exit code 1, and both codes in the report.
- **A clean file.** Select `samples/dbf/codebase/DATA3.DBF`, and `DATA3.FPT` as the memo file. Expect the stamp RECOVERED and the diagnostics text "No diagnostics were raised." Verified with the command line, which used `DATA3.FPT` automatically: "recovered, no warnings" and exit code 0. `FOXUSER.DBF` with `FOXUSER.FPT` gave the same result.

### Walkthrough 2. An Access file with four tables

File: `samples/access/jackcess/testV2007.accdb`.

1. Click "Choose file". Select the file.
2. Look for "Selected: testV2007.accdb. Size: 416.0 KiB (425,984 bytes). Detected from contents: Access file." and the note "Access files have no memo file."
3. Click "Start".

What a good result looks like:

- **Stamp:** RECOVERED WITH WARNINGS. The reason is one warning in the file-level report, `MDB_CATALOG_DELETED_SLOT_EMPTY`. It comes from the file's internal catalog of tables, not from a user table. Every table report shows 0 diagnostics. Verified in the command line reports: the file report has 1 warning and each of the four table reports has 0.
- **File "Verification report", Source:** Format "Access file". Input size "416.0 KiB (425,984 bytes)". SHA-256 starting `c2c3352c`. Engine ACE_2007. Format byte 02. Page size 4,096. Encrypted "No". Text encoding UCS2, Codepage number 1,252.
- **Tables:** four rows.

  | Name   | Rows | Diagnostics |
  | ------ | ---- | ----------- |
  | Table1 | 2    | 0           |
  | Table2 | 0    | 0           |
  | Table3 | 0    | 0           |
  | Table4 | 0    | 0           |

- **Skipped objects:** 32 entries, system tables and other internal objects, each with its type, such as "System table" or "Other object". Exhumed reads tables only.
- **Diagnostics:** Errors 0, Warnings 1.

Switching between tables:

- The table list has one button per table. Each button shows "Table number", "Name", "Slug", "CSV file" (for example `testV2007.Table1.csv`), "Rows" and "Diagnostics". The selected one carries the marker "Selected".
- Table1 is selected at first. A second "Verification report" below the list belongs to the selected table, and the "Table preview" shows it.
- Click the Table1 button: 9 columns (A to I), 7 checks passed, 0 diagnostics. The preview caption reads "Table Table1. First 2 of 2 rows returned." The first row starts with a, b. The second starts with abcdefg, hijklmnop.
- Click the Table2 button. The marker moves. The second report now shows 89 columns and Rows Returned 0. The preview shows "Table Table2. First 0 of 0 rows returned." and the note "The table holds no rows."
- Table3 has 2 columns (a, b). Table4 has 2 columns (name, data, a GUID column).

Downloads: the group "File report" (2 files), then "Files for table 0" through "Files for table 3", three files each, reports before the CSV. The ZIP button reads "Download testV2007.exhumed.zip, 14 files in one archive". Verified: the command line wrote 14 files for this file.

### Walkthrough 3. A damaged file whose warnings stay visible

File: `samples/dbf/codebase/SHOWDATA.DBF`. No memo file.

1. Select the file, then click "Start".

What a good result looks like:

- **Stamp:** RECOVERED WITH WARNINGS.
- **Rows:** Declared 4, Computed 4, Returned 4, Deleted 0, Live 4. Three columns: NAME, OCCUPATION, COUNTRY.
- **Diagnostics:** Errors 0, Warnings 4. The four codes, as the command line report lists them:

  | Code                         | Offset | Expected / found                                          |
  | ---------------------------- | ------ | --------------------------------------------------------- |
  | `DBF_HEADER_LENGTH_MISMATCH` | 8      | expected 129, found 130                                   |
  | `DBF_LANGUAGE_DRIVER_ABSENT` | 29     | language driver byte expected, found 0x00; CP1252 used    |
  | `DBF_DELETION_FLAG_INVALID`  | 129    | record 1: deletion flag 0x20 or 0x2A expected, found 0x00 |
  | `DBF_RECORD_TRUNCATED`       | 373    | expected 61, found 2                                      |

- The warnings are part of the page, the JSON report and the text report. Nothing is hidden because the file is damaged. Read each entry's Meaning, Effect and Action text on screen.

### Walkthrough 4. Unsupported column types are reported, not guessed

File: `samples/access/jackcess/unsupportedFieldsTestV2007.accdb`.

1. Select the file, then click "Start".

What a good result looks like:

- **Stamp:** RECOVERED WITH WARNINGS.
- **File report:** 1 table, "Test", with 3 rows and 3 diagnostics. One file-level warning, `MDB_CATALOG_DELETED_SLOT_EMPTY` (found 14 empty deleted slots, at offset 70287).
- **Table report for "Test":** 4 columns, Warnings 3.

  | Code                          | Column         | What the report says                                           |
  | ----------------------------- | -------------- | -------------------------------------------------------------- |
  | `MDB_COLUMN_TYPE_UNKNOWN`     | UnknownVar     | source type 0x46, values kept as raw bytes                     |
  | `MDB_COLUMN_TYPE_UNKNOWN`     | UnknownFix     | source type 0x47, values kept as raw bytes                     |
  | `MDB_COLUMN_TYPE_UNSUPPORTED` | UnknownComplex | COMPLEX (source type 0x12), values kept as raw bytes or raw id |

- **Columns:** UnknownVar and UnknownFix have normalized type "unknown" and read "Loss reported". ID is an integer.
- **Preview:** the unknown columns show tokens that start with `=RAW:`, which encode the original bytes. A missing value shows "[null]".

### Walkthrough 5. Many languages and unmappable bytes

File: `samples/dbf/natural-earth/ne_110m_admin_0_countries.dbf`.

1. Select the file, then click "Start".

What a good result looks like:

- **Stamp:** RECOVERED WITH WARNINGS.
- **Rows:** Declared 177, Computed 177, Returned 177. The table has 168 columns.
- **Text encoding:** CP1252, assumed, because the file has no language driver byte.
- **Diagnostics:** Warnings 951. That is one `DBF_LANGUAGE_DRIVER_ABSENT` and 950 `DBF_CODEPAGE_UNMAPPABLE_BYTE`. The first unmappable byte is at offset 6482, record 1, byte `\x81`. The list is paged, 100 entries per page. Expect "Diagnostics page 1 of 10. Total: 951." and the buttons "Previous page" and "Next page".
- **Columns:** 18 columns read "Loss reported": NAME_AR, NAME_BN, NAME_ES, NAME_FA, NAME_EL, NAME_HE, NAME_HI, NAME_HU, NAME_JA, NAME_KO, NAME_PL, NAME_PT, NAME_RU, NAME_UK, NAME_UR, NAME_VI, NAME_ZH and NAME_ZHT. The loss reason is `REPLACEMENT_CHARACTERS_PRESENT`.
- **Preview:** "First 50 of 177 rows returned." The table is wider than the page. Scroll it sideways.

The point to make: Exhumed did not choose a different code page to hide the problem. It reported every byte it could not map.

### Walkthrough 6. A wrong file extension

1. In Terminal, copy the file:

   ```
   cp samples/dbf/codebase/PEOPLE.DBF /tmp/PEOPLE.mdb
   ```

2. Click "Choose file" and select `/tmp/PEOPLE.mdb`. In the macOS file dialog, press Cmd-Shift-G and type the path.
3. Look for this note under the tray: "The file name extension is mdb, which names a different format. The file contents are those of a dBase file. The contents were used."
4. Look for "Selected: PEOPLE.mdb. Size: 418 bytes. Detected from contents: dBase file."
5. Click "Start".

A good result: the file is read as a dBase file. Without a memo file, expect two warnings, `DBF_LANGUAGE_DRIVER_ABSENT` and `MEMO_FILE_MISSING`. The ZIP is named `PEOPLE.exhumed.zip`. Verified with the command line on the same copy: it read the file as dBase from its contents, wrote `PEOPLE.csv` and the reports, and exited with code 1.

Delete the copy afterwards: `rm /tmp/PEOPLE.mdb`.

Related notes, if you want to show them: selecting an Access file after a memo file shows "The memo file PEOPLE.FPT was discarded because the selected file is an Access file." Selecting two files at once shows "One file at a time is accepted. No file was selected. Add the memo file in its own field."

### Walkthrough 7. Cancel and Start over

**Cancel.** The button "Cancel" appears only while a run is in progress. After a cancel, the selected files are kept. The status line reads "File selected. The run has not started." and focus returns to "Start". The sample files are small, so the run may end before you can click. Not run in a browser. To show it in the video, use a file of your own larger than 32 MiB. For such a file the page shows a note first: "<name> is <size>. The note threshold is 32.0 MiB (33,554,432 bytes). Large files use more memory, and processing may take several minutes. The run is still permitted." Files above 512 MiB are refused.

**Start over.** The button "Start over" appears after a run is done or has failed.

1. Run `PEOPLE.DBF` as in walkthrough 1.
2. Click "Start over".
3. Look for: the result is gone, the tray is empty, and the status line reads "No file selected. No run is in progress."
4. Select another file and run it. The result belongs to the new file only.

### Walkthrough 8. Keyboard only

Do not use the mouse for this walkthrough.

1. Press Tab until a heavy outline appears around "Choose file". Press Enter or Space. The system file dialog opens. Choose `PEOPLE.DBF` with the arrow keys, or press Cmd-Shift-G and type a path, then press Return.
2. Press Tab to "Choose memo file". Press Enter, and choose `PEOPLE.FPT`.
3. Press Tab to "Start". Press Enter or Space.
4. Focus moves to the heading "Result" by itself. Press Tab to move on through the result. You pass "Previous page" and "Next page" when a diagnostic list has more than one page, then the table buttons for an Access file, the scrollable "Table preview" (use the arrow keys to scroll it), and the download buttons.
5. For an Access file, press Enter or Space on a table button. The selected table changes and the marker "Selected" moves.
6. Press Tab to "Start over". Press Enter.

A good result: every control can be reached and used, the focus outline is always visible, and focus never gets stuck. Not run in a browser; the focus styles are in the stylesheets of each component.

### Walkthrough 9. Reduced motion

The app animates two things when a result appears. The report slides into view over 800 ms (the class `reveal`), and the stamp lands, starting larger and faint (the class `stamp`). Buttons and the tray also have short transitions.

1. Run `PEOPLE.DBF` with normal settings. Watch the report reveal and the stamp landing.
2. Turn on reduced motion in one of two ways:
   - macOS: System Settings > Accessibility > Display > Reduce motion. Reload the page.
   - Chrome DevTools: open DevTools, then the Rendering panel (three-dot menu, More tools, Rendering). Set "Emulate CSS media feature prefers-reduced-motion" to "prefers-reduced-motion: reduce".
3. Click "Start over" and run the file again.

A good result: the report and the stamp appear at once in their final state, with no animation. Not run in a browser; the rules are in `packages/web/src/theme/motion.css`.

### Walkthrough 10. Proving that nothing is uploaded

Use the preview (`http://localhost:4173/`). Run it in a Chrome window with no extensions, or extension traffic will appear in the list.

**Part 1. The network list.**

1. Open DevTools (Cmd-Option-I) and select the Network tab.
2. Check "Disable cache".
3. Reload the page. Only requests to the same address (`localhost:4173`) appear: the page, one script, one stylesheet, the fonts and one image. Their names come from the build, for example `index-<hash>.js`, `style-<hash>.css`, `space-mono-latin-400-normal-<hash>.woff2` and `grain-<hash>.png`.
4. Select `PEOPLE.DBF` and click "Start".
5. On the first run, one new same-address request appears: the worker script, named `exhume.worker-<hash>.js`. The app creates its background worker when the first run starts. After that, no request appears.
6. Click a download button. A `blob:` address may appear. A blob is a file made in the browser's own memory. It is not a network request.

**Part 2. Offline.**

1. With the page loaded and one file already processed (so the worker exists), set the throttling menu in the Network tab to "Offline". Or turn Wi-Fi off.
2. Click "Start over", select `testV2007.accdb` and click "Start".
3. A good result: the file is processed and the result appears.

If you go offline before the first run, the worker script cannot be fetched, and the run may fail. That is the reason for processing one file first. Turning Wi-Fi off alone does not stop requests to `localhost`, so the DevTools "Offline" setting is the stronger test. Not run in a browser.

**Part 3. The policy.** Open `view-source:http://localhost:4173/` in a new tab. Find the line:

```
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'none'; worker-src 'self'; base-uri 'none'; form-action 'none'; object-src 'none'">
```

Point at `connect-src 'none'`. It tells the browser to refuse every network connection the page tries to make, including `fetch`. For a stronger demonstration, open the DevTools Console on the preview page and enter `fetch('https://example.com')`. The browser should refuse it with a message about the Content-Security-Policy. Not run in a browser.

### Walkthrough 11. Open the output in other programs

Download the files from walkthrough 1. The ZIP opens by double-click in Finder.

**The CSV (`PEOPLE.csv`).** Open it in Numbers or Excel, or in a text editor first.

- The first column is `_deleted`. `0` is a live record and `1` is a record marked deleted. Exhumed keeps deleted records and flags them. `PEOPLE.DBF` has none, so every value is `0`.
- Then come the table's own columns. Dates are written as `1960-02-12`. A null value is an empty field.
- The file has no byte order mark. In Excel, use Data > From Text/CSV and select UTF-8 if accented letters look wrong. This matters most for the Natural Earth file.
- A cell that starts with `=RAW:` holds bytes Exhumed could not decode, written as base64url text. `unsupportedFieldsTestV2007.Test.csv` has them, for example `=RAW:__5zb21lZGF0YQ`. Excel or Numbers may read such a cell as a formula and show an error. The text in the file is intact. Open the file in a text editor to see it. Not run in Numbers or Excel.

**The text report (`PEOPLE.report.txt`).** Open it in a text editor. It begins with the statement "This report lists the checks performed and their results. It does not state that the conversion is correct." Then it has these sections, in order: SOURCE, ROWS, COLUMNS, CHECKS, DIAGNOSTIC SUMMARY and DIAGNOSTICS. The line "Outcome: RECOVERED" refers to the conversion outcome. The warning is under DIAGNOSTIC SUMMARY.

To test the report yourself: compare "Returned: 2" with the two data rows in the CSV, and compare each column's checksum line with the "Columns" table on screen.

## c. Try the command line

Build it:

```
npm run build -w exhumed
```

The command takes one file. It decides between dBase and Access from the file contents, not from the extension. Run these from the repository root. The folder `tmp/` is ignored by git.

### A dBase file

```
node packages/cli/dist/bin.js samples/dbf/codebase/PEOPLE.DBF --out-dir tmp/demo-cli/people
echo $?
```

Output on 2026-12-03:

```
recovered, with warnings; see the report. Files written: tmp/demo-cli/people/PEOPLE.report.json, tmp/demo-cli/people/PEOPLE.report.txt, tmp/demo-cli/people/PEOPLE.csv
```

The exit code is `1`. The command found `PEOPLE.FPT` beside the file and used it. It wrote three files: the JSON report, the text report and the CSV.

### An Access file

```
node packages/cli/dist/bin.js samples/access/jackcess/testV2007.accdb --out-dir tmp/demo-cli/access
echo $?
```

The summary line starts:

```
recovered, with warnings; see the report. Tables recovered: 4. Files written: 14.
```

It then lists the first 10 paths and ends with "4 further paths omitted." The exit code is `1`. The folder holds `testV2007.report.json` and `testV2007.report.txt` for the file, and for each table a CSV, a JSON report and a text report, for example `testV2007.Table1.csv`.

### Exit codes

| Code | Meaning                                       | Verified with                                                       |
| ---- | --------------------------------------------- | ------------------------------------------------------------------- |
| 0    | Recovered, no warnings                        | `samples/dbf/codebase/DATA3.DBF`                                    |
| 1    | Recovered, with warnings listed in the report | `PEOPLE.DBF`, `testV2007.accdb`                                     |
| 2    | Unreadable; no table was produced             | `README.md` passed as the input file                                |
| 64   | Usage error                                   | no arguments, a missing file, an unknown option, an existing output |

For `DATA3.DBF` the summary line reads "recovered, no warnings." For `README.md` it reads "unreadable; no table was produced." and only the two reports are written.

### Overwrite refusal and `--force`

Run the same command a second time:

```
node packages/cli/dist/bin.js samples/dbf/codebase/PEOPLE.DBF --out-dir tmp/demo-cli/people
echo $?
```

Output, with exit code `64`:

```
Usage error. Expected: output files that can be written. Found: Output file already exists: tmp/demo-cli/people/PEOPLE.report.json. Expected no existing output; nothing was written. Use --force to replace it.
Run with --help for usage.
```

Nothing is written when any file of the set exists. Add `--force` to replace the files:

```
node packages/cli/dist/bin.js samples/dbf/codebase/PEOPLE.DBF --out-dir tmp/demo-cli/people --force
echo $?
```

The summary line appears again and the exit code is `1`. The Access file behaves the same way.

### Other commands

```
node packages/cli/dist/bin.js --help
node packages/cli/dist/bin.js --version
```

`--version` prints `0.0.0`. With no file, the command prints "Usage error. Expected: valid arguments. Found: Expected exactly one input file. Found 0." and exits with code `64`.

### Compare with the web app

Run the web app and the command line on `testV2007.accdb`. Compare the file names in the web "Downloads" section with the files in `tmp/demo-cli/access`. They are the same 14 names. The repository has a test for this (`packages/cli/test/output-set-parity.samples.test.ts`).

When you finish, delete the output: `rm -rf tmp/demo-cli`.

## d. Try the MCP server in Kiro

### Build

```
npm run build -w @exhumed/mcp
```

### Why the folder matters

The server reads and writes only inside the folder it was started in (`process.cwd()`). A path outside that folder is refused. The configuration below starts the server in `samples/`, so the paths in the prompts are relative to `samples/`.

### Configuration

Create `.kiro/settings/mcp.json` in the repository, or `~/.kiro/settings/mcp.json` for all workspaces:

```json
{
  "mcpServers": {
    "exhumed": {
      "command": "sh",
      "args": [
        "-c",
        "cd /Users/ricardo/Projects/Devpost/Kiroween2026/exhumed/samples && node ../packages/mcp/dist/main.js"
      ]
    }
  }
}
```

The path is specific to your machine. If you create the file inside the repository, do not commit it. Put it in the user-level file instead if you prefer.

### Check that Kiro found it

1. Open the Kiro panel and find the MCP server view.
2. The server `exhumed` should be listed, with three tools: `exhume_dbf`, `exhume_access` and `render_report`. The server was started over stdio on 2026-12-03 with this exact command, and it listed those three tools.
3. If the server does not appear or shows an error, check that `packages/mcp/dist/main.js` exists and that the path in the file is correct. Kiro may ask you to approve each tool call.

### Prompt 1. Preview a table

> Use the exhume_access tool on access/jackcess/testV2007.accdb and show me a preview of the first table.

What to expect, from a real call to the server:

- The outcome `recovered_with_warnings`.
- The naming list: index 0 Table1, 1 Table2, 2 Table3, 3 Table4. Each slug equals its name.
- A preview of Table1 with columns A to I and 2 rows. Without a `table` argument the first table is previewed.
- Asking for Table3 returns a preview with the columns a and b and 0 rows. The tool states `includedRows` 0.

### Prompt 2. Write the output set to a folder

First create the folder. The server does not create it.

```
mkdir samples/out-demo
```

> Use exhume_access on access/jackcess/testV2007.accdb with outputDir out-demo.

What to expect:

- A result with no preview and a count of written files: 14 files, 170,866 bytes.
- `samples/out-demo` holds the same 14 file names that the command line wrote.
- Run the same prompt again. The tool refuses: "A file already exists at the output path. No file was written. Set overwrite to true to replace it. Path: out-demo/testV2007.report.json". Add "with overwrite true" to replace the files.

Delete the folder when you are done. Do not commit it:

```
rm -rf samples/out-demo
```

Two refusals you can show: a `.dbf` file passed to `exhume_access` is refused with "The file is not an Access file. It was identified as a dBase file." And a path such as `../README.md` is refused with "The path resolves outside the directory the server was started in. No file was accessed."

### Prompt 3. Render a report

> Take the file report from the previous call and render it with render_report.

What to expect: plain text that starts with "This report lists the checks performed and their results. It does not state that the conversion is correct." Then "Outcome: RECOVERED", and the sections SOURCE, ENCODING, TABLES (Table 0 to Table 3, with row counts 2, 0, 0, 0) and SKIPPED OBJECTS.

## e. Manual test checklist

A quick pass before recording. Tick each item.

### Setup

- [ ] `node --version` prints the version you expect.
- [ ] `npm install` finishes without errors.
- [ ] `npm run build` finishes with exit code 0.

### Web app

- [ ] The preview starts and prints `http://localhost:4173/`.
- [ ] The page shows the title, the tagline, "Select a file", and the footer text.
- [ ] "Start" is disabled before a file is selected.
- [ ] Walkthrough 1: PEOPLE.DBF with PEOPLE.FPT shows RECOVERED WITH WARNINGS, 1 warning `DBF_LANGUAGE_DRIVER_ABSENT`, 2 rows, and `PEOPLE.exhumed.zip` with 3 files.
- [ ] Walkthrough 1: PEOPLE.DBF without the memo file shows 2 warnings, including `MEMO_FILE_MISSING`.
- [ ] Walkthrough 1: DATA3.DBF with DATA3.FPT shows RECOVERED and "No diagnostics were raised."
- [ ] Walkthrough 2: testV2007.accdb lists four tables, and the table buttons switch the report and the preview.
- [ ] Walkthrough 2: the ZIP reads "Download testV2007.exhumed.zip, 14 files in one archive".
- [ ] Walkthrough 3: SHOWDATA.DBF shows 4 warnings with the codes listed above.
- [ ] Walkthrough 4: unsupportedFieldsTestV2007.accdb shows `MDB_COLUMN_TYPE_UNKNOWN` twice and `MDB_COLUMN_TYPE_UNSUPPORTED` once.
- [ ] Walkthrough 5: the Natural Earth file shows 177 rows, 168 columns, 951 warnings and 10 diagnostic pages.
- [ ] Walkthrough 6: the renamed copy shows the mismatch note and is read as a dBase file.
- [ ] Walkthrough 7: "Start over" clears the page and returns the status line to "No file selected. No run is in progress."
- [ ] Walkthrough 8: the whole flow works with the keyboard and the focus outline is visible.
- [ ] Walkthrough 9: with reduced motion on, the report and the stamp appear without animation.
- [ ] Walkthrough 10: the Network tab lists same-address requests only, and processing works offline.
- [ ] Walkthrough 10: view-source shows the Content-Security-Policy line with `connect-src 'none'`.
- [ ] Walkthrough 11: the CSV opens, with `_deleted` as the first column, and the text report opens in an editor.
- [ ] Every downloaded file lands in the Downloads folder with the expected name.

### Command line

- [ ] `npm run build -w exhumed` finishes with exit code 0.
- [ ] PEOPLE.DBF writes 3 files, prints the summary line, and exits with code 1.
- [ ] testV2007.accdb prints "Tables recovered: 4. Files written: 14." and exits with code 1.
- [ ] DATA3.DBF exits with code 0.
- [ ] A second run is refused with exit code 64, and `--force` replaces the files.
- [ ] `rm -rf tmp/demo-cli` has removed the output.

### MCP server in Kiro

- [ ] `npm run build -w @exhumed/mcp` finishes with exit code 0.
- [ ] Kiro lists the server `exhumed` with three tools.
- [ ] Prompt 1 returns the four table names and a preview of Table1.
- [ ] Prompt 2 writes 14 files to `samples/out-demo`, and a repeat is refused.
- [ ] `samples/out-demo` is deleted, and `git status` does not show it.
- [ ] Prompt 3 returns the plain-text report.

### Cleanup

- [ ] `/tmp/PEOPLE.mdb` is deleted.
- [ ] `git status` shows no stray files.

## f. Prepare the demo and the video

### Suggested script, at most 3 minutes

Speak plainly and in the same dry tone as the product. Do not describe the product as correct. Say what was checked.

**0:00 to 0:20. The problem.**
Bookkeepers and IT providers hold client data in dBase and Access files. Microsoft retired Access 2021 on 2026-10-13. The files still have to be moved, once, and the person moving them has to know what was lost. Show the title screen.

**0:20 to 0:45. Privacy first.**
Open the preview with DevTools on the Network tab and "Disable cache" checked. Reload and point out that only same-address requests appear. Say that client files are confidential and that the network tab listed only requests to the local server. Say that the page policy sets `connect-src` to `none`, so the browser refuses outside connections, and that files are processed in the browser. Show the line `connect-src 'none'` in view-source if time allows. Switching the Network tab to "Offline" before the next step is optional; the automated video does not do it.

**0:45 to 1:35. The web walkthrough.**
Select `samples/access/jackcess/testV2007.accdb` and click "Start". Show the stamp, RECOVERED WITH WARNINGS, and explain it: one warning, about the file's internal catalog. Scroll the "Verification report": row counts, a checksum per column, the checks. Click Table1, then Table2, to show that each table has its own report and preview. Click "Download testV2007.exhumed.zip, 14 files in one archive". Say that a table is never offered without its reports.

**1:35 to 1:55. Honesty.**
Click "Start over" and select `samples/dbf/codebase/SHOWDATA.DBF`. Show the four warnings by code. Say that the product reports a damaged file loudly and does not present it as clean. The automated video then starts a run on `samples/dbf/natural-earth/ne_110m_admin_0_countries.dbf` and cancels it, to show that the status line says so and the selected files are kept.

**1:55 to 2:15. Parity.**
Show Terminal with the command on `testV2007.accdb` and the summary line "Tables recovered: 4. Files written: 14." Then show Kiro with the MCP server and prompt 1 or prompt 3. Say that the web app, the command line and the MCP server produce the same files.

**2:15 to 2:45. The Kiro story.**
Show `.kiro/` in the file tree. Cover these points:

- 11 specs in `.kiro/specs`: `dbf-parser`, `access-parser`, `verification-report`, `cli`, `mcp`, `web-app`, `access-surfaces`, `cli-fixes`, `eof-marker-and-offset-wording`, `deleted-slot-attribution` and `mcp-preview-size-bound`. A twelfth spec, `hackathon-prep`, covers this documentation.
- 4 steering files in `.kiro/steering` that act as hard rules: `product.md`, `tech.md`, `testing.md` and `format-archaeology.md`. They set the tone, the zero-dependency core, the five parser invariants and the rule that a file is wrong until checked.
- Property-based tests come first. Each parser has a property test for truncation, round trip, bounds, idempotence and codepage stability.
- Bugfix specs that found real root causes. In `deleted-slot-attribution`, a warning that looked like it belonged to a user table came from the system catalog, so it got its own code, `MDB_CATALOG_DELETED_SLOT_EMPTY`. In `mcp-preview-size-bound`, the MCP preview was double-escaped in the text block of the response, which pushed responses over the 1 MiB limit.

**2:45 to 3:00. The close.**
Say what the product sells: fidelity and proof. State the limits in one sentence: read-only, Access tables only, no encrypted files, and reports that state what was checked and do not claim correctness. Show the repository address.

### Recording tips

- Record at 1920 by 1080. Set browser zoom to 110 to 125 percent so the text is readable in a compressed video.
- Use a clean Chrome profile with no bookmarks bar and no extensions. Extensions add requests to the Network tab.
- Empty the Downloads folder before you start, so the downloads on screen are the ones you made.
- Turn on Do Not Disturb. Close messaging and mail applications.
- Record with macOS screen recording (Cmd-Shift-5). Choose the microphone in Options. Record the whole screen or a fixed window.
- Make a 20-second test recording first. Check the sound level and that the text can be read.
- Keep sensitive files out of view: no client files, no private folder names in file dialogs, no personal tabs. Use only the files in `samples/`.
- Rehearse against the 3-minute limit. Cut walkthrough steps before cutting the privacy and honesty parts.

### Have open beforehand

- Terminal tab 1: the web preview running at `http://localhost:4173/`.
- Terminal tab 2: the repository root, ready for the command line step.
- Chrome, one window, at `http://localhost:4173/`, with DevTools open on the Network tab and a second tab on `view-source:http://localhost:4173/`.
- Finder, showing the sample files: `testV2007.accdb` and `SHOWDATA.DBF`.
- Kiro, with the repository open, the MCP server running, and prompt 1 or 3 ready.
- Kiro file tree, expanded to `.kiro/specs` and `.kiro/steering`.
- An empty Downloads folder.
- This guide, for reference. Keep it off the recorded screen.

### Automated demo video

The repository can produce the demo video without a manual recording. The narration text is in `demo/narration.json`; the script in this section follows it.

```
DEMO_VOICE="Ava (Premium)" npm run demo:video
```

What the script does: it builds the web app, records a scripted Chromium walkthrough, narrates each scene with the macOS voice, and mixes picture and sound with ffmpeg. Nothing leaves the machine.

Prerequisites:

- macOS, with the narration voice installed. `DEMO_VOICE` names the voice. If it is unset, the script uses "Ava (Premium)" and falls back to "Zoe (Premium)" only when Ava is not installed. A voice named in `DEMO_VOICE` is never replaced; if it is missing, the script stops and says so.
- To install a voice: System Settings > Accessibility > Spoken Content > System voice > Manage Voices > English > Ava (Premium) or Zoe (Premium).
- `ffmpeg` and `ffprobe` on the PATH.
- The Playwright browser, installed once with `npx playwright install chromium`.
- Optional: `DEMO_RATE`, the speaking rate in words per minute, an integer from 1 to 1000. If it is unset, the voice keeps its natural rate.

Runtime: a few minutes.

Output:

| Path                        | Content                                       |
| --------------------------- | --------------------------------------------- |
| `demo/out/exhumed-demo.mp4` | The video with narration                      |
| `demo/out/exhumed-demo.srt` | Captions                                      |
| `demo/out/frames/`          | Frames extracted from the video, for checking |

Two notes on the Cancel scene. It uses `samples/dbf/natural-earth/ne_110m_admin_0_countries.dbf`. The sample runs end quickly, so the recorder briefly holds back the worker script so that the run is still in progress when Cancel is clicked. The product code is not changed. Check the extracted frames before publishing the video.

## g. Presentation outline for judges

Five to seven slides. Each is a set of talking points.

### 1. The problem

- Client data is stuck in dBase (`.dbf`, with `.dbt` or `.fpt` memo files) and Access (`.mdb`, `.accdb`) files.
- Microsoft retired Access 2021 on 2026-10-13.
- These files are old, copied through floppies and FTP, and often damaged. Headers state lengths and counts that are wrong.
- Free tools such as LibreOffice and mdbtools open many of them. They do not produce a verification report.

### 2. Who it is for

- Bookkeepers, accountants and managed service providers who migrate a client's data once.
- Not developers. The reports and messages must be readable by a bookkeeper and say what to do.
- One-time purchase. No subscription, no account, no telemetry on file contents.

### 3. The demo

- The web app: select a file, see the stamp, read the report, switch tables, download a ZIP.
- The same file through the command line and through Kiro with MCP.
- A damaged file that keeps its warnings.

### 4. The verification report is the product

- Every conversion produces a normalized table and a report together. The table is never released without the report.
- The report holds row counts, a checksum per column, the type mapping of each column, the checks performed and every diagnostic raised.
- Deleted records are kept and flagged. Null, empty and zero stay distinct. Lossy conversion is allowed only when it is reported.
- The report states what was checked and what passed. It never states that a conversion is correct.

### 5. Local-only privacy

- The web app parses in a browser worker. No upload, no telemetry, no browser storage.
- The page's Content-Security-Policy sets `connect-src 'none'`. A judge can read it in view-source and watch the Network tab.
- The command line and the MCP server run locally. The MCP server reads and writes only inside the folder it was started in.

### 6. How Kiro was used

- 11 specs in `.kiro/specs`, each with requirements or a bug analysis, a design and tasks.
- 4 steering files that act as hard rules: product, tech, testing and format archaeology.
- Property-based tests written before the example tests, with five invariants for every parser.
- Two bugfix specs that found real root causes: catalog deleted slots misattributed to user tables, and an MCP preview double-escaped in the text block.
- All `.kiro/` artifacts and all code were produced in Kiro, as the README states.

### 7. Limits and next steps

Limits, stated plainly:

- Read-only. Exhumed does not write `.dbf`, `.mdb` or `.accdb` files.
- No encrypted Access files.
- Access tables only. Forms, reports, queries, macros and VBA are not read.
- Only `.dbf` with `.dbt`/`.fpt`, `.mdb` and `.accdb`. No Lotus Notes `.nsf`, Paradox, `.xls` or fixed-width copybooks.
- Reports state the checks performed and what passed. They do not claim that a conversion is correct.
- When a dBase file has no language driver byte, Exhumed assumes CP1252 and reports it. Bytes it cannot map are replaced and reported.
- The web app refuses files above 512 MiB and notes files above 32 MiB. The command line has no such limit.

Next steps, to be set by you: a hosted demo, more sample files, and feedback from a first bookkeeper or provider.

## h. Submission checklist

Verify each item against the official rules at https://kiroween.devpost.com/rules; this list was written without access to that page.

- [ ] Deadline: 2026-12-04, 2:00 pm PT (22:00 UTC, because PT is UTC-8 in December). Submit before it, with time to spare.
- [ ] The repository is public.
- [ ] The AGPL-3.0 license is visible in the GitHub About panel. The `LICENSE` file is in the repository root.
- [ ] `.kiro` is committed and is not gitignored. On 2026-12-03, `.kiro` files were tracked and `git check-ignore` did not match them. The new `.kiro/specs/hackathon-prep/` folder is untracked until you commit it.
- [ ] A hosted demo URL (to be set up). Open it in a clean browser and repeat walkthroughs 1, 2 and 10 there.
- [ ] A video link on YouTube or Vimeo, public or unlisted as the rules allow. The video is at most 3 minutes.
- [ ] The category. Resurrection is suggested, because the product recovers data from abandoned formats. Costume Contest is possible. Confirm the category names and the entry rules on the Devpost page.
- [ ] A Kiro usage write-up: the specs, the steering files, property-based tests first, and the two bugfix specs. Section f has the material.
- [ ] The README links to `docs/DEMO.md`, the hosted demo and the video.
- [ ] `git status` is clean, and no sample outputs, `tmp/` files or client data are committed.
