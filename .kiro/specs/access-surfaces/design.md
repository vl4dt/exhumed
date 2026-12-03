# Design Document: `access-surfaces`

## Overview

This feature wires the already-implemented Access parser (`exhumeAccess`) into
`packages/cli` and `packages/mcp`, and adds a plain-text renderer for
`AccessFileReport` in `packages/core`. No change is made to Access parsing, to
`AccessDatabase`, `AccessFileReport`, or `Report` (schema versions unchanged), or to
the existing `.dbf` code paths' observable behavior.

Three new pieces of shared logic are introduced:

1. `renderAccessFileReportText` (`packages/core`): plain-text rendering of an
   `AccessFileReport`, parallel to the existing `renderReportText`.
2. `slugifyTableNames` (`packages/core`): a pure function mapping an ordered list of
   Access table names to an ordered list of deterministic, collision-free, filesystem
   -safe filename stems (Table_Slugs), plus a manifest pairing each table's index and
   name with its slug.
3. A multi-file Output_Set writer, implemented once per surface (CLI, MCP) because
   each surface's I/O primitives (`FsAccess` vs. injected async `ServerDeps`) differ,
   but both call the same core classification and naming functions so the two
   surfaces never derive different filenames for the same input.

All other work is wiring: classify the input, call the right `exhume*` function,
build/write the right Output_Set, and compute the right exit code or tool response.

## Architecture

```mermaid
flowchart TD
    subgraph Core["packages/core (new)"]
        Classify["classifyInput(bytes): 'ACCESS' | 'DBF'"]
        Slugify["slugifyTableNames(names): TableSlug[]"]
        RenderAccess["renderAccessFileReportText(fileReport)"]
    end

    subgraph CLI["packages/cli (new)"]
        CliDispatch["dispatch: classifyInput -> exhumeAccess | exhumeDbf"]
        CliOutputs["computeAccessOutputPaths(stem, slugs)"]
        CliWrite["writeAccessOutputSet(...)"]
        CliOutcome["resolveAccessOutcome(fileReport, tableReports)"]
    end

    subgraph MCP["packages/mcp (new)"]
        McpDispatch["handleExhumeAccess: classifyInput -> exhumeAccess"]
        McpPreview["buildTablePreview (reused, one table)"]
        McpWrite["writeAccessOutputSet(...) (async)"]
        McpSchemas["AccessFileReportSchema / ExhumeAccessOutputSchema"]
        McpRenderTool["handleRender: Report | AccessFileReport"]
    end

    CliDispatch --> Classify
    McpDispatch --> Classify
    CliOutputs --> Slugify
    McpWrite --> Slugify
    CliWrite --> RenderAccess
    McpWrite --> RenderAccess
    McpRenderTool --> RenderAccess
    CliDispatch -->|exhumeAccess / exhumeDbf| Core
    McpDispatch -->|exhumeAccess| Core
```

Module boundaries are unchanged: `packages/core` gains new pure functions with no
I/O and no new runtime dependency; `packages/cli` and `packages/mcp` each gain new
modules under their own `src/`, and neither imports the other (tech.md). The
Output_Set writer is duplicated, in the same way `tableToCsv` is already duplicated
between `packages/cli/src/csv/write-csv.ts` and `packages/mcp/src/csv.ts` rather than
shared, because the two packages' filesystem seams (`FsAccess` synchronous methods vs.
`ServerDeps` async methods) are different enough that a shared implementation would
need its own abstraction layer; the two implementations are each small and each
mirrors the other's rules in a doc comment, exactly as `csv.ts` already does.

## Components and Interfaces

### 1. `packages/core/src/classify.ts` (new)

```ts
export type InputFormat = 'ACCESS' | 'DBF';

/**
 * Classifies raw file bytes as Access or DBF by comparing bytes 0x04-0x12 (15 bytes)
 * against the two known Access engine-name strings ("Standard Jet DB",
 * "Standard ACE DB"). Anything else, including a buffer too short to hold that
 * field, is DBF; exhumeDbf's own header diagnostics describe why a non-DBF, non
 * -Access buffer cannot be read. Pure; never throws.
 */
export function classifyInput(bytes: Uint8Array): InputFormat;
```

Reuses the existing constants `ENGINE_NAME_OFFSET` (0x04) and `ENGINE_NAME_LENGTH`
(15) that `packages/core/src/access/header.ts` already exports, so the classifier
cannot drift from the parser's own definition of an Access file. `classifyInput` is
exported from `packages/core/src/index.ts`.

### 2. `packages/core/src/report/table-naming.ts` (new)

