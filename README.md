# Exhumed

**Data recovery from dBase and Access files, with a verification report.**

Exhumed reads tables from `.dbf` files (dBase, FoxPro, Clipper) with `.dbt` or `.fpt` memo files, and from Access `.mdb` and `.accdb` files, read-only. Each conversion produces a normalized table and a verification report. The report lists row counts, a checksum per column, the type mapping of each column, and every diagnostic raised. It states what was checked and what passed. It does not claim that a conversion is correct.

Processing is local, in the browser, on the command line, or in a local MCP server. Files are not uploaded.

## Why I built this

Legacy dBase and Access data still lives in old systems — inventory, archives, clinic records — and conversion tools either silently corrupt it or give you no way to check. Exhumed converts read-only and ships a verification report that states what was checked and what passed. It deliberately does not claim a conversion is "correct" — it gives you the evidence to decide.

## Status

The web app, the command line, and the MCP server work and produce the same output files. The test suites cover the core parsers, the three surfaces, and an end-to-end run in Chromium.

To try it as a user, follow [docs/DEMO.md](docs/DEMO.md).

## Surfaces

- **Web app** (`packages/web`): select a file, process it in the browser, download CSV and reports. See Web app below.
- **CLI** (`packages/cli`): see Command line below.
- **MCP server** (`packages/mcp`): see MCP server below.

## Scope

| Supported                                         | Not supported                                   |
| ------------------------------------------------- | ----------------------------------------------- |
| `.dbf` with `.dbt`/`.fpt` memo                    | Lotus Notes `.nsf`, Paradox, `.xls`             |
| `.mdb` / `.accdb` tables (read-only, unencrypted) | Encrypted Access files                          |
| CSV output with JSON and plain-text reports       | Writing `.dbf`, `.mdb`, or `.accdb` files       |
| One ZIP of all output files (web app)             | Access forms, reports, queries, macros, and VBA |
|                                                   | Fixed-width copybooks                           |

## Outputs

Every conversion, dBase or Access, produces two outputs together:

1. **Normalized table.** Column definitions and rows, including deleted-record flags. A blank value, a null, and zero are kept distinct.
2. **Verification report.** A record of what was checked, what passed, and every diagnostic raised.

The table is never returned without its report.

## Parsing a `.dbf` file

`exhumeDbf` in `packages/core` is the entry point. It takes bytes and returns data. It does no file I/O and does not throw.

```ts
import { exhumeDbf, renderReportText } from '@exhumed/core';

function exhumeDbf(bytes: Uint8Array, memo?: Uint8Array): Exhumation;
```

- `bytes` is the contents of the `.dbf` file.
- `memo` is the contents of the `.dbt` or `.fpt` sidecar, when one exists. The caller reads it; core does not look for files.

The `Exhumation` result has two forms:

| Form                                 | Meaning                                                              |
| ------------------------------------ | -------------------------------------------------------------------- |
| `{ ok: true, table, report }`        | A table was produced. It may carry warnings, which the report lists. |
| `{ ok: false, table: null, report }` | Nothing usable was produced. The report outcome is `UNREADABLE`.     |

A report is present in both forms.

### Report fields

- `schemaVersion`, `statement`, `outcome` (`RECOVERED` or `UNREADABLE`).
- `source`: input byte lengths, optional SHA-256 digests, version byte, and the codepage used.
- `rows`: record count declared in the header, record count the buffer supports, and the count returned.
- `columns`: per column, name, type mapping, and a checksum (`SHA-256/exhumed-column-v1`).
- `lossyColumnCount`: columns where conversion lost information.
- `checks`: each check performed, with its result.
- `diagnosticSummary` and `diagnostics`: every diagnostic raised, by code and in full.
- `summary`: counts of checks passed, checks failed, and warnings.

The report states what was checked and what passed. It does not state that a conversion is correct.

### Plain-text report

`renderReportText(report)` returns the report as plain text for printing or filing with client records.

```ts
const result = exhumeDbf(bytes, memo);
const text = renderReportText(result.report);
```

### Public surface

`parseDbf`, which returns a table without a report, is not part of the package's public surface. Use `exhumeDbf`.

## Command line

```
exhumed [options] <file.dbf | file.mdb | file.accdb>
```

