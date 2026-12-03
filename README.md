# Exhumed

**Verified migration for dead data formats.**

Businesses are stuck with data in formats nobody can read anymore — `.dbf` (dBase/FoxPro/Clipper), `.mdb`/`.accdb` (Access), and the memo sidecars that come with them. The data is alive. The tools that read it are not.

Existing tools are Windows-only, cost $299–$499, and give you no way to prove the migration was faithful. Exhumed runs in the browser, never uploads your files, and produces a verification report you can hand to a client.

## Status

Early development. Built for [Kiroween 2026](https://kiroween.devpost.com).

## Planned surfaces

- **Web app** — drag a file in, parse client-side, export CSV or SQLite
- **CLI** — `npx exhumed inspect | export | verify`
- **MCP server** — expose a resurrected dataset to AI agents

## Scope

| Supported                                  | Not supported (yet)    |
| ------------------------------------------ | ---------------------- |
| `.dbf` + `.dbt`/`.fpt` memo                | Lotus Notes `.nsf`     |
| `.mdb` / `.accdb` (read-only, unencrypted) | Encrypted Access files |
| CSV / TSV                                  | `.xls` BIFF8           |
| In-memory SQLite materialization           | Fixed-width copybooks  |

## Outputs

Every `.dbf` conversion produces two outputs together:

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

`{stem}` is the input file name without its extension. `{slug}` is the table name with every character other than letters, digits, hyphen, and underscore replaced by an underscore, cut to 100 characters. An empty name becomes `table`. A Windows device name such as `CON` or `LPT1` gets `_T` appended. Two slugs that differ only in upper and lower case count as the same, because macOS and Windows treat such file names as the same. The later table then receives a suffix made from its table number, such as `-3`.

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

## Design principles

1. **Files never leave the machine.** Parsing happens in the browser or locally.
2. **Never trust the file.** Length headers lie. Files get truncated. Handle it and report it.
3. **Prove the migration.** A row count is not verification.
4. **Pure TypeScript.** No `Buffer`, no native modules, no runtime dependencies in the core.

## AI disclosure

Planning notes were drafted with AI assistance before development and then regenerated through Kiro's spec workflow; all .kiro/ artifacts and all code were produced in Kiro.

## License

AGPL-3.0. See [LICENSE](LICENSE).

Commercial licenses are available for organizations that cannot accept copyleft terms.
