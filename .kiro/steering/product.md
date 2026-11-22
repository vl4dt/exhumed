# Product

Exhumed recovers data from abandoned binary formats and produces two outputs:
a normalized table and a verification report.

In scope: `.dbf` (dBase, FoxPro, Clipper) with memo sidecars (`.dbt`, `.fpt`),
and `.mdb` / `.accdb` (Access), read-only.
Surfaces: `packages/core` parsers, CLI, MCP server, web app.

## What we sell

Fidelity and proof. Access is not the product. LibreOffice and mdbtools
already open these files for free.

- Every conversion ships a verification report: row counts, per-column
  checksums, type mappings, and every diagnostic raised.
- Never ship a code path that emits a table without a report.
- Lossy conversion is allowed only when reported. Silent coercion, silent
  truncation, and silent row skipping are bugs.
- Prefer a loud partial result with warnings over a clean-looking wrong one.

## Who pays

Bookkeepers, accountants, and MSPs migrating client data once. Microsoft
retired Access 2021 on 2026-10-13.

- One-time purchase. No subscription, no account, no telemetry on file contents.
- Client files are confidential. Process locally (browser, CLI, local MCP).
  Never upload file contents to a server we operate.
- The user is not a developer. Reports and errors must be readable by a
  bookkeeper and actionable without reading source.

## Non-goals

Reject requests in these areas unless the user explicitly changes scope:

- Lotus `.nsf`, Paradox, `.xls`, fixed-width copybooks.
- Writing `.dbf` or `.mdb` / `.accdb` files. Access is read-only.
- Editing, querying, or analyzing the data. We extract and verify.
- Access forms, reports, macros, VBA. Tables only.
- Competing on access or speed. Compete on provable correctness.

## Tone

Dry and archival, like a records office. Applies to UI, CLI output, reports,
README, error messages, and code comments.

- State what was found, what was expected, and where.
- No spooky or horror puns in product copy: no "haunted", "rise from the
  grave", "necromancy". The name is the only joke.
- No exclamation marks, emoji, or marketing adjectives.
- Say "recovered", "verified", "unreadable". Do not say "magic" or "seamless".
- Never claim a conversion is correct. Report what was checked and what passed.