```ts
export interface TableNamingEntry {
  index: number;
  name: string;
  slug: string;
}

/**
 * Derives one filesystem-safe, deterministic, collision-free filename stem (slug)
 * per table name, preserving input order. Pure; never throws; does not depend on
 * Map/Set iteration order, locale, or wall clock.
 *
 * Algorithm:
 * 1. For each name, build a candidate by replacing every character that is not an
 *    ASCII letter, digit, hyphen, or underscore with '_', collapsing a resulting
 *    empty string to 'table'.
 * 2. Truncate the candidate to 100 characters (leaving room for a disambiguation
 *    suffix within the 128-character bound).
 * 3. Uppercase-compare the candidate against the Windows reserved device names
 *    (CON, PRN, AUX, NUL, COM1-COM9, LPT1-LPT9); if it matches, append '_T'.
 * 4. Disambiguate left-to-right: if the ASCII-lowercased form of a candidate
 *    (after steps 1-3) equals the ASCII-lowercased form of an earlier table's
 *    final slug, append '-' followed by the table's own index (0-based). If that
 *    result also collides (e.g. an earlier name sanitized to 'a-1'), append
 *    '-2', '-3', ... until it does not. The base is shortened as needed to keep
 *    the slug within 128 characters.
 */
export function slugifyTableNames(names: readonly string[]): TableNamingEntry[];
```

Step 4 compares slugs case-insensitively (ASCII-lowercased; slugs are ASCII by
construction, so no locale-dependent folding is involved). macOS and Windows
filesystems fold case, so `"Table1"` and `"table1"` would otherwise write to the same
file. They receive distinct slugs (`Table1` and `table1-1`); the first keeps its
original casing. Requirement 3.5 is judged under this case-insensitive comparison.
Core remains filesystem-agnostic: it does not consult the host filesystem.

### 3. `packages/core/src/report/render-access.ts` (new)

```ts
export function renderAccessFileReportText(
  fileReport: AccessFileReport,
  options?: RenderOptions,
): string;
```

Structure mirrors `render.ts`'s `renderReportText`: a `render` inner function wrapped
in try/catch returning the same `FALLBACK_TEXT`-style string on any failure, built
from the same defensive `rec`/`list`/`str`/`num`/`bool`/`orNone` helpers (exported
from `render.ts` for reuse, or duplicated locally with a comment noting the mirrored
contract — reuse is preferred since both are in `packages/core/src/report/`).

Section order (fixed):

1. `statement` (first line).
2. `Outcome: <outcome>` plus, when `UNREADABLE`, the first error diagnostic's
   explanation (meaning/effect/action), matching `render.ts`'s existing UNREADABLE
   handling.
3. `SOURCE`: format, engine, format byte, page size, encrypted, input byte length and
   digest.
4. `ENCODING`: codepage number (or "not available" when null) and text encoding.
5. `TABLES`: one line per `AccessFileReportTable` entry (index, name, row count,
   diagnostic count), or "No tables were recovered." when empty.
6. `SKIPPED OBJECTS`: grouped by `type`, each group listing its member names, or "No
   objects were skipped." when empty.
7. `DIAGNOSTICS`: same per-code grouping, `maxPerCode` cap, and explanation lookup
   `render.ts`'s `renderDiagnostics` already implements, reused via a shared helper
   (both renderers' diagnostics arrays are `ReportDiagnosticEntry[]`, so the existing
   `renderDiagnostics` function is reused unchanged rather than reimplemented).

`renderAccessFileReportText` is exported from `packages/core/src/index.ts`.

### 4. `packages/core/src/index.ts` (additive exports)

Adds `classifyInput`, `slugifyTableNames`, `TableNamingEntry`, and
`renderAccessFileReportText` to the existing export list. No existing export changes.

### 5. `packages/cli/src/dispatch.ts` (new)

```ts
export type DispatchedExhumation =
  | { format: 'DBF'; exhumation: Exhumation }
  | { format: 'ACCESS'; exhumation: AccessExhumation };

/**
 * Classifies dbfBytes with Core's classifyInput and calls exhumeDbf (with
 * memoBytes, when present) or exhumeAccess. Access inputs never receive a
 * memoBytes argument, matching Requirement 2.3.
 */
export function dispatchExhumation(
  bytes: Uint8Array,
  memoBytes: Uint8Array | undefined,
): DispatchedExhumation;
```

