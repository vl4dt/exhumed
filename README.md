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
