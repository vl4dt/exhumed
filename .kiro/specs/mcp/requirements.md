# Requirements Document

## Introduction

`packages/mcp` is a local Model Context Protocol (MCP) server that lets an AI
agent exhume a `.dbf` file on the caller's own filesystem through tools
rather than shell commands. It communicates over stdio only, wraps
`@exhumed/core`, and performs the same read-only, no-network, no-telemetry
work the CLI performs, but returns results as MCP tool content and
structured content instead of writing files by default. It supports `.dbf`
only; `.mdb`/`.accdb` is a later spec's concern.

This is the first spec for `packages/mcp`. The package does not exist yet in
the repository. `packages/cli` is specified in parallel by
`.kiro/specs/cli/requirements.md`; this spec reuses that spec's decisions on
memo sidecar discovery, output rules, and outcome semantics where they
apply to a tool call, but Server does not import or depend on
`packages/cli` code.

## Glossary

- **Server**: The MCP server process defined by this spec, published as
  `packages/mcp`, started over stdio.
- **Core**: The published surface of `@exhumed/core`: `exhumeDbf`,
  `buildReport`, `renderReportText`, and the `Exhumation`/`Report`/`DbfTable`
  types.
- **Client**: An MCP client process connected to Server over a single stdio
  transport, as defined by the Model Context Protocol specification.
- **Dbf_Path**: The absolute or relative filesystem path a Client supplies
  naming the `.dbf` file to exhume, resolved against Server's current
  working directory.
- **Memo_Path**: The absolute or relative filesystem path a Client supplies
  naming a `.dbt` or `.fpt` memo sidecar, resolved the same way as Dbf_Path.
- **Memo_Sidecar**: The `.dbt` or `.fpt` file Server locates next to
  Dbf_Path by matching its base name case-insensitively, used only when
  Memo_Path is not supplied, identically to `packages/cli`'s Memo_Sidecar
  (`.kiro/specs/cli/requirements.md`, Requirement 1).
- **Output_Path**: An absolute or relative filesystem path a Client supplies
  naming a file Server must write the normalized table to, resolved the same
  way as Dbf_Path.
- **Overwrite_Flag**: The boolean tool input field `overwrite` that permits
  Server to replace an existing file at Output_Path.
- **Exhume_Tool**: The MCP tool named `exhume_dbf` defined by Requirement 2.
- **Render_Tool**: The MCP tool named `render_report` defined by
  Requirement 5.
- **Table_Preview**: A bounded excerpt of an `Exhumation`'s `table` field,
  produced by Exhume_Tool when no Output_Path is given, as specified in
  Requirement 3.
- **Tool_Error**: A tool call result with `isError: true`, used for every
  failure Server reports to Client, as specified in Requirement 7.
- **Allowed_Root**: The absolute, resolved directory boundary a path given
  to Server must stay within, as specified in Requirement 6.

## Requirements

### Requirement 1: Start and connect over stdio

**User Story:** As a developer embedding Server in an agent host, I want a
single local process that speaks MCP over standard input and output, so
that I can connect to it without configuring a network address.

#### Acceptance Criteria

1. THE Server SHALL expose a single entry point that connects an MCP server
   instance to a stdio transport when started as a Node process.
2. WHEN Server starts, THE Server SHALL advertise exactly two tools,
   Exhume_Tool and Render_Tool, during MCP tool listing.
3. THE Server SHALL perform no network access while starting or while
   handling any tool call.
4. THE Server SHALL record no usage telemetry.
5. WHILE Server is connected to a Client, THE Server SHALL process tool
   calls one at a time in the order received, per connection.

### Requirement 2: Exhume a `.dbf` file through a tool call

**User Story:** As an agent user, I want to ask for a `.dbf` file to be
exhumed and get back a verification report, so that I can see what was
recovered without running a command-line tool myself.

#### Acceptance Criteria

1. THE Exhume_Tool SHALL accept an input object with a required string
   field `dbfPath` naming Dbf_Path, an optional string field `memoPath`
   naming Memo_Path, an optional string field `outputPath` naming
   Output_Path, and an optional boolean field `overwrite`.
2. WHEN Exhume_Tool is called without `memoPath`, THE Server SHALL search
   for a Memo_Sidecar next to Dbf_Path using the matching rule defined for
   `packages/cli` Memo_Sidecar lookup (`.kiro/specs/cli/requirements.md`
   Requirement 1.4-1.7), adapted to report ambiguous or unreadable sidecars
   as warnings in the tool result rather than in a report preface line.
3. WHEN Exhume_Tool is called with `memoPath`, THE Server SHALL read the
   file at Memo_Path and pass its contents to Core as the memo argument
   without searching for a Memo_Sidecar.