`cli.ts`'s `runUnguarded` calls `locateInputs` as today, but skips the memo-sidecar
search entirely when `classifyInput(dbfBytes) === 'ACCESS'` (Requirement 2.3): the
classification happens before `locateInputs`, and `locateInputs` gains a `skipMemo:
boolean` parameter (default `false`) rather than being called unconditionally and
discarding its result, so an Access file never causes a stat/readdir call hunting for
a `.dbt`/`.fpt` sidecar that cannot exist.

### 6. `packages/cli/src/access-outputs.ts` (new)

```ts
export interface AccessOutputPaths {
  fileReportJson: string;
  fileReportText: string;
  tables: Array<{
    index: number;
    name: string;
    slug: string;
    csv: string;
    reportJson: string;
    reportText: string;
  }>;
}

/** Builds every Output_Set path for one Access_File, using slugifyTableNames. */
export function computeAccessOutputPaths(
  targetFile: string,
  outDir: string | undefined,
  tableNames: readonly string[],
): AccessOutputPaths;
```

File names: `{stem}.report.json` / `{stem}.report.txt` for the file-level report
(same convention as the existing single-table `{stem}.report.json`); per table,
`{stem}.{slug}.csv`, `{stem}.{slug}.report.json`, `{stem}.{slug}.report.txt`. The
`{stem}.` prefix on every per-table file (rather than `{slug}.` alone) keeps every
output file for one run grouped by filename prefix in a directory listing, and avoids
a collision between two different input files that happen to produce the same slug
for a same-named table, in an `--out-dir` that already holds another file's outputs.

### 7. `packages/cli/src/access-write.ts` (new)

```ts
export interface AccessWriteResult {
  fileLevel: ['reportJson', 'reportText'];
  tables: Array<{ index: number; written: ('csv' | 'reportJson' | 'reportText')[] }>;
}
export type AccessWriteOutcome =
  | { ok: true; value: AccessWriteResult }
  | { ok: false; reason: string; path: string };

/**
 * Writes the full multi-file Output_Set for one Access_File. Checks every path in
 * the set for existence first (Requirement 4.4; reuses the existing checkExisting
 * all-or-nothing pattern from write.ts, generalized to an arbitrary path list).
 * Writes the file-level report pair first, then, for each table in tableReports
 * order whose exhumation succeeded, that table's report pair and CSV. Never writes
 * a table's CSV without both of that table's report files landing in the same call
 * (Requirement 4.2): each table is one planned group of three writes, and a failure
 * partway through the group is returned immediately, leaving the remaining groups
 * (and the files already planned-but-not-yet-attempted) unwritten. A table whose
 * row data could not be produced (ok: false) is unreachable here, since tableReports
 * is empty whenever fileReport.outcome is UNREADABLE (Requirement 4.3).
 */
export function writeAccessOutputSet(
  paths: AccessOutputPaths,
  exhumation: AccessExhumation,
  options: WriteOptions,
  fsAccess: FsAccess,
): AccessWriteOutcome;
```

