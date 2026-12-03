# Implementation Plan: packages/mcp

## Overview

Build `packages/mcp` as a new npm workspace package: a stdio MCP server
wrapping `@exhumed/core`. Work proceeds bottom-up — path safety and pure
data-shaping modules first (each independently property-testable), then
the CSV writer and memo lookup (mirroring the CLI spec's rules), then the
zod schemas with the compile-time `Report` consistency check, then the
tool handlers that compose all of the above, then server wiring and the
entry point, then end-to-end tests over the in-memory transport, and
finally workspace lint/build wiring and a full-suite checkpoint.

## Tasks

- [ ] 1. Scaffold the `packages/mcp` workspace package
  - Create `packages/mcp/package.json` (`name: "@exhumed/mcp"`, `type:
    "module"`, `dependencies`: `@modelcontextprotocol/sdk`, `zod`,
    `@exhumed/core`; `devDependencies`: `typescript`, `vitest`,
    `fast-check`), `tsconfig.json` extending `../../tsconfig.base.json`
    with `rootDir: "."`, `outDir: "dist"`, `include` covering `src` and
    `test`, and `vitest.config.ts` (Node environment, `test/**/*.test.ts`)
  - Add `packages/mcp` to the root `package.json` `workspaces` array
  - Create `src/index.ts` as an empty placeholder export so the package
    builds before handlers exist
  - _Requirements: 9.1, 9.2, 9.3_

- [ ] 2. Implement path safety
  - [ ] 2.1 Implement `resolveWithinRoot` and `resolveRealPathWithinRoot` in `src/paths.ts`
    - `resolveWithinRoot(allowedRoot, suppliedPath)`: resolve with
      `node:path`, reject with `outside_root` if the result is not the
      root itself or a descendant, otherwise return `{ ok: true, realPath }`
    - `resolveRealPathWithinRoot`: call `resolveWithinRoot` first, then
      `realpath` the result, re-check the real path against `allowedRoot`,
      and map `ENOENT`/`EACCES` to `not_found`/`unreadable`
    - _Requirements: 6.2, 6.3, 6.4_

  - [ ]* 2.2 Write property test for path resolution
    - **Property 14: Path resolution accepts only descendants of the allowed root**
    - **Validates: Requirements 6.2, 6.3**

  - [ ]* 2.3 Write unit tests for `resolveRealPathWithinRoot`'s symlink handling
    - Real temp-directory symlink inside root (accepted) and outside root
      (rejected), per Requirement 6.4
    - _Requirements: 6.4_

- [ ] 3. Implement the memo sidecar lookup
  - [ ] 3.1 Implement `findMemoSidecar` in `src/memo-lookup.ts`
    - Case-insensitive `{stem}.dbt` / `{stem}.fpt` match against
      `readdir`'s result, mirroring `.kiro/specs/cli/requirements.md`
      Requirement 1.4-1.7; zero matches returns `path: null`, one match
      returns it, multiple matches returns the lexicographically first
      with a warning string
    - _Requirements: 2.2_

  - [ ]* 3.2 Write property test for memo resolution
    - **Property 4: Memo resolution follows the documented matching rule**
    - **Validates: Requirements 2.2, 2.3**

- [ ] 4. Implement the table preview builder
  - [ ] 4.1 Implement `PreviewValue` encoding and column/row shaping in `src/preview.ts`
    - Encode `DbfValue` to the tagged `PreviewValue` union (`null`,
      `string`, `number`, `boolean`, `bytes` as hex)
    - Shape `columns` from the table's `DbfColumn[]`
    - _Requirements: 3.1, 3.5_

  - [ ]* 4.2 Write property test for column preservation
    - **Property 6: Table preview columns are preserved**
    - **Validates: Requirements 3.1**

  - [ ]* 4.3 Write property test for value encoding round-trip
    - **Property 7: Preview value encoding round-trips the DBF value kind**
    - **Validates: Requirements 3.5**

  - [ ] 4.4 Implement row-count bounding and byte-limit shrinking in `buildTablePreview`
    - Clamp `maxRows` to `[0, 50]`, compute `totalRows`/`includedRows`/`rowsOmitted`
    - Shrink `includedRows` by halving until the serialized preview fits
      `byteLimit` or reaches `0`
    - _Requirements: 3.2, 3.3, 3.4, 3.6_

  - [ ]* 4.5 Write property test for row bounding
    - **Property 5: Table preview row count is bounded and truthfully reported**
    - **Validates: Requirements 3.2, 3.3, 3.4**

  - [ ]* 4.6 Write property test for the byte-limit bound
    - **Property 8: Table preview serialization never exceeds the byte bound**
    - **Validates: Requirements 3.6**

- [ ] 5. Checkpoint — ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 6. Implement the CSV table writer
  - [ ] 6.1 Implement `tableToCsv` in `src/csv.ts`
    - RFC 4180 field/row encoding identical in behavior to
      `packages/cli`'s Table_Writer: leading `_deleted` column,
      `null` -> empty field, `""` -> `""`, numbers and booleans as plain
      text, `Uint8Array` as a prefixed lossless text token, comma/CRLF
      joining
    - _Requirements: 4.1_

  - [ ]* 6.2 Write a CSV-quoting-aware parser for test use only, and the property test for round-trip
    - Add the test-only inverse parser under `test/`
    - **Property 9: CSV export round-trips table values**
    - **Validates: Requirements 4.1**

- [ ] 7. Implement zod schemas and the Report consistency check
  - [ ] 7.1 Define `ReportSchema` and nested schemas in `src/schemas.ts`
    - Structural zod mirror of every type in
      `packages/core/src/report/types.ts`'s `Report`
    - Define `TablePreviewSchema`/`PreviewValueSchema` mirroring `src/preview.ts`
    - Define `ExhumeInputSchema`, `ExhumeOutputSchema`, `RenderInputSchema`
    - _Requirements: 2.1, 5.1, 8.1, 8.3_

  - [ ] 7.2 Add the compile-time `Report` structural-equality check
    - `AssertEqual<A, B>` conditional-type utility and the `_check`
      assignment that fails `tsc` if `z.infer<typeof ReportSchema>`
      diverges from Core's `Report` type
    - _Requirements: 8.3_

  - [ ]* 7.3 Write unit tests for schema acceptance of minimal valid input
    - One example per schema: `ExhumeInputSchema` accepts `{ dbfPath }`
      alone; `RenderInputSchema` accepts a minimal valid `Report`
    - _Requirements: 2.1, 5.1_

- [ ] 8. Implement error mapping
  - [ ] 8.1 Implement `toToolError` and `withErrorBoundary` in `src/errors.ts`
    - Fixed-text builders for each error source in design.md's Error
      Handling table; `withErrorBoundary` catches any thrown value and
      never includes its `message`/`stack`
    - Add `containsBannedTermOrPunctuation` using
      `packages/core/src/report/statement.ts`'s `BANNED_TERMS`
    - _Requirements: 7.1, 7.3, 7.4, 7.5_

  - [ ]* 8.2 Write property test for error text safety
    - **Property 15: Error text never contains the caught exception's message, stack, or file contents**
    - **Validates: Requirements 7.1, 7.3, 7.5**

  - [ ]* 8.3 Write unit test enumerating fixed error templates against banned terms and punctuation
    - _Requirements: 7.4_

- [ ] 9. Checkpoint — ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 10. Implement the `exhume_dbf` tool handler
  - [ ] 10.1 Implement `handleExhume` in `src/tools/exhume.ts`
    - Resolve `dbfPath`/`memoPath` (or run `findMemoSidecar`), read bytes
      via injected `readFile`
    - When `outputPath` is given, resolve it and check existence/`overwrite`
      before calling Core; when not given, call Core directly
    - Call `exhumeDbf` exactly once; compute `outcome`; build `preview` or
      write via `tableToCsv` and injected `writeFile` as appropriate
    - Assemble the `ExhumeOutput` structured content, including memo
      lookup `notes`
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.6, 2.7, 2.8, 2.9, 2.10, 4.1, 4.2, 4.3, 4.4, 4.5, 6.1, 6.5_

  - [ ]* 10.2 Write property test for report passthrough
    - **Property 1: Report passthrough is exact**
    - **Validates: Requirements 2.5, 8.1, 8.2**

  - [ ]* 10.3 Write property test for table field presence
    - **Property 2: Table field presence follows a fixed decision table**
    - **Validates: Requirements 2.6, 2.7, 2.8, 2.9**

  - [ ]* 10.4 Write property test for outcome classification
    - **Property 3: Outcome classification matches warning count and ok**
    - **Validates: Requirements 2.10**

  - [ ]* 10.5 Write property test for overwrite protection
    - **Property 10: An existing output file is never touched without `overwrite: true`**
    - **Validates: Requirements 4.2**

  - [ ]* 10.6 Write property test for overwrite replacement
    - **Property 11: `overwrite: true` replaces the file with the freshly written table**
    - **Validates: Requirements 4.3, 4.5**

  - [ ]* 10.7 Write unit test for missing output-directory handling
    - Missing `outputPath` parent directory returns a `Tool_Error` and the
      directory still does not exist afterward
    - _Requirements: 4.4_

  - [ ]* 10.8 Write unit test asserting `exhumeDbf` is called exactly once
    - Spy-based test against a small fixed fixture
    - _Requirements: 2.4_

- [ ] 11. Implement the `render_report` tool handler
  - [ ] 11.1 Implement `handleRender` in `src/tools/render.ts`
    - Call `renderReportText` exactly once with the validated input
      `report` and return its unmodified value as the result's text content
    - No `node:fs` or `node:path` import in this file
    - _Requirements: 5.1, 5.2, 5.4_

  - [ ]* 11.2 Write property test for render pass-through
    - **Property 12: `render_report` is an exact pass-through of `renderReportText`**
    - **Validates: Requirements 5.1, 5.2**

  - [ ]* 11.3 Write property test for schema-rejecting input
    - **Property 13: Schema-rejecting input never reaches Core**
    - **Validates: Requirements 2.1, 5.3, 7.2**

- [ ] 12. Checkpoint — ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 13. Wire the server factory and entry point
  - [ ] 13.1 Implement `createServer` in `src/server.ts`
    - Build the `ServerDeps` default (real `node:fs`/`node:path` functions,
      `process.cwd()` as `allowedRoot`), register `exhume_dbf` and
      `render_report` with `McpServer.registerTool`, each wrapped in
      `withErrorBoundary`
    - _Requirements: 1.2, 9.2_

  - [ ] 13.2 Implement `main` in `src/main.ts`
    - Build the server with `createServer()`, connect it to a
      `StdioServerTransport`
    - _Requirements: 1.1, 1.3, 1.4_

  - [ ] 13.3 Add the `bin` entry and build script wiring
    - `package.json` `bin` field pointing at the compiled entry point;
      `main.ts` is the only module importing `StdioServerTransport` and
      touching `process`
    - _Requirements: 1.1_

  - [ ]* 13.4 Write unit test for tool listing
    - Connect an `InMemoryTransport`-linked client, call `listTools`,
      assert exactly `exhume_dbf` and `render_report` are advertised
    - _Requirements: 1.2_

  - [ ]* 13.5 Write a smoke test for the real stdio entry point
    - Spawn `main()` in a child process, connect a stdio client, list
      tools, then close the connection
    - _Requirements: 1.1_

- [ ] 14. Checkpoint — ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 15. Add ESLint restrictions for the new package
  - [ ] 15.1 Extend `eslint.config.js` with a `packages/mcp/src/**/*.ts` block
    - Restrict imports to `@modelcontextprotocol/sdk`, `zod`,
      `@exhumed/core`, Node built-ins
    - Add a narrower `packages/mcp/src/tools/render.ts`-scoped rule
      banning `fs`/`path` imports
    - _Requirements: 9.3, 5.4_

  - [ ]* 15.2 Write a lint-rule regression test (fixture file importing a disallowed module, expected to fail lint)
    - _Requirements: 9.3_

- [ ] 16. Final checkpoint — run the full verification suite
  - Run `vitest --run`, `tsc --noEmit`, `eslint .`, and `prettier --check .`
    across the workspace, each with output redirected to its own log file
    under a local, gitignored directory and its exit code echoed
    immediately after the command, so a non-zero exit from one check does
    not obscure the others' results; ensure all four succeed, ask the user
    if questions arise.

## Notes

- Tasks marked with `*` are optional property/unit tests and are not
  implemented as part of required task execution.
- `packages/cli` is referenced only as a specification (its requirements
  document); `packages/mcp` never imports `packages/cli` code.
- Generators reuse `packages/core/test/arbitraries.ts` and
  `packages/core/test/writer/*` rather than duplicating DBF fixture
  construction.
- Property tests run a minimum of 100 iterations each and carry a comment
  tag of the form `// Feature: mcp, Property N: <title>`.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1", "3.1", "4.1", "6.1", "7.1", "8.1"] },
    { "id": 2, "tasks": ["2.2", "2.3", "3.2", "4.2", "4.3", "4.4", "6.2", "7.2", "8.2", "8.3"] },
    { "id": 3, "tasks": ["4.5", "4.6", "7.3"] },
    { "id": 4, "tasks": ["5"] },
    { "id": 5, "tasks": ["9"] },
    { "id": 6, "tasks": ["10.1", "11.1"] },
    { "id": 7, "tasks": ["10.2", "10.3", "10.4", "10.5", "10.6", "10.7", "10.8", "11.2", "11.3"] },
    { "id": 8, "tasks": ["12"] },
    { "id": 9, "tasks": ["13.1"] },
    { "id": 10, "tasks": ["13.2", "15.1"] },
    { "id": 11, "tasks": ["13.3"] },
    { "id": 12, "tasks": ["13.4", "13.5"] },
    { "id": 13, "tasks": ["14"] },
    { "id": 14, "tasks": ["15.2"] },
    { "id": 15, "tasks": ["16"] }
  ]
}
```