4. WHEN Dbf_Path and the resolved memo bytes, if any, have been read, THE
   Server SHALL call Core's `exhumeDbf` exactly once with their bytes.
5. WHEN the Exhumation has `ok: true` or `ok: false`, THE Server SHALL
   return a tool call result whose structured content is an object
   containing the unmodified `report` field from the Exhumation and SHALL
   NOT return a tool call result whose structured content omits the report.
6. WHERE `outputPath` is not given and the Exhumation has `ok: true`, THE
   Server SHALL include a Table_Preview of the table in the structured
   content, as specified in Requirement 3.
7. WHERE `outputPath` is not given and the Exhumation has `ok: false`, THE
   Server SHALL include no table field in the structured content.
8. WHERE `outputPath` is given and the Exhumation has `ok: true`, THE
   Server SHALL write the full table to Output_Path as specified in
   Requirement 4 instead of including a Table_Preview.
9. WHERE `outputPath` is given and the Exhumation has `ok: false`, THE
   Server SHALL write no file at Output_Path and SHALL return the report
   without a table field or a written-file field.
10. THE Server SHALL include in the structured content a field stating
    whether the report's `summary.warningCount` is `0`, distinguishing
    the three outcomes `recovered_clean`, `recovered_with_warnings`, and
    `unreadable`, computed the same way as `packages/cli` Run_Outcome
    (`.kiro/specs/cli/requirements.md` Requirement 5.1-5.3), minus
    `USAGE_ERROR`, which Requirement 7 of this spec covers as a Tool_Error
    instead.

### Requirement 3: Bound the size of an in-response table preview

**User Story:** As an agent user, I want a quick look at recovered rows
without flooding the conversation with an entire table, so that I can
decide whether to export the full table to a file.

#### Acceptance Criteria

1. THE Table_Preview SHALL include every column from the table, in column
   order, with each column's `name`, `type`, and `index` fields.
2. THE Table_Preview SHALL include at most 50 rows, taken from the start of
   the table's `rows` array in row order, unless a smaller limit is given
   by the optional integer tool input field `maxRows`, in which case THE
   Table_Preview SHALL include at most `maxRows` rows and never more than
   50.
3. THE Table_Preview SHALL state the table's total row count separately
   from the count of rows included in the preview.
4. WHEN the table's total row count is greater than the number of rows
   included in the preview, THE Table_Preview SHALL state that rows were
   omitted and SHALL direct the Client to the `outputPath` input field to
   retrieve the full table.
5. EACH row value included in a Table_Preview SHALL preserve the
   distinction between `null`, the number `0`, the empty string `""`, and a
   `Uint8Array`, the same distinctions `packages/cli`'s Table_Writer
   preserves (`.kiro/specs/cli/requirements.md` Requirement 3), using a
   JSON-representable encoding: `null` stays `null`, and a `Uint8Array`
   value is represented as a string tagged so it is distinguishable from a
   decoded text value.
6. THE Server SHALL serialize every Table_Preview and Exhumation report
   returned in a tool call result as UTF-8 text not exceeding 1,048,576
   bytes; WHEN the full Table_Preview construed at up to 50 rows would
   exceed that bound, THE Server SHALL reduce the included row count until
   the serialized structured content fits within the bound, and SHALL state
   the reduced row count in the response.

### Requirement 4: Write the full table to a file on request

**User Story:** As an agent user, I want to export the full recovered table
to a file I choose, so that I can open it outside the conversation when the
preview is not enough.

#### Acceptance Criteria

1. WHEN Exhume_Tool is called with `outputPath` and the Exhumation has
   `ok: true`, THE Server SHALL write the table to Output_Path as CSV text
   using the same field-encoding rules as `packages/cli`'s Table_Writer
   (`.kiro/specs/cli/requirements.md` Requirement 3), including the leading
   `_deleted` column.
2. IF Output_Path already exists and `overwrite` is not `true`, THEN THE
   Server SHALL write no file, SHALL NOT call Core, and SHALL return a
   Tool_Error naming Output_Path and stating that an existing file was
   found.
3. WHERE `overwrite` is `true`, THE Server SHALL replace an existing file at
   Output_Path.
4. IF Output_Path's parent directory does not exist, THEN THE Server SHALL
   return a Tool_Error naming the missing directory and SHALL NOT create
   it.
5. WHEN Server writes a file to Output_Path, THE Server SHALL include
   Output_Path and the written byte count in the structured content of the
   tool call result.

### Requirement 5: Render a report as plain text through a tool call

**User Story:** As an agent user, I want the same plain-text report
rendering the CLI produces, so that I can read or forward a human-readable
verification report without re-deriving it from JSON.

