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