The command takes one file. It decides whether the file is dBase or Access from the file contents, not from the extension. Access files (`.mdb`, `.accdb`) are read and never modified. Memo sidecars (`.dbt`, `.fpt`) apply to dBase files only.

Options: `--out-dir <dir>` writes output to `<dir>`, which is created if missing. `--force` replaces existing output files. `--help` and `--version` print and exit.

### Output files

For a `.dbf` file, the command writes `{stem}.csv`, `{stem}.report.json`, and `{stem}.report.txt`.

For an Access file, the command writes:

- `{stem}.report.json` and `{stem}.report.txt`: the report for the whole file. The text report ends with an OUTPUT FILES section. Each table in the JSON report carries a `slug` field. Both show which table produced which CSV.
- For each table, `{stem}.{slug}.csv`, `{stem}.{slug}.report.json`, and `{stem}.{slug}.report.txt`.

Example, for an Access file `ledger.mdb` with tables `Customers` and `Q1 Sales`:

```
exhumed --out-dir recovered ledger.mdb
```

This writes `ledger.report.json`, `ledger.report.txt`, `ledger.Customers.csv`, `ledger.Q1_Sales.csv`, and a report pair for each table, into `recovered/`.

`{stem}` is the input file name without its final extension. `{slug}` is the table name with every character other than letters, digits, hyphen, and underscore replaced by an underscore, cut to 100 characters. An empty name becomes `table`. A Windows device name such as `CON` or `LPT1` gets `_T` appended. Two slugs that differ only in upper and lower case count as the same, because macOS and Windows treat such file names as the same. The later table then receives a hyphen and its zero-based table number, such as `-2`. If that is also taken, a second number is added, such as `-2-2`.

The OUTPUT FILES section of `{stem}.report.txt` lists, for each table, its zero-based number, its name, and the name of its CSV file. In `{stem}.report.json`, each entry of `tables` carries the same `slug`.

### Existing files

If any file of the output set already exists and `--force` is not given, nothing is written. The check covers the whole set, not each file alone.

### Exit codes

| Code | Meaning                                       |
| ---- | --------------------------------------------- |
| 0    | Recovered, no warnings                        |
| 1    | Recovered, with warnings listed in the report |
| 2    | Unreadable; no table was produced             |
| 64   | Usage error                                   |

For an Access file, the exit code reflects the worst result across the file and its tables.

The command prints one summary line with the outcome, the number of tables recovered, and up to 10 written paths. Further paths are counted, not listed. The reports state what was checked and what passed. They do not state that a conversion is correct.

## MCP server

The MCP server in `packages/mcp` runs locally over stdio (`exhumed-mcp`). File contents are not sent anywhere. It reads and writes only inside the directory it was started in. A path that resolves outside that directory is refused, including through a symbolic link.

It provides three tools.

| Tool            | Purpose                                                               |
| --------------- | --------------------------------------------------------------------- |
| `exhume_dbf`    | Reads a `.dbf` file, with an optional memo sidecar. Returns a report. |
| `exhume_access` | Reads an `.mdb` or `.accdb` file, read-only. Returns a report.        |
| `render_report` | Renders a verification report as plain text.                          |

`exhume_dbf` returns a bounded table preview, or writes the full table as CSV when `outputPath` is given.

### exhume_access

Arguments: `path` (required), `table`, `outputDir`, `overwrite`.

The tool returns `outcome` (`recovered_clean`, `recovered_with_warnings`, or `unreadable`), the file report, the naming list, and `notes`. The naming list gives, for each table, its zero-based `index`, its `name`, and the `slug` used in output file names. The slug rule is the one described under Output files.

Without `outputDir`, nothing is written. The result also holds a preview of one table, limited to 50 rows and 1 MiB. A note states when rows were left out.

`table` selects the table to preview. A string matches a table name exactly, with case and spaces as stored. A number matches a zero-based index. The two are not converted into each other, so `"0"` is a name and `0` is an index. Without `table`, the first table is previewed. A selector that matches no table is an error, and the error text points to the naming list.

```json
{ "path": "ledger.mdb", "table": "Customers" }
```