#### Acceptance Criteria

1. THE Render_Tool SHALL accept an input object with a required field
   `report` holding a value conforming to Core's `Report` schema.
2. WHEN Render_Tool is called, THE Server SHALL call Core's
   `renderReportText` exactly once with the input `report` value and SHALL
   return its unmodified return value as the tool call result's text
   content.
3. IF the input `report` value does not conform to Core's `Report` schema,
   THEN THE Server SHALL return a Tool_Error stating that the input was not
   a recognized report, without calling `renderReportText`.
4. THE Render_Tool SHALL perform no filesystem access.

### Requirement 6: Restrict filesystem access to paths the Client supplies

**User Story:** As an MSP running Server against a client's confidential
files, I want Server to touch only the paths I explicitly name, so that a
compromised or confused Client cannot read or write files outside the
conversation's scope.

#### Acceptance Criteria

1. THE Server SHALL read from or write to only Dbf_Path, Memo_Path,
   Output_Path, and the file Memo_Sidecar resolution finds next to Dbf_Path,
   and SHALL perform no other filesystem read or write while handling a
   tool call.
2. WHEN resolving Dbf_Path, Memo_Path, or Output_Path, THE Server SHALL
   resolve the path against Server's current working directory at start-up,
   designated Allowed_Root, without following the resolved path outside
   Allowed_Root through a parent-directory segment (`..`) in the supplied
   path.
3. IF a supplied path's resolved form lies outside Allowed_Root, THEN THE
   Server SHALL return a Tool_Error naming the supplied path and stating
   that it resolves outside the directory Server was started in, and SHALL
   perform no filesystem access for that path.
4. THE Server SHALL resolve a symbolic link encountered while reading
   Dbf_Path, Memo_Path, or a matched Memo_Sidecar to its real path before
   use, and IF that real path lies outside Allowed_Root, THEN THE Server
   SHALL treat it the same as Requirement 6.3.
5. THE Server SHALL NOT create, delete, rename, or modify any file other
   than a file it writes at Output_Path in response to Requirement 4.

### Requirement 7: Report errors a bookkeeper can read

**User Story:** As a bookkeeper whose agent surfaces a tool failure to me,
I want the failure message written in plain language, so that I know what
went wrong without reading source code or a stack trace.

#### Acceptance Criteria

1. WHEN Dbf_Path, Memo_Path, or Output_Path's parent directory does not
   exist or cannot be read, THE Server SHALL return a Tool_Error naming the
   path and the reason, in the dry, archival tone specified by product.md,
   with no stack trace.
2. WHEN Exhume_Tool or Render_Tool receives an input object that does not
   match the tool's input schema, THE Server SHALL return a Tool_Error
   stating which field was missing or malformed, without calling Core.
3. IF a tool handler raises an exception for any reason, including a defect
   in Server's own code, THEN THE Server SHALL catch it and return a
   Tool_Error stating that an internal error occurred, with no stack trace
   and no raw exception message, instead of letting the exception propagate
   to the transport.
4. THE Server SHALL NOT print an exclamation mark, an emoji, or any term
   from `BANNED_TERMS` (`packages/core/src/report/statement.ts`) in a
   Tool_Error message or in any other text it originates.
5. THE Server SHALL NOT include the Dbf_Path, Memo_Path, or Output_Path
   contents in a Tool_Error message; a Tool_Error message may name the path
   itself.

### Requirement 8: Share the Core report schema without forking it

**User Story:** As a maintainer, I want every surface of Exhumed to agree on
one report shape, so that a report produced by Server means the same thing
as one produced by the CLI or the web app.

#### Acceptance Criteria

1. THE Server SHALL use Core's `Report` type as the sole type for the
   `report` field it returns from Exhume_Tool and accepts as input to
   Render_Tool, and SHALL NOT define a second report type.
2. THE Server SHALL NOT add, remove, or rename a field of a `Report` value
   before including it in a tool call result.
3. THE Server's zod schema for tool input and output validation SHALL
   describe the `Report` shape structurally and SHALL be derived from or
   checked for consistency against Core's `Report` type at build time,
   rather than maintained as an independent hand-written duplicate that can
   silently drift.

### Requirement 9: Depend only on the MCP SDK, zod, Node built-ins, and Core

**User Story:** As a maintainer, I want the server's dependency surface kept
minimal, so that the package stays simple to audit and ship.

#### Acceptance Criteria

1. THE Server's `package.json` `dependencies` field SHALL list only
   `@modelcontextprotocol/sdk`, `zod`, and `@exhumed/core`.
