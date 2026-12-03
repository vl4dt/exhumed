# Design Document: `packages/mcp`

## Overview

`packages/mcp` is a Node-only package that starts a local Model Context
Protocol server over stdio, advertises two tools (`exhume_dbf` and
`render_report`), and wraps `@exhumed/core`'s `exhumeDbf` and
`renderReportText`. It performs no network access, writes no telemetry, and
touches only the filesystem paths a Client names in a tool call, resolved
against the directory the process was started in.

Server is a thin adapter: all DBF parsing, codepage handling, and report
construction stay in Core. Server's own logic is path resolution and
safety, bounded-preview construction, CSV table export (reusing the
encoding rules `packages/cli`'s spec defines), zod schema validation for
tool input and output, and error-to-`Tool_Error` translation.

## Architecture

```mermaid
flowchart TD
    Client["MCP Client (stdio)"] <--> Transport["StdioServerTransport\n(@modelcontextprotocol/sdk)"]
    Transport <--> McpServer["McpServer\n(@modelcontextprotocol/sdk)"]
    McpServer --> ExhumeHandler["exhume_dbf handler"]
    McpServer --> RenderHandler["render_report handler"]

    ExhumeHandler --> PathResolver["resolvePath()\nAllowed_Root clamp"]
    ExhumeHandler --> MemoFinder["findMemoSidecar()\n(mirrors CLI spec R1.4-1.7)"]
    ExhumeHandler --> FsRead["node:fs readFile"]
    ExhumeHandler --> Core1["Core.exhumeDbf()"]
    ExhumeHandler --> Preview["buildTablePreview()"]
    ExhumeHandler --> CsvWriter["writeTableCsv()\n(mirrors CLI spec R3)"]
    ExhumeHandler --> FsWrite["node:fs writeFile"]
    ExhumeHandler --> ErrorMap["toToolError()"]

    RenderHandler --> ReportSchema["ReportSchema (zod)"]
    RenderHandler --> Core2["Core.renderReportText()"]
    RenderHandler --> ErrorMap

    Core1 -. "no network, no fs" .-> CoreLib["@exhumed/core"]
    Core2 -. "no network, no fs" .-> CoreLib
```

Server never calls Core with anything other than `Uint8Array` arguments,
and never passes a path into Core; all filesystem access happens in
Server's own handler code, immediately before or after the Core call.

## Components and Interfaces

### Entry point (`src/main.ts`)

```ts
export async function main(): Promise<void> {
  const server = createServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
```

`createServer()` builds and returns the configured `McpServer` without
connecting it, so tests can connect it to an `InMemoryTransport` pair
instead (`@modelcontextprotocol/sdk/inMemory.js`,
`InMemoryTransport.createLinkedPair()`, confirmed present in the installed
SDK version 1.32.2). `main()` is the only function that imports
`StdioServerTransport` and calls `process.*`; it is excluded from unit
tests and covered by a single smoke test that starts the real process and
confirms it exits only on signal.

### Server factory (`src/server.ts`)

```ts
export interface ServerDeps {
  readonly allowedRoot: string;       // process.cwd() at start-up, or injected for tests
  readonly readFile: (path: string) => Promise<Uint8Array>;
  readonly writeFile: (path: string, data: Uint8Array) => Promise<void>;
  readonly stat: (path: string) => Promise<{ isFile(): boolean; isDirectory(): boolean } | null>; // follows symlinks
  readonly lstat: (path: string) => Promise<{ isSymbolicLink(): boolean } | null>; // does not follow the final component
  readonly realpath: (path: string) => Promise<string>;
  readonly readdir: (dir: string) => Promise<string[]>;
}

export function createServer(deps?: Partial<ServerDeps>): McpServer;
```

Dependency injection for filesystem calls keeps the handler logic testable
without real disk I/O for most property tests, while a smaller set of
integration tests uses real `node:fs` against a temporary directory to
exercise Requirement 6's symlink and traversal rules end to end.

`createServer` registers both tools with `McpServer.registerTool` (the SDK
exports `McpServer` from `@modelcontextprotocol/sdk/server/mcp.js`,
confirmed in the installed SDK's type declarations):

```ts
server.registerTool(
  'exhume_dbf',
  { description: '...', inputSchema: ExhumeInputSchema.shape, outputSchema: ExhumeOutputSchema.shape },
  (input) => handleExhume(deps, input),
);

server.registerTool(
  'render_report',
  { description: '...', inputSchema: RenderInputSchema.shape },
  (input) => handleRender(input),
);
```

### Path safety (`src/paths.ts`)

```ts
export type PathResolution =
  | { ok: true; realPath: string }
  | { ok: false; reason: 'outside_root' | 'not_found' | 'unreadable'; suppliedPath: string };

/**
 * Resolves `suppliedPath` against `allowedRoot`, rejecting any resolved path
 * that is not `allowedRoot` itself or a descendant of it (Requirement 6.2,
 * 6.3). Does not touch the filesystem.
 */
export function resolveWithinRoot(allowedRoot: string, suppliedPath: string): PathResolution;

/**
 * Resolves `suppliedPath` with resolveWithinRoot, then follows symlinks with
 * `realpath` and re-checks the real path against `allowedRoot`
 * (Requirement 6.4). Used for read paths (Dbf_Path, Memo_Path, a matched
 * Memo_Sidecar); not used for Output_Path, which must not need to exist yet.
 */
export async function resolveRealPathWithinRoot(
  allowedRoot: string,
  suppliedPath: string,
  realpath: ServerDeps['realpath'],
): Promise<PathResolution>;
```

`resolveWithinRoot` uses `node:path`'s `resolve` and a string-prefix check
against the resolved `allowedRoot` (with a trailing separator appended to
both sides before comparison, so `/a/bb` is never treated as inside
`/a/b`). It never calls `fs`. This split exists because Output_Path must be
checked for *location* before Server knows whether a file exists there,
while Dbf_Path, Memo_Path, and a found Memo_Sidecar must additionally be
checked after symlink resolution, since a symlink is only discoverable by
reading the filesystem.

### Memo sidecar lookup (`src/memo-lookup.ts`)

```ts
export interface MemoLookupResult {
  readonly path: string | null;
  readonly warnings: readonly string[]; // ambiguous-match or unreadable-sidecar notes
}

export async function findMemoSidecar(
  dbfPath: string,
  readdir: ServerDeps['readdir'],
): Promise<MemoLookupResult>;
```

Implements the same case-insensitive `{stem}.dbt` / `{stem}.fpt` match
rule as `packages/cli`'s Requirement 1.4-1.7: on more than one match, picks
the lexicographically first and records a warning string; on zero matches,
returns `path: null` with no warning. Server's own Requirement 2.2 asks
for warnings "in the tool result" rather than a report-preface line, so
`findMemoSidecar` returns plain warning strings that `handleExhume` appends
to the structured content's `notes` array (see Data Models) instead of
splicing them into report text.

### Table preview (`src/preview.ts`)

```ts
export interface TablePreview {
  readonly columns: { index: number; name: string; type: string }[];
  readonly rows: PreviewValue[][];
  readonly totalRows: number;
  readonly includedRows: number;
  readonly rowsOmitted: boolean;
}

export type PreviewValue =
  | { kind: 'null' }
  | { kind: 'string'; value: string }
  | { kind: 'number'; value: number }
  | { kind: 'boolean'; value: boolean }
  | { kind: 'bytes'; hex: string };

/**
 * Builds a bounded preview of `table`. `requestedMaxRows` is clamped to
 * [0, 50]. Shrinks further, in steps, until the JSON-serialized preview is
 * at most `byteLimit` bytes (Requirement 3.6).
 */
export function buildTablePreview(
  table: DbfTable,
  requestedMaxRows: number | undefined,
  byteLimit: number,
): TablePreview;
```

`PreviewValue` is a tagged encoding, not a bare JSON value, so `null` (the
DBF value), the number `0`, the empty string, and raw bytes each have a
distinct, unambiguous shape under `JSON.stringify` — matching the
distinction Requirement 3.5 requires and mirroring why `packages/cli`'s
Table_Writer needs an analogous tagged encoding for `Uint8Array` fields.
`kind: 'bytes'` stores lowercase hex rather than base64 to stay consistent
with how Core's own column checksums are reported (hex, per
`ReportColumnChecksum`).

Shrinking in Requirement 3.6 is implemented by halving `includedRows`
(bounded below by `0`) and rebuilding until the serialized size fits or
`includedRows` reaches `0`; this converges in `O(log maxRows)` rebuilds
instead of a linear scan, which matters because each rebuild
re-serializes the whole preview.

### CSV table export (`src/csv.ts`)

```ts
/** Field and row encoding identical to packages/cli's Table_Writer (see
 *  .kiro/specs/cli/requirements.md Requirement 3): `_deleted` leading
 *  column, RFC 4180 quoting, `null` -> empty field, `""` -> `""`,
 *  Uint8Array -> a prefixed lossless text token.
 */
export function tableToCsv(table: DbfTable): string;
```

`packages/cli` and `packages/mcp` are sibling packages with no dependency
between them (requirements.md Introduction); each implements `tableToCsv`
against the same written specification rather than Server importing CLI
code. Should a later spec introduce a shared non-core table-serialization
package, both can migrate to it without a behavior change, since both are
specified to produce byte-identical output for the same table today. This
design does not add that shared package now because tech.md's module
boundaries list only `core`, `cli`, `mcp`, `web` and name no shared
"format" package, and introducing one is outside this spec's scope.

### Error mapping (`src/errors.ts`)

```ts
export interface ToolErrorInput {
  readonly summary: string;   // one dry sentence; no exclamation mark, no banned term
  readonly path?: string;     // named path, never path contents
}

/** Builds a CallToolResult with isError: true and a single text block. */
export function toToolError(input: ToolErrorInput): CallToolResult;

/** Wraps a handler so any thrown value becomes a fixed internal-error ToolError
 *  (Requirement 7.3) instead of propagating. Never rethrows. */
export function withErrorBoundary<Args extends unknown[]>(
  fn: (...args: Args) => Promise<CallToolResult>,
): (...args: Args) => Promise<CallToolResult>;
```

`withErrorBoundary` wraps both `handleExhume` and `handleRender` once, at
registration, so every `catch` path funnels through one function instead
of being duplicated per handler. It never includes the caught value's
`message` or `stack` in the result text, satisfying Requirement 7.3 and
7.5 by construction rather than by per-call discipline.

### Tool handlers (`src/tools/exhume.ts`, `src/tools/render.ts`)

```ts
export async function handleExhume(
  deps: ServerDeps,
  input: ExhumeInput,
): Promise<CallToolResult>; // registered wrapped in withErrorBoundary

export async function handleRender(
  input: RenderInput,
): Promise<CallToolResult>; // registered wrapped in withErrorBoundary
```

`handleExhume`'s steps, each returning early with a `Tool_Error` on
failure:

1. Resolve `dbfPath` with `resolveRealPathWithinRoot`; read it.
2. If `memoPath` given, resolve and read it the same way; otherwise call
   `findMemoSidecar` and read the result if one was found, carrying any
   warning strings forward.
3. Call `exhumeDbf(dbfBytes, memoBytes)` exactly once.
4. Compute the outcome (`recovered_clean` / `recovered_with_warnings` /
   `unreadable`) from `exhumation.ok` and
   `exhumation.report.summary.warningCount`.
5. If `outputPath` is not given: if `ok`, build a `TablePreview`; attach
   `report`, `outcome`, preview (if any), and lookup warnings as
   `structuredContent`.
6. If `outputPath` is given: resolve it with `resolveWithinRoot` only (no
   realpath check — the file need not exist); if it exists and `overwrite`
   is not `true`, return a `Tool_Error` without calling Core a second time
   (Core was already called in step 3, which is required regardless so the
   report is always produced — see Requirement 2.4's "exactly once", which
   this design satisfies by checking the output path for existence *before*
   step 3 whenever `outputPath` is given, so an existing-file rejection
   never calls Core at all, matching Requirement 4.2's "SHALL NOT call
   Core"). If `ok`, write `tableToCsv(table)` to it and report the written
   byte count; if not `ok`, write nothing and omit the table/written-byte
   fields.

This means the actual order is: resolve `dbfPath`/`memoPath` and read
bytes, then — only when `outputPath` is given — resolve and existence-check
`outputPath` *before* calling `exhumeDbf`, to satisfy Requirement 4.2
exactly; when `outputPath` is not given, there is no pre-check and
`exhumeDbf` is called directly after reading the input bytes.

`handleRender`'s steps:

1. Validate `input.report` against `ReportSchema` (already done by the SDK
   via `inputSchema` before the handler runs, per the SDK's documented
   behavior that schema-rejected arguments return `isError: true` without
   invoking the callback — Requirement 5.3 is therefore satisfied primarily
   by the registered `inputSchema`, with `withErrorBoundary` as the
   fallback for any value that passes the schema but still fails inside
   `renderReportText`, which should not happen since `renderReportText`
   never throws, but the boundary exists per Requirement 7.3's blanket
   rule).
2. Call `renderReportText(input.report)` exactly once; return its value as
   the sole text content block.

## Data Models

### Zod schemas (`src/schemas.ts`)

```ts
export const ExhumeInputSchema = z.object({
  dbfPath: z.string().min(1),
  memoPath: z.string().min(1).optional(),
  outputPath: z.string().min(1).optional(),
  overwrite: z.boolean().optional(),
  maxRows: z.number().int().min(0).max(50).optional(),
});

export const ExhumeOutputSchema = z.object({
  outcome: z.enum(['recovered_clean', 'recovered_with_warnings', 'unreadable']),
  report: ReportSchema,
  notes: z.array(z.string()),
  preview: TablePreviewSchema.nullable(),
  writtenFile: z.object({ path: z.string(), bytes: z.number().int().min(0) }).nullable(),
});

export const RenderInputSchema = z.object({ report: ReportSchema });
```

`ReportSchema` is the zod counterpart of Core's `Report` type
(`packages/core/src/report/types.ts`). Core has zero runtime dependencies
(tech.md rule 1) and cannot export a zod schema itself, so Server defines
`ReportSchema` as a hand-written structural mirror and guards against
drift with a compile-time check rather than at runtime:

```ts
// schemas.ts
type _AssertReportMatches = AssertEqual<z.infer<typeof ReportSchema>, Report>;
const _check: _AssertReportMatches = true; // fails to compile if the shapes diverge
```

`AssertEqual<A, B>` is a small conditional-type utility (`[A] extends [B]
? [B] extends [A] ? true : false : false`) local to the test or schema
file; it is a type-level check, not a runtime assertion, so it has no
runtime cost and fails `tsc` (not a test run) if `ReportSchema` drifts from
`Report`. This satisfies Requirement 8.3 ("derived from or checked for
consistency against Core's Report type ... at build time") without adding
a code-generation step, which would be disproportionate for one type.

`TablePreviewSchema` mirrors the `TablePreview` interface in "Table
preview" above, with `PreviewValueSchema` as a discriminated union on
`kind`.

### Structured content shape returned by `exhume_dbf`

```ts
interface ExhumeOutput {
  outcome: 'recovered_clean' | 'recovered_with_warnings' | 'unreadable';
  report: Report;                 // unmodified, from Core
  notes: string[];                // memo-lookup ambiguity/unreadable-sidecar warnings
  preview: TablePreview | null;    // present only when ok and outputPath was not given
  writtenFile: { path: string; bytes: number } | null; // present only when a file was written
}
```

`report` is always present (Requirement 2.5); `preview` and `writtenFile`
are mutually exclusive and both may be `null` (the `ok: false` /
`outputPath` given case writes nothing and previews nothing, per
Requirement 2.9).

## Correctness Properties

*A property is a characteristic or behavior that should hold true across
all valid executions of a system — essentially, a formal statement about
what the system should do. Properties serve as the bridge between
human-readable specifications and machine-verifiable correctness
guarantees.*

### Property 1: Report passthrough is exact

For any bytes passed as the DBF input (valid, damaged, or arbitrary) and
any optional memo bytes, the `report` field of `exhume_dbf`'s structured
content is deeply equal, key for key, to the `report` field of the
`Exhumation` that `exhumeDbf` returns for the same bytes: no field is
added, removed, renamed, or altered, and the field is present whether the
Exhumation is `ok: true` or `ok: false`.

**Validates: Requirements 2.5, 8.1, 8.2**

### Property 2: Table field presence follows a fixed decision table

For any Exhumation and any combination of `outputPath` given-or-not and
`overwrite` given-or-not, the presence of `preview` and `writtenFile` in
the structured content follows exactly: `ok: false` implies both are
`null`; `ok: true` and no `outputPath` implies `preview` is present and
`writtenFile` is `null`; `ok: true` and `outputPath` given (and not
rejected by Requirement 4.2) implies `writtenFile` is present and
`preview` is `null`.

**Validates: Requirements 2.6, 2.7, 2.8, 2.9**

### Property 3: Outcome classification matches warning count and ok

For any `Exhumation`, the returned `outcome` equals `unreadable` if and
only if `ok` is `false`; otherwise it equals `recovered_clean` if and only
if `report.summary.warningCount` is `0`, and `recovered_with_warnings`
otherwise.

**Validates: Requirements 2.10**

### Property 4: Memo resolution follows the documented matching rule

For any set of candidate file names in Dbf_Path's directory (zero, one, or
more than one case-insensitively matching `{stem}.dbt`/`{stem}.fpt` name,
including mixed case and both extensions present), and for any call with
or without an explicit `memoPath`: when `memoPath` is given, Server reads
exactly that file regardless of what Memo_Sidecar search would have found;
when `memoPath` is not given, Server resolves to `null` on zero matches,
to the single match on exactly one match, and to the lexicographically
first match (with a warning noting the ambiguity) on more than one match.

**Validates: Requirements 2.2, 2.3**

### Property 5: Table preview row count is bounded and truthfully reported

For any table with `n` rows and any requested `maxRows` (including absent,
`0`, and values above 50), the number of rows included in the preview is
`min(n, clamp(maxRows ?? 50, 0, 50))`, `totalRows` always equals `n`, and
`rowsOmitted` is `true` if and only if the included row count is less than
`n`.

**Validates: Requirements 3.2, 3.3, 3.4**

### Property 6: Table preview columns are preserved

For any table, the preview's `columns` array has the same length as the
table's `columns` array, and each preview column's `index`, `name`, and
`type` equal the corresponding source column's `index`, `name`, and
normalized `type`.

**Validates: Requirements 3.1**

### Property 7: Preview value encoding round-trips the DBF value kind

For any `DbfValue` (`null`, a number including `0`, a string including
`""`, a boolean, or a `Uint8Array`), encoding it as a `PreviewValue` and
decoding that `PreviewValue` back (the test's own inverse of the encoder)
recovers a value equal to the original, with `null`, `0`, and `""` each
distinguishable from one another and from a `Uint8Array`'s hex encoding.

**Validates: Requirements 3.5**

### Property 8: Table preview serialization never exceeds the byte bound

For any table (including one with very long string or byte field values)
and any byte limit, the JSON-serialized `TablePreview` that
`buildTablePreview` returns is at most that many bytes, and the preview's
stated `includedRows` always equals the actual number of row entries
present in its `rows` array.

**Validates: Requirements 3.6**

### Property 9: CSV export round-trips table values

For any table generated by the test writer, `tableToCsv` followed by a
CSV-quoting-aware parser (the same kind of test-only inverse the CLI spec
requires for its Table_Writer) recovers values equal to the original
table's values, distinguishing `null`, `0`, and `""`, and the leading
`_deleted` column reflects each row's `deleted` flag.

**Validates: Requirements 4.1**

### Property 10: An existing output file is never touched without `overwrite: true`

For any pre-existing file content at a resolved `outputPath` and any valid
or damaged DBF input, calling `exhume_dbf` with that `outputPath` and
`overwrite` absent or `false` leaves the file's bytes byte-for-byte
unchanged and returns a `Tool_Error` naming `outputPath`; Core's
`exhumeDbf` is not called.

**Validates: Requirements 4.2**

### Property 11: `overwrite: true` replaces the file with the freshly written table

For any pre-existing file content at a resolved `outputPath` and any table
that would be written there, calling `exhume_dbf` with `overwrite: true`
leaves the file containing exactly `tableToCsv(table)`, and the reported
`writtenFile.bytes` equals that CSV text's UTF-8 byte length.

**Validates: Requirements 4.3, 4.5**

### Property 12: `render_report` is an exact pass-through of `renderReportText`

For any value accepted by `ReportSchema`, calling `render_report` with that
value as `report` returns text content equal to
`renderReportText(report)`, with no modification.

**Validates: Requirements 5.1, 5.2**

### Property 13: Schema-rejecting input never reaches Core

For any object that does not conform to `ExhumeInputSchema` or
`RenderInputSchema` (produced by mutating a valid input so exactly one
required field is missing or wrong-typed), the tool call result has
`isError: true`, and neither `exhumeDbf` nor `renderReportText` is called.

**Validates: Requirements 2.1, 5.3, 7.2**

### Property 14: Path resolution accepts only descendants of the allowed root

For any allowed root directory and any supplied path string, `resolveWithinRoot`
either returns a real path that is the allowed root itself or a path
nested under it, or rejects with `outside_root`; for any path already known
to resolve under the allowed root, it is accepted and resolves to the same
location regardless of how many `..` segments or redundant separators the
supplied string contains before the final resolution.

**Validates: Requirements 6.2, 6.3**

### Property 15: Error text never contains the caught exception's message, stack, or file contents

For any thrown value (an `Error` with an arbitrary message and stack, or an
arbitrary non-Error thrown value) raised inside a wrapped handler, and for
any file contents read during a failed call, the resulting `Tool_Error`
text is always the fixed internal-error sentence or a path-naming sentence
built only from the supplied path string, and never contains the thrown
value's message, its stack trace, or any substring of the file's bytes.

**Validates: Requirements 7.1, 7.3, 7.5**

### Reflection on redundant properties

Before finalizing the list above, the prework's separately numbered
criteria were merged where one property already implied or subsumed
another:

- Requirement 2.5 ("report never omitted") and Requirements 8.1/8.2 ("no
  field added/removed/renamed") were merged into Property 1: an object that
  is deeply equal to the source report is, by definition, neither omitted
  nor altered, so testing deep equality on every Exhumation (including
  `ok: false`) covers both requirements with one property.
- Requirements 2.6, 2.7, 2.8, and 2.9 (the four presence-rule clauses) were
  merged into Property 2 as one decision-table property instead of four
  separate properties, since they are four branches of a single function
  from `(ok, outputPath-given)` to `(preview, writtenFile)` presence.
- Requirement 3.3 and 3.4 (stating total count, stating omission) were
  folded into Property 5 alongside 3.2 (the cap itself), since `totalRows`,
  `includedRows`, and `rowsOmitted` are three fields computed together by
  the same function and are most meaningfully checked against each other
  in one property rather than three.
- Requirement 4.5 ("structured content states the written byte count") was
  folded into Property 11 rather than stood up alone, since the written
  byte count is only meaningful alongside the write it describes.
- Requirement 6.5 ("no other file is created, deleted, renamed, or
  modified") is not a separate property; it is checked as an additional
  assertion inside the test harnesses for Properties 9, 10, and 11 (which
  already touch the filesystem), by snapshotting the temporary directory's
  file list before and after each case, rather than as its own generator-
  driven property with no independent input space.
- Requirement 7.5 ("no file contents in the error") was folded into
  Property 15 alongside 7.1 and 7.3, since all three are checks on the same
  error-formatting code path.

## Error Handling

Every handler is registered wrapped in `withErrorBoundary`. Failure
sources and their mapping:

| Source | Example | `Tool_Error` text |
|---|---|---|
| Schema rejection (SDK, before handler runs) | `dbfPath` missing | SDK's own validation message (Requirement 7.2; satisfied by the registered `inputSchema`, not by application code) |
| Path outside Allowed_Root | `dbfPath: "../../etc/passwd"` | Names the supplied path; states it resolves outside the directory Server was started in (Req 6.3) |
| Path or its parent does not exist / unreadable | missing `dbfPath`, missing `outputPath` parent | Names the path and the reason, no stack trace (Req 7.1, 4.4) |
| Output file exists, no `overwrite` | re-run without `--force`-equivalent | Names `outputPath`; states an existing file was found (Req 4.2) |
| Output path is a symbolic link (dangling or not), regardless of `overwrite` | `outputPath` naming a link that targets a file outside Allowed_Root | Names `outputPath`; states it is a symbolic link and nothing was written (Req 6.4) |
| `report` input fails `ReportSchema` | malformed object passed to `render_report` | States the input was not a recognized report (Req 5.3) |
| Any other thrown value | a defect in Server's own code | Fixed sentence stating an internal error occurred, no message, no stack (Req 7.3) |

All seven rows produce the same `CallToolResult` shape: `{ isError: true,
content: [{ type: 'text', text }] }`. None of the seven ever interpolates
file contents or the caught value's `message`/`stack` into `text`
(Requirement 7.5, Property 15). A fixed-string check
(`containsBannedTermOrPunctuation`, reusing the word list from
`packages/core/src/report/statement.ts`'s `BANNED_TERMS` plus a check for
`!` and emoji code points) runs over every `Tool_Error` text in tests,
matching Requirement 7.4.

Thrown values from `node:fs` calls (e.g. `ENOENT`, `EACCES`) are caught by
`withErrorBoundary`'s outer catch if a handler does not pre-check
existence; in practice, `resolveRealPathWithinRoot` performs the existence
check via `realpath` and converts a `ENOENT`/`EACCES` into the `not_found`
/ `unreadable` `PathResolution` variant itself, so the common cases produce
the specific messages in the table above rather than falling through to
the generic internal-error branch.

## Testing Strategy

### Unit and example tests

- Tool listing advertises exactly `exhume_dbf` and `render_report`
  (Requirement 1.2).
- `ExhumeInputSchema`/`RenderInputSchema` accept a minimal valid input and
  reject a missing required field (one example each, supplementing
  Property 13's mutation-based coverage).
- `exhumeDbf` is called exactly once per `exhume_dbf` call, verified with a
  spy against a small fixed fixture (Requirement 2.4).
- Missing `outputPath` parent directory returns a `Tool_Error` and the
  directory still does not exist afterward (Requirement 4.4).
- `render_report`'s handler performs no `node:fs` import — enforced by an
  ESLint `no-restricted-imports` rule scoped to `src/tools/render.ts`,
  mirroring how `eslint.config.js` already scopes `no-restricted-globals`
  and `no-restricted-imports` to `packages/core/src/**` (Requirement 5.4).
- A real-process smoke test starts `main()` in a child process, connects a
  stdio client, lists tools, and exits (Requirement 1.1); this is the one
  test exempt from the in-memory-transport approach below, since it exists
  specifically to check the real entry point.
- A small, non-PBT set of real-filesystem symlink cases (symlink inside
  root, symlink pointing outside root) against a temporary directory
  (Requirement 6.4), using `node:fs`'s `mkdtemp`/`symlink` in the test file
  only (core's "no `node:*`" rule does not apply to `packages/mcp`, which
  is Node-only per tech.md's module boundaries table).

### Property-based tests

All property tests use `fast-check` with `vitest`, run in-process against
the handlers directly (for pure-logic properties such as 3, 4, 5, 6, 7, 8,
12, 13, 14, 15) or against an `McpServer` connected to an
`InMemoryTransport`-linked `Client` (for properties that exercise the
registered tool call path end to end, such as 1, 2, 9, 10, 11), per the
SDK's documented in-memory transport pairing
(`InMemoryTransport.createLinkedPair()`). No test spawns the real stdio
process except the one smoke test above.

Each property test is configured for a minimum of 100 iterations (`fc.assert(fc.property(...), { numRuns: 100 })`
or the project default if already at least 100) and is tagged with a
comment naming its design property:

```ts
// Feature: mcp, Property 1: Report passthrough is exact
test.prop(...)(...)
```

Generators build on the existing `packages/core/test/arbitraries.ts` and
`packages/core/test/writer/*` test-only writer (`arbTable`, `toValidFile`,
`arbDamagedFile`, `arbRandomBytes`, `arbHeaderPlusBody`) so `packages/mcp`'s
tests exercise the same valid/damaged/arbitrary input space Core's own
property tests use, rather than inventing a second, weaker set of DBF
fixtures. `packages/mcp/test/` adds:

- `arbPathWithinRoot` / `arbPathOutsideRoot`: path strings built by joining
  a fixed allowed-root string with a generated relative segment list that
  either stays under it or is constructed to escape via `..` or an absolute
  override, for Property 14.
- `arbSidecarNameSet`: a set of candidate file names in a directory,
  including zero, one, and multiple case-variant matches of a given stem,
  for Property 4.
- `arbThrowable`: `Error` instances with arbitrary `message`/`stack`
  strings, plus a few non-Error thrown values (`string`, `number`,
  `undefined`), for Property 15.
- `arbReportMutation`: takes a valid `Report` (built from a parsed
  `arbValidFile` through `exhumeDbf`, matching how `packages/core`'s own
  report tests construct reports) and removes or type-corrupts exactly one
  field, for Property 13's `render_report` half and for Render_Tool's
  schema-rejection cases.

Property tests that must touch the real filesystem (9, 10, 11) use
`node:fs`'s `mkdtemp` to create an isolated temporary directory per test
run and set it as the injected `allowedRoot`, so generated cases cannot
collide with each other or with the repository.

### Workspace wiring and final checkpoint

`packages/mcp` joins the npm workspaces list, gets its own `package.json`
(`dependencies`: `@modelcontextprotocol/sdk`, `zod`, `@exhumed/core`;
`devDependencies`: `typescript`, `vitest`, `fast-check`, matching the root
dev-dependency set) and its own `tsconfig.json` extending
`tsconfig.base.json`, parallel to `packages/core`. `eslint.config.js` gains
a `files: ['packages/mcp/src/**/*.ts']` block restricting imports to the
allowed dependency set (Requirement 9.3), plus the narrower
`render.ts`-scoped `fs`/`path` ban (Requirement 5.4). The final task runs
`vitest --run`, `tsc --noEmit`, `eslint .`, and `prettier --check .` for
the whole workspace, each with output redirected to a log file and its
exit code echoed immediately after, so a failure in one does not hide the
others' results.