With `outputDir`, the tool writes the same files, with the same names, as the command line does for an Access file. The result gives the number of files written and their total size in bytes. It holds no preview. The behavior differs from the command line in these respects:

- The directory must exist. It is not created.
- Every planned file is checked before any file is written. If one check fails, nothing is written.
- A symbolic link at any output path is refused, even with `overwrite`.
- An existing file is refused unless `overwrite` is `true`.
- `table` is ignored, and a note says so. Every table is written.

```json
{ "path": "ledger.mdb", "outputDir": "recovered", "overwrite": false }
```

A `.dbf` file passed to `exhume_access` is refused. The error directs the caller to `exhume_dbf`.

### render_report

Argument: `report`. It accepts a per-table report, from `exhume_dbf` or for one Access table, and an Access file report. The file report written by the command line as `{stem}.report.json` is accepted, including its per-table `slug` field, which is ignored. The result is the plain-text report.

## Web app

The web app in `packages/web` processes one `.dbf`, `.mdb`, or `.accdb` file in the browser. The file is not uploaded, and nothing is stored.

### Running it

```
npm run dev -w @exhumed/web
npm run build -w @exhumed/web
npx vite preview
```

`dev` starts the development server. `build` writes a static folder, `packages/web/dist`, which any static file server can serve. `npx vite preview`, run in `packages/web`, serves that folder locally. Opening `index.html` directly from disk (a `file://` address) may fail, because browsers can refuse to start module workers from that address. Serve the folder instead.

### Inputs

- One `.dbf`, `.mdb`, or `.accdb` file. The format is detected from the file contents.
- For a `.dbf` file, an optional memo sidecar: `.dbt` or `.fpt`. An Access file has no memo file. A memo file chosen with an Access file is discarded, and the page says so.
- A file above 32 MiB receives a note before processing. Large files use more memory and may take several minutes. The run is still permitted.
- A file above 512 MiB is refused.

### Local processing

Parsing runs in a Web Worker in the browser. The app makes no network requests, sends no telemetry, and writes to no browser storage. Static tests scan the source for network and storage APIs, and a run-through test checks that no storage API is called. The reports state what was checked and what passed. They do not state that a conversion is correct.

### Content-Security-Policy

`packages/web/index.html` declares this policy:

```
default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'none'; worker-src 'self'; base-uri 'none'; form-action 'none'; object-src 'none'
```

`connect-src 'none'` forbids every remote connection, including `fetch` and `XMLHttpRequest`. `script-src 'self'` permits only scripts served from the app's own origin, so inline scripts do not run. Styles, fonts, images, and workers load from the same origin only. Forms, `<base>` changes, and plug-in objects are forbidden.

### Output files

The app produces the same file names, with the same bytes, as the command line. A test compares the two on the sample files (`packages/cli/test/output-set-parity.samples.test.ts`).

- `.dbf`: `{stem}.csv`, `{stem}.report.json`, and `{stem}.report.txt`.
- Access: `{stem}.report.json` and `{stem}.report.txt` for the file, and for each table `{stem}.{slug}.csv`, `{stem}.{slug}.report.json`, and `{stem}.{slug}.report.txt`. The naming rules are those under Output files in the Command line section.

The files of the set can also be downloaded together as `{stem}.exhumed.zip`.

A CSV is never offered without both of its reports.

### Fonts

The interface uses Spectral and Space Mono, both under the SIL Open Font License. The font files are vendored in `packages/web/src/assets/fonts/` and loaded from the app's own origin. Each family has its license file (`OFL.txt`) in its folder.

### End-to-end test

```
npx playwright install chromium
npm run test:e2e -w @exhumed/web
```

The end-to-end test needs Chromium. The first command installs it.

## Design principles

1. **Files never leave the machine.** Parsing happens in the browser or locally.
2. **Never trust the file.** Length headers lie. Files get truncated. Handle it and report it.
3. **Report what was checked.** A row count alone is not a verification. The report lists each check and its result.
4. **Pure TypeScript.** No `Buffer`, no native modules, no runtime dependencies in the core.

## AI disclosure

Planning notes were drafted with AI assistance before development and then regenerated through Kiro's spec workflow; all .kiro/ artifacts and all code were produced in Kiro.

## License

AGPL-3.0. See [LICENSE](LICENSE).