2. THE Server SHALL perform all file-system access through `node:fs` and
   `node:path`.
3. THE Server SHALL NOT import any package outside Node built-ins,
   `@modelcontextprotocol/sdk`, `zod`, and `@exhumed/core` in its `src`
   directory.

## Assumptions

1. **Tool names and shape.** `exhume_dbf` and `render_report` are the two
   tools named in the prompt. `exhume_dbf` takes `dbfPath` (required),
   `memoPath` (optional, explicit override of sidecar search), `outputPath`
   (optional, switches from preview to file export), `overwrite` (optional,
   guards file replacement), and `maxRows` (optional, caps preview size).
   This mirrors the CLI's options (`--out-dir`, `--force`) without copying
   its flag syntax, because MCP tool inputs are structured objects, not
   argv strings.
2. **Preview row cap of 50 and response byte cap of 1 MiB.** The prompt asks
   for "bounded" response size without giving a number. 50 rows keeps a
   typical preview well under common MCP client context limits while still
   showing enough rows to judge data quality; 1 MiB is a conservative bound
   under typical MCP transport message limits, chosen so Server degrades by
   shrinking the preview rather than by failing the call outright when a
   table has very wide or very long rows.
3. **Default behavior with no `outputPath` is preview, not write.** The
   prompt says the tool "returns ... a bounded table preview or writes the
   table to a user-specified output path." Treating `outputPath` as the
   switch keeps the no-argument path side-effect-free, consistent with
   product.md's "process locally" and least-surprise expectations for a
   tool an agent might call experimentally.
4. **Table export format is CSV, matching the CLI.** Requirement 4 reuses
   `packages/cli`'s Table_Writer encoding rules rather than defining a
   second table serialization, per tech.md's rule against forking shared
   schemas and per the instruction to reuse the CLI spec's decisions where
   they apply.
5. **Memo sidecar search reuses the CLI's matching rule.** Requirement 2.2
   points at `.kiro/specs/cli/requirements.md` Requirement 1.4-1.7 for the
   case-insensitive stem-match rule, so the two packages do not develop
   divergent memo discovery behavior. `packages/mcp` additionally accepts an
   explicit `memoPath` input, which `packages/cli`'s spec defers to a future
   requirement; Server implements that override now because an agent caller
   can supply a specific path far more easily than a human typing a flag.
6. **Path-safety model: explicit paths, resolved and clamped to start-up
   cwd.** The prompt requires "only operate on paths the user passes
   explicitly; no directory traversal beyond that; no overwrite without an
   explicit flag." Server resolves every path (`dbfPath`, `memoPath`,
   `outputPath`) against `process.cwd()` captured at start-up
   (Allowed_Root), rejects any resolved path, or any symlink target, that
   lands outside Allowed_Root, and requires `overwrite: true` before
   replacing an existing Output_Path file. A fixed Allowed_Root captured at
   start-up, rather than a configurable root, is chosen because the prompt
   names no configuration mechanism and because the CLI spec's own
   no-network, local-only posture suggests the launching host (not Server)
   is responsible for choosing Server's working directory.
7. **Outcome field name and values.** Requirement 2.10 introduces
   `recovered_clean`, `recovered_with_warnings`, and `unreadable` as the
   structured-content outcome values, reusing `packages/cli`'s Run_Outcome
   semantics (minus `USAGE_ERROR`, which this spec always reports as a
   Tool_Error per MCP convention: a malformed or rejected call is a tool
   error, not a payload field) so a Client can branch on outcome the same
   way CLI scripts branch on exit code.
8. **`render_report` takes a `Report` value, not a path.** The prompt lists
   `render_report` as a second tool alongside `exhume_dbf` without
   specifying its input. Accepting a `Report` object (rather than a path to
   a previously written report file) keeps Render_Tool composable with
   Exhume_Tool's output in the same conversation and keeps Render_Tool free
   of filesystem access, which also simplifies its error surface to pure
   schema validation.
9. **zod schema derivation.** Requirement 8.3 requires the zod `Report`
   schema not drift from Core's TypeScript `Report` type. Since Core has no
   runtime dependencies and cannot export zod schemas itself (tech.md
   constraint 1), Server defines the zod schema and a build-time or
   test-time check (a type-level assertion that the zod-inferred type and
   Core's `Report` type are structurally equal) rather than Core exporting
   the schema.
10. **In-process SDK transport for tests.** The SDK ships an in-memory
   transport pair for linking a client and a server without spawning a
   process or opening a socket; design.md will confirm the exact export
   name against the installed `@modelcontextprotocol/sdk` version and use
   it for the test suite described in testing.md, rather than spawning the
   built CLI entry point as a child process for every test.