Implementation reuses `ensureOutDir` and the content-rendering pattern (`() =>
string`, caught and reported as a "could not render" failure) from the existing
`write.ts`, generalized: `checkExisting` already takes a path list, so it is called
with the full flattened list from `AccessOutputPaths` (file-level pair plus every
table's three paths) instead of the fixed three-path list it is called with today;
`write.ts`'s existing single-table call site is unchanged.

### 8. `packages/cli/src/access-outcome.ts` (new)

```ts
export function resolveAccessOutcome(
  fileReport: AccessFileReport,
  tableReports: readonly Report[],
): { outcome: RunOutcome; exitCode: number };
```

Pure lookup, parallel to `resolveOutcome`: `UNREADABLE` (exit 2) when
`fileReport.outcome === 'UNREADABLE'`; otherwise `RECOVERED_WITH_WARNINGS` (exit 1)
when `fileReport.summary.warningCount > 0` or any `tableReports[i].summary.warningCount
> 0`; otherwise `RECOVERED_CLEAN` (exit 0). `cli.ts` calls this function instead of
`resolveOutcome` when `dispatchExhumation` returned `{ format: 'ACCESS' }`.

### 9. `packages/cli/src/cli.ts` (modified)

`runUnguarded` branches on `dispatchExhumation`'s `format`:

- `'DBF'`: existing code path, unchanged.
- `'ACCESS'`: compute `AccessOutputPaths` from the names in
  `exhumation.fileReport.tables` (even on `UNREADABLE`, where `tables` is `[]`,
  producing only the file-level pair); call `writeAccessOutputSet`; compute the
  outcome with `resolveAccessOutcome`; print the capped summary line (Requirement
  4.5) via a new `formatAccessSummaryLine` in `messages.ts`.

### 10. `packages/cli/src/messages.ts` (additive)

```ts
export function formatAccessSummaryLine(
  outcome: RunOutcome,
  tableCount: number,
  writtenPaths: readonly string[],
): string;
```

`"<phrase>. Tables recovered: <tableCount>. Files written: <n>. <up to 10 paths,
comma-joined>[. <k> further paths omitted.]"`. The existing `OUTCOME_PHRASES` map is
reused unchanged.

### 11. `packages/mcp/src/schemas.ts` (additive)

Adds `AccessFileReportSchema` (structural zod mirror of `AccessFileReport`, built the
same way `ReportSchema` is built: one sub-schema per nested interface, in field
order) with the same `Identical`/`AssertEqual` compile-time check against
`AccessFileReport`; `TableNamingEntrySchema` mirroring `TableNamingEntry`;
`ExhumeAccessInputSchema` (`path`, optional `table` as `z.union([z.string(),
z.number().int().min(0)])`, optional `outputDir`, optional `overwrite`); and
`ExhumeAccessOutputSchema` (`outcome`, `fileReport`, `naming:
z.array(TableNamingEntrySchema)`, `notes`, `preview: TablePreviewSchema.nullable()`,
`writtenFiles: z.object({ count: z.number().int().min(0), bytes:
z.number().int().min(0) }).nullable()`). `RenderInputSchema` is widened to
`z.object({ report: z.union([ReportSchema, AccessFileReportSchema]) })`.

### 12. `packages/mcp/src/tools/exhume-access.ts` (new)

```ts
export async function handleExhumeAccess(
  deps: ServerDeps,
  input: ExhumeAccessInput,
): Promise<CallToolResult>;
```

Mirrors `handleExhume`'s structure: resolve `path` with
`resolveRealPathWithinRoot`; read bytes; call `classifyInput` and, when it returns
`'DBF'`, return a new fixed `notAnAccessFileError` (Requirement 6's classification is
shared, but a Client calling `exhume_access` against a `.dbf`-shaped file is a usage
mismatch worth its own fixed error rather than silently exhuming it as DBF); call
`exhumeAccess` exactly once; branch on whether `outputDir` is present:

- Absent: select the previewed table from `input.table` (name match first, else
  index match, else — when `table` is omitted — index 0); build its preview with the
  existing `buildTablePreview`; return `{ outcome, fileReport, naming, notes,
  preview, writtenFiles: null }`.
  Selector rule: a string matches a table name exactly (case-sensitive, no trimming); a
  number matches a zero-based index; the two are not coerced (the string `"0"` is a name,
  not an index). When Core returns no tables, `preview` is `null` and an omitted `table`
  is not an error.
- Present: run the shared path/parent/symlink checks `checkOutputTarget` already
  implements, generalized to a list of targets (one per planned Output_Set file,
  mirroring the CLI's `access-write.ts`); on success write every file and return
  `{ outcome, fileReport, naming, notes, preview: null, writtenFiles: { count, bytes }
  }`; on any check failure, write nothing and return the corresponding existing
  Tool_Error (outside-root, directory-missing, symlink, exists).
  When `table` is supplied together with `outputDir`, it is neither validated nor an
  error: the whole Output_Set is written and a note states that the selector applies only
  to previews.

### 13. `packages/mcp/src/access-write.ts` (new)

Async analogue of `packages/cli/src/access-write.ts`, built on `ServerDeps`'s
`stat`/`lstat`/`writeFile`, reusing `checkOutputTarget`'s per-path logic (generalized
to iterate a path list, checked fully before any write, per Requirement 7.3-7.4) and
`computeAccessOutputPaths`'s naming from `packages/cli`... which `packages/mcp`
cannot import (module boundary). `computeAccessOutputPaths`'s *path-joining* half
(stem + slug + extension -> a full path string) is CLI-specific (`node:path` usage
is fine in both, since both are Node-only packages), but the slug derivation itself
is `slugifyTableNames` from `packages/core`, already shared; `packages/mcp` re
-implements the thin path-joining step locally in `access-write.ts` (a few lines:
`join(outputDir, \`${stem}.${slug}.csv\`)`, etc.), calling the shared `slugifyTableNames` for
the slugs themselves, so the only duplicated code between the two packages is
trivial path-string assembly, not the naming algorithm.

### 14. `packages/mcp/src/tools/render.ts` (modified)

`handleRender` branches on `'schemaVersion' in input.report && input.report
.schemaVersion === 2` (the `AccessFileReport` discriminator already present on the
type) to call `renderAccessFileReportText` instead of `renderReportText`; the zod
union in `RenderInputSchema` already guarantees the input is one or the other shape
before the handler runs.

### 15. `packages/mcp/src/server.ts` (modified)

Registers `exhume_access` (new tool, `ExhumeAccessInputSchema`/
`ExhumeAccessOutputSchema`) alongside the existing `exhume_dbf` and `render_report`;
`render_report`'s registration is updated to use the widened `RenderInputSchema`.

### 16. `packages/mcp/src/errors.ts` (additive)

New fixed summaries: `tableNotFound(selector)` (interpolates only the Client
-supplied selector value, matching the existing path-interpolation convention, not a
thrown value), `notAnAccessFile`, plus reuse of the existing output-target error
family for the Access multi-file case (Requirement 10 adds no new wording pattern,
only new call sites).

## Data Models

No new Core report schema version is introduced. New plain data shapes:

```ts
// packages/core/src/classify.ts
export type InputFormat = 'ACCESS' | 'DBF';

// packages/core/src/report/table-naming.ts
export interface TableNamingEntry {
  index: number;
  name: string;
  slug: string;
}

// packages/cli/src/access-outputs.ts
export interface AccessOutputPaths {
  fileReportJson: string;
  fileReportText: string;
  tables: Array<{
    index: number;
    name: string;
    slug: string;
    csv: string;
    reportJson: string;
    reportText: string;
  }>;
}

// packages/mcp/src/schemas.ts (zod, mirrored types below)
export interface ExhumeAccessInput {
  path: string;
  table?: string | number;
  outputDir?: string;
  overwrite?: boolean;
}
export interface ExhumeAccessOutput {
  outcome: 'recovered_clean' | 'recovered_with_warnings' | 'unreadable';
  fileReport: AccessFileReport;
  naming: TableNamingEntry[];
  notes: string[];
  preview: TablePreview | null;
  writtenFiles: { count: number; bytes: number } | null;
}
```

`TableNamingEntry[]` (the Naming_Manifest, Requirement 3.7, Assumption 5) is carried in
the MCP tool's `naming` field. For the CLI, the manifest is written into the file-level
report output. The core schema (`AccessFileReport`) is unchanged; the CLI adds the
field when it writes:

- `{stem}.report.json` is the core `AccessFileReport` with each `tables[i]` gaining an
  added `slug: string` field. The value is `paths.tables[i].slug`, matched by index.
- `{stem}.report.txt` is core's `renderAccessFileReportText` output followed by an
  `OUTPUT FILES` section. The section lists, in table order, each table's index,
  original name, and CSV filename.

A bookkeeper therefore matches a written `{stem}.{slug}.csv` back to its table from
the file-level report alone, without re-deriving the slug. MCP's `render_report` input
schema (a later task) must accept this added `slug` field on `tables[i]`, so that a
file-level report written by the CLI can be passed back to it.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid
executions of a system — essentially, a formal statement about what the system should
do. Properties serve as the bridge between human-readable specifications and
machine-verifiable correctness guarantees.*

### Property 1: Access file report rendering is deterministic, ordered, and complete

*For any* `AccessFileReport` value (including one built from hostile/edge-case
diagnostic and table-name text), `renderAccessFileReportText` returns a string that:
starts with `STATEMENT`; contains the section headers `SOURCE`, `ENCODING`, `TABLES`,
`SKIPPED OBJECTS`, `DIAGNOSTICS` in that order; uses `\n` only (no `\r`, no ANSI
escape, no timestamp-shaped substring); and is identical when the function is called
twice on the same (deeply equal) input.

**Validates: Requirements 1.2, 1.3, 1.4, 1.8**

### Property 2: Access report diagnostics render with their registered explanation

*For any* `AccessFileReport` whose `diagnostics` list contains an entry with a
registered `DiagnosticCode`, the rendered text contains that code's `meaning`,
`effect`, and `action` text from the shared explanation registry.

**Validates: Requirements 1.5**

### Property 3: Access report rendering escapes hostile text and never throws

*For any* JavaScript value, including a well-shaped `AccessFileReport` carrying
control characters, unpaired surrogates, or non-ASCII text in a table name,
skipped-object name, or diagnostic field, and including malformed/unrelated values,
`renderAccessFileReportText` does not throw, returns a string, and that string
contains no raw C0/C1 control character and no unpaired surrogate from the input
text (each instead appears in its escaped `\u{XX}`/`\u{XXXX}` form).

**Validates: Requirements 1.6, 1.7**

### Property 4: Access report rendering carries no banned term outside copied text

*For any* `AccessFileReport` whose table names, skipped-object names, and diagnostic
text are drawn from a safe (non-file-derived) alphabet, the rendered text contains no
case-insensitive match of a Core `BANNED_TERMS` entry outside the fixed `STATEMENT`
sentence.

**Validates: Requirements 1.9**

### Property 5: Byte classification matches the Access engine-name field

*For any* byte buffer, `classifyInput` returns `'ACCESS'` if and only if the buffer is
at least 19 bytes long and bytes 0x04 through 0x12 equal the ASCII bytes of
`"Standard Jet DB"` or `"Standard ACE DB"`; otherwise it returns `'DBF'`.

**Validates: Requirements 2.1, 2.4**

### Property 6: Table-name slugs preserve order, use safe characters, and are bounded

*For any* list of table names (including empty strings, Unicode, control characters,
emoji, and names over 128 characters), `slugifyTableNames` returns one entry per
input name, in input order, whose `index` equals its position, whose `name` equals
the corresponding input, and whose `slug` is 1 to 128 characters long and contains
only ASCII letters, digits, `-`, and `_`.

**Validates: Requirements 3.2, 3.3, 3.4**

### Property 7: Table-name slugs are collision-free and the manifest round-trips

*For any* list of table names, including lists containing duplicate names, names that
sanitize to the same string, or names that sanitize to a Windows reserved device
name, every two distinct entries returned by `slugifyTableNames` have distinct
`slug` values, and looking up any returned `slug` in the result list yields exactly
the one entry (`index`, `name`) that produced it.

**Validates: Requirements 3.1, 3.5, 3.7**

### Property 8: Table-name slugging is deterministic

*For any* list of table names, calling `slugifyTableNames` twice with an equal input
list returns two deeply equal output lists.

**Validates: Requirements 3.6**

### Property 9: The CLI writes a complete per-table Output_Set named by slug

*For any* synthetic Access exhumation with N tables (N from 0 to a small bound,
including duplicate and hostile table names) that parsed successfully, running the
CLI's Access write path against a fake filesystem writes exactly `2 + 3N` files, and
every table's three files' names are built from that table's `slugifyTableNames`
output and the input Stem.

**Validates: Requirements 4.1, 4.6**

### Property 10: A table's CSV is never written without both of its reports

*For any* synthetic Access exhumation and any single simulated write failure at one
step of the write plan, the resulting written-file set contains a table's CSV path
only if that same table's report JSON and report text paths are also in the written
-file set.

**Validates: Requirements 4.2**

### Property 11: Access Output_Set overwrite protection is all-or-nothing

*For any* synthetic Access Output_Set (file-level pair plus N tables' triples) and any
single path within it marked as pre-existing, calling the write function without
`force` writes none of the set's files and names that pre-existing path in its
failure reason; calling it with `force` writes the complete set regardless.

**Validates: Requirements 4.4**

### Property 12: The Access exit code reflects the worst outcome across file and tables

*For any* combination of a file-level warning count and a list of per-table warning
counts (and independently, the `ok: false` case), `resolveAccessOutcome` returns exit
code 2 when the file is unreadable, else exit code 1 when the file-level count or any
table-level count is greater than zero, else exit code 0.

**Validates: Requirements 5.1, 5.2, 5.3**

### Property 13: The CLI's Access summary line caps printed paths at 10

*For any* number of written files N, `formatAccessSummaryLine` includes exactly
`min(N, 10)` paths and, when `N > 10`, a trailing statement whose count equals
`N - 10`; when `N <= 10` no such trailing statement appears.

**Validates: Requirements 4.5**

### Property 14: `exhume_access` previews exactly one table, bounded in size

*For any* Access exhumation with one or more tables and any valid `table` selector
(a matching name, a matching index, or omitted), the tool response's `preview` field
describes exactly one table, includes at most 50 rows, and the full JSON
-serialized response is no larger than the server's existing response-size bound.

**Validates: Requirements 6.2, 6.3, 6.4**

### Property 15: An unmatched table selector is rejected without a second parse call

*For any* Access exhumation and any `table` selector value that matches neither a
table name nor a valid table index, `handleExhumeAccess` returns an error result,
and the injected `exhumeAccess`-calling dependency is invoked exactly once for that
tool call.

**Validates: Requirements 6.5**

### Property 16: `outputDir` writes the same Output_Set the CLI would, by the same names

*For any* synthetic Access exhumation with N tables, calling the MCP Access write
path with a valid, existing, writable `outputDir` writes exactly `2 + 3N` files,
whose names match `computeAccessOutputPaths`' naming for the same table list and
Stem derived from `outputDir`-relative placement.

**Validates: Requirements 7.1**

### Property 17: MCP Access output-target checks run for every planned file before any write

*For any* planned Output_Set file list and any single file in it that is a symbolic
link, or any single file already existing without `overwrite: true`, the tool writes
none of the set's files and returns the corresponding fixed error.

**Validates: Requirements 7.2, 7.3, 7.4**

### Property 18: A successful `outputDir` exhumation reports counts, not a preview

*For any* synthetic Access exhumation successfully written to `outputDir`, the
response's `preview` field is `null` and its `writtenFiles.count`/`writtenFiles.bytes`
equal the number and total byte size of files actually written.

**Validates: Requirements 7.5**

### Property 19: The Access zod schemas accept every validly shaped value

*For any* value built by an arbitrary mirroring `AccessFileReport`'s and
`ExhumeAccessOutput`'s real shape, `AccessFileReportSchema.safeParse` and
`ExhumeAccessOutputSchema.safeParse` succeed, and the values `handleExhumeAccess`
actually returns (across the same range of synthetic exhumations used in Properties
14-18) always validate against `ExhumeAccessOutputSchema`.

**Validates: Requirements 8.1, 8.3**

### Property 20: `render_report` renders an `AccessFileReport` identically to the direct function call

*For any* `AccessFileReport` value, calling the render tool with `{ report:
fileReport }` returns a text block equal to
`renderAccessFileReportText(fileReport)`.

**Validates: Requirements 9.1**

### Property 21: `render_report` rejects values that are neither report shape, without rendering

*For any* value that does not validate against the `Report` schema or the
`AccessFileReport` schema, the render tool returns the existing not-a-recognized
-report error, and neither `renderReportText` nor `renderAccessFileReportText` is
called.

**Validates: Requirements 9.2**

## Property Reflection

Initial prework identified 21 candidate properties after merging:

- 1.1 (format rules) and 1.7 (determinism) were combined into Property 1, since both
  assert facts about the same single call-twice-on-equal-input comparison and the
  same structural scan of one rendered string; testing them as two properties would
  duplicate the `AccessFileReport` arbitrary and the top-level assertion harness.
- 1.2 (statement first) and 1.3 (fixed section order) were combined into Property 1's
  "starts with STATEMENT ... contains headers in order" assertion, since checking
  section order already subsumes checking that the statement is the first line (it is
  the first element of the ordered sequence).
- 3.1 (order-preservation), 3.1's "one slug per table," and 3.7 (manifest round-trip)
  were split across Property 6 (format/order/bounds, the "shape" guarantees that hold
  even without any duplicate names) and Property 7 (collision-freedom and round-trip
  lookup, the guarantees that specifically concern *distinctness*), because a test
  fixture that never contains duplicate or sanitizer-colliding names could pass
  Property 6 while hiding a Property 7 defect, and vice versa a fixture built
  specifically to collide could obscure a basic ordering bug; keeping them separate
  makes a future failure's cause unambiguous.
- 5.1, 5.2, 5.3 (the three rows of the exit-code lookup) were combined into Property
  12, one property over the combination space of (ok, fileWarnings, tableWarnings),
  matching how the existing single-table `resolveOutcome` is itself tested as one
  lookup rather than three.
- 8.1 (schema mirrors the type) and 8.2 (compile-time assertion exists) have no
  runtime PBT form — they are satisfied by the `AssertEqual`-pattern type aliases
  themselves, checked by `tsc`, with no corresponding property-test task. 8.1's
  *practical* runtime form (the schema accepts realistically-shaped values) was kept
  as part of Property 19, merged with 8.3 (output always validates), since both
  assert "a schema's safeParse succeeds against a given value" over overlapping
  generator space.
- 2.2 (extension is a hint only) and 4.6 (CSV rules reused unchanged) have no
  independent "for all inputs" property distinct from existing coverage (the Access
  classifier simply never takes an extension parameter in its decision; the existing
  CSV writer's own property tests already cover its behavior) and were not given
  dedicated properties.
- 10.1/10.2 (fixed error-string hygiene) remain example-style, data-driven tests over
  the small, finite set of new template strings, matching the existing
  `errors.property.test.ts`/`errors-templates.test.ts` split rather than a
  universally-quantified property, since there is no meaningfully varying input
  dimension beyond "which of the ~5 new templates."

No further merges were made: each of the 21 remaining properties exercises a distinct
function or a distinct invariant of a shared function (e.g. Properties 9-11 all
concern the CLI's write path but check three independent invariants — completeness,
the no-orphan-CSV rule, and all-or-nothing overwrite — that a single property could
not state without conflating unrelated failure modes).

## Error Handling

- `classifyInput` never throws; it is a pure, total function over any `Uint8Array`
  (including length 0).
- `slugifyTableNames` never throws; it is pure and total over any string array,
  including one containing control characters, lone surrogates, or empty strings.
- `renderAccessFileReportText` never throws; like `renderReportText`, its outer call
  is wrapped in try/catch and a defect returns the fixed fallback text.
- The CLI's `dispatchExhumation`, `access-outputs.ts`, `access-write.ts`, and
  `access-outcome.ts` modules follow `write.ts`'s existing no-throw convention: every
  failure is a returned `{ ok: false, reason, path }` value, never a thrown error;
  `cli.ts`'s outer `run` try/catch remains the last-resort guard, unchanged.
- The MCP `handleExhumeAccess` handler is registered through the existing
  `withErrorBoundary` wrapper, so any unexpected throw becomes the existing fixed
  `internalError()` result, matching `handleExhume`'s and `handleRender`'s coverage.
- Every new MCP error summary is a fixed string in `errors.ts`, interpolating only a
  Client-supplied path or selector value, never a thrown error's message (Requirement
  10.1); `containsBannedTermOrPunctuation` is run against each new string in a
  data-driven test, extending the existing coverage rather than replacing it.

## Testing Strategy

**Property tests** (fast-check + vitest, minimum 100 iterations each, tagged `//
Feature: access-surfaces, Property N: <title>`) implement Properties 1-21 above.
Generators:

- `packages/core/test/`: a new `arbAccessFileReport` arbitrary (composed from the
  existing `report/arbitraries.ts` patterns — reusing `arbHostileText`,
  `arbHostileDiagnostic`, `arbSafeAlphabetString` — plus new arbitraries for
  `AccessFileReportSource`/`Encoding`/`Table`/`SkippedObject` shapes) and an
  `arbTableNameList` arbitrary (strings including control characters, emoji,
  Windows-reserved names, and deliberately duplicated entries) live alongside the
  existing `report/arbitraries.ts`, not duplicated.
- `packages/cli/test/`: a new `arbitraries.ts` addition building a synthetic
  `AccessExhumation`-shaped value (file report plus N table reports, built from the
  existing `test/arbitraries.ts` generic-table generators adapted for `source.format:
  'ACCESS'`) and a fake multi-step `FsAccess` capable of simulating a failure at a
  chosen write step and a chosen pre-existing path, extending the existing `FsAccess`
  fake used by `write-fileset.property.test.ts`/`write-overwrite.property.test.ts`.
- `packages/mcp/test/`: analogous synthetic-exhumation and fake-`ServerDeps`
  extensions to the existing `fake-deps.ts`, able to report a configurable file list
  as symlinked, pre-existing, or absent, mirroring the existing
  `exhume-overwrite-protect.property.test.ts` pattern generalized to N files.

**Unit/example tests** cover: UNREADABLE Access files write only the file-level pair
(4.3); usage-error short-circuiting before any parse call (5.4, extending the existing
pattern); the default-table-is-first-when-omitted rule exercised against the real
`samples/access/` fixtures already catalogued in `packages/cli/test/access-samples.test.ts`
(6.2); the fixed error-template hygiene check extended to the new templates (10.1).

**Integration tests over real samples**: `packages/cli/test/access-samples.test.ts`
is extended to run the full CLI (`run(['file.mdb'], io)` with a real or fake
filesystem) against every file in `samples/access/`, asserting the written file count
and the exit code match the known table counts and the (clean, since these are
intact published samples) outcome. A new `packages/mcp/test/exhume-access-samples.test.ts`
calls `handleExhumeAccess` against the same files. Both are Node-only test locations
(per testing.md: "Core tests must run with no `Buffer` and no `node:*`"; these tests
read real files from disk and so belong in `cli`/`mcp`, not `core`).

**In-process MCP tests**: the existing `InMemoryTransport`-based pattern
(`exhume-single-call.test.ts`/`server-tools.test.ts` style) is extended with cases
calling `exhume_access` and the widened `render_report`, and the stdio smoke test
(`stdio-smoke.test.ts`) is updated so `listTools()` is asserted to include
`exhume_access` alongside the existing two tools.

No Correctness-Properties-style PBT is used for the 10.1/10.2 error-hygiene checks, or
for the compile-time schema-equality checks (8.1/8.2); both are covered by, respectively,
a small data-driven test and the `tsc` build step itself, consistent with the
Property Reflection above.
