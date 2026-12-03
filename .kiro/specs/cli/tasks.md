# Implementation Plan: CLI

## Overview

Source of truth: `requirements.md` (R1-R8, Glossary, Assumptions 1-5). Architecture, module
layout, signatures, Properties 1-13, and the raw-bytes token format: `design.md`. Constraints:
`.kiro/steering/` (`tech.md`, `testing.md`, `format-archaeology.md`, `product.md`).

Scope: a new workspace package, `packages/cli`, plus one additive export
(`BANNED_TERMS`) from `packages/core/src/index.ts`. Out of scope: `.mdb`/`.accdb`, an MCP
server, a web app, any change to `@exhumed/core`'s parsing or report logic.

Conventions for every task, per `testing.md`: write the property test for a given unit before
or alongside its first implementation, not after; a generator that builds valid data lives in
`packages/cli/test/arbitraries.ts`; assert on structured values (`Diagnostic.code`,
`RunOutcome`, object shapes) never on message text; TypeScript `strict`, no `any`, no `as any`,
no `@ts-ignore`; property tests are tagged `// Feature: cli, Property N: <title>` immediately
above the test, at a minimum of 100 iterations. `- [ ]*` marks an optional task (tests not
implemented automatically). All other tasks are required.

## Tasks

- [ ] 1. Scaffold the `packages/cli` workspace member
  - Create `packages/cli/package.json`: `"name": "exhumed"`, `"private": true`,
    `"type": "module"`, `"bin": { "exhumed": "./dist/bin.js" }`,
    `"dependencies": { "@exhumed/core": "*" }`, `scripts.test` = `"vitest --run"`,
    `scripts.typecheck` = `"tsc --noEmit -p tsconfig.json"`, `devDependencies` matching core's
    (`typescript`, `vitest`, `fast-check`).
  - Create `packages/cli/tsconfig.json` extending `../../tsconfig.base.json`, adding
    `"types": ["node"]`, `"resolveJsonModule": true`, `"rootDir": "."`, `"outDir": "dist"`,
    `"include": ["src/**/*.ts", "test/**/*.ts"]`.
  - Add `"packages/cli"` to the root `package.json` `workspaces` array.
  - Add an `eslint.config.js` block for `packages/cli/src/**` and `packages/cli/test/**`
    forbidding any import that is not a `node:*` built-in, `@exhumed/core`, or a relative
    import within the package.
  - Run `npm install` at the repository root so `node_modules/@exhumed/core` continues to
    resolve and a new workspace symlink is set up for `packages/cli` if needed.
  - _Requirements: 8.1, 8.4_

- [ ] 2. Add `BANNED_TERMS` to Core's public export surface
  - [ ] 2.1 Export `BANNED_TERMS` from `packages/core/src/index.ts`
    - Add `export { BANNED_TERMS } from './report/statement.js';`. No other export changes.
    - _Requirements: design.md "Error Handling" (BANNED_TERMS import)_
  - [ ]* 2.2 Update the export-surface fixed test
    - Extend `packages/core/test/static/exports.test.ts` (or add a new assertion) so the
      compiled root export list includes `BANNED_TERMS` as a frozen array of strings.
    - _Requirements: design.md "Error Handling" (BANNED_TERMS import)_

- [ ] 3. Checkpoint - workspace scaffold compiles
  - Run `tsc --noEmit -p packages/cli/tsconfig.json` and `tsc --noEmit -p
    packages/core/tsconfig.json`; both must succeed with the new package present and the new
    core export added. Ask the user if questions arise.

- [ ] 4. Test-only generators (`packages/cli/test/arbitraries.ts`)
  - [ ] 4.1 Implement `arbDbfValue`, `arbDbfTable`, `arbSafeFileNameSegment`
    - `arbDbfValue`: `fc.oneof` over the five `DbfValue` variants, with a dedicated hostile-
      string sub-generator (built from `,`, `"`, `\r`, `\n`, and ordinary characters) and a
      byte-array sub-generator that includes the empty array and arrays covering every byte
      value 0-255.
    - `arbDbfTable`: `fc.record`/`fc.array` composing `arbDbfValue` into columns and rows
      matching `DbfTable`'s shape (arbitrary column count and names, arbitrary row count,
      `deleted` flags).
    - `arbSafeFileNameSegment`: a base-name-and-extension generator restricted to characters
      valid in a file name on the test runner's filesystem, including multi-dot names to
      exercise "final extension only" stem derivation.
    - _Requirements: testing.md "Generators"_
  - [ ] 4.2 Implement `arbExhumationStub`, `arbReport`, `arbRunOutcomeInput`
    - `arbExhumationStub`: a lightweight `Exhumation`-shaped value (`ok`, a minimal `table` or
      `null`, a `report` with only `summary.warningCount` populated meaningfully) sufficient
      for the orchestration and outcome-mapping properties, which do not depend on full table
      content.
    - `arbReport`: a full `Report`-shaped value, reusing `@exhumed/core`'s existing report
      arbitraries from `packages/core/test/report/arbitraries.ts` where available instead of
      duplicating field generation.
    - `arbRunOutcomeInput`: `fc.oneof` over `{ kind: 'usage-error' }` and
      `{ kind: 'exhumation'; exhumation: arbExhumationStub }`, with `warningCount` generated
      independently as a non-negative integer so the zero/positive boundary is exercised.
    - _Requirements: testing.md "Generators"_

- [ ] 5. Memo matching (`src/locate.ts`)
  - [ ]* 5.1 Write property test for memo-candidate matching
    - **Property 2: Memo matching picks the right candidate, or none, by a fixed rule**
    - **Validates: Requirements 1.4, 1.5, 1.6**
  - [ ] 5.2 Implement `matchMemoCandidates`
    - Pure function: given a stem and a list of directory entry names, finds every entry
      matching `{stem}.dbt` or `{stem}.fpt` case-insensitively, returns `null` with
      `ambiguous: false` for zero matches, the single match with `ambiguous: false` for one
      match, and the lexicographically first (UTF-16 code unit order) match with
      `ambiguous: true` for two or more.
    - _Requirements: 1.4, 1.5, 1.6_

- [ ] 6. Filesystem access seam (`src/fs-access.ts`)
  - [ ] 6.1 Implement the `FsAccess` interface and `createNodeFsAccess`
    - `readFile`, `readDir`, `exists`, `writeFile`, `mkdir`, each wrapping a `node:fs`
      synchronous call in a try/catch that converts a throw to `{ error }` instead of letting
      it propagate.
    - _Requirements: 8.3_

- [ ] 7. Locating inputs (`src/locate.ts` continued)
  - [ ]* 7.1 Write property test for byte pass-through
    - **Property 1: File bytes pass through unchanged**
    - **Validates: Requirements 1.3**
  - [ ] 7.2 Implement `locateInputs`
    - Computes the stem from `targetFile` with `node:path`, reads `targetFile` via
      `fsAccess.readFile`, lists its directory via `fsAccess.readDir`, calls
      `matchMemoCandidates`, and reads the matched sidecar (if any) via `fsAccess.readFile`.
      Produces `notes` entries for an ambiguous match (R1.5) and for a matched-but-unreadable
      sidecar (R1.7), and omits the memo argument entirely when no match exists (R1.6) or the
      matched file cannot be read (R1.7).
    - _Requirements: 1.3, 1.4, 1.5, 1.6, 1.7_
  - [ ]* 7.3 Write unit tests for Target_File read failures
    - Missing path and a path that is a directory, each in a real temp directory; assert
      `locateInputs` returns `{ ok: false, reason }` naming the path and the reason.
    - _Requirements: 1.2_
  - [ ]* 7.4 Write unit test for an unreadable matched sidecar
    - A sidecar file whose read is forced to fail through a test double `FsAccess`; assert the
      memo argument is omitted and a note is recorded.
    - _Requirements: 1.7_

- [ ] 8. Output path naming (`src/outputs.ts`)
  - [ ]* 8.1 Write property test for output path naming
    - **Property 9: Output path naming is a pure function of Target_File and `--out-dir`**
    - **Validates: Requirements 4.1, 4.2**
  - [ ] 8.2 Implement `computeOutputPaths`
    - Pure stem derivation (strip only the final extension) and path joining with `node:path`,
      using `outDir` when given and `targetFile`'s own directory otherwise.
    - _Requirements: 4.1, 4.2_

- [ ] 9. Checkpoint - locating and naming pass
  - Run `vitest --run`, `tsc --noEmit`, `eslint .` for `packages/cli`. Ask the user if
    questions arise.

- [ ] 10. The raw-bytes token (`src/csv/raw-token.ts`)
  - [ ]* 10.1 Write property test for raw-token losslessness
    - **Property 7: The raw-bytes token is lossless for any byte sequence**
    - **Validates: Requirements 3.7**
  - [ ] 10.2 Implement `encodeRawToken` and `decodeRawToken`
    - `=RAW:` prefix followed by unpadded URL-safe base64 (RFC 4648 section 5) of the bytes;
      `decodeRawToken` restores padding from `length % 4` and decodes back to the original
      bytes, returning `null` when the prefix is absent.
    - _Requirements: 3.7_

- [ ] 11. RFC 4180 quoting (`src/csv/write-csv.ts`, part 1)
  - [ ]* 11.1 Write property test for RFC 4180 quoting round-trip
    - **Property 8: RFC 4180 quoting round-trips any string**
    - **Validates: Requirements 3.8**
  - [ ] 11.2 Implement the string-field quoting rule and a test-only CSV reader
    - The quoting rule: wrap in `"` and double every internal `"` when the string contains
      `,`, `"`, `\r`, or `\n`; otherwise write unquoted, with the empty-string special case
      (`""`) deferred to task 12. The test-only RFC-4180-aware reader (used by this property and
      by Property 6/task 12) lives under `packages/cli/test/` per `testing.md`'s test-only-
      writer rule, parallel to core's test-only `.dbf` writer.
    - _Requirements: 3.8, 3.9_

- [ ] 12. The Table_Writer (`src/csv/write-csv.ts`, part 2)
  - [ ]* 12.1 Write property test for the CSV round trip
    - **Property 6: CSV round-trip distinguishes `null`, `0`, and `""`, and preserves every
      value**
    - **Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.10**
  - [ ] 12.2 Implement `tableToCsv`
    - Header row: `_deleted` followed by column names in order. Each data row: `_deleted`
      (`'1'`/`'0'`) followed by each value encoded by precedence: `null` -> empty unquoted
      field; `Uint8Array` -> `encodeRawToken` result (never subsequently quoted, by
      construction of the token alphabet); `boolean` -> `'true'`/`'false'`; `number` -> decimal
      string with `-0` rendered as `'0'`; `string` -> `""` when empty, the task 11 quoting rule
      otherwise. Fields joined with `,`, rows with `\r\n`, including a trailing `\r\n` after the
      last row.
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.9, 3.10_
  - [ ]* 12.3 Write unit test for the fixed separator choice
    - A small fixed table; assert the raw output string uses exactly `,` and `\r\n`.
    - _Requirements: 3.9_

- [ ] 13. Checkpoint - the CSV writer passes
  - Run `vitest --run`, `tsc --noEmit`, `eslint .` for `packages/cli`. Any failing property is
    a writer bug or a generator bug; do not weaken a property to make it pass. Ask the user if
    questions arise.

- [ ] 14. Outcome mapping (`src/outcome.ts`)
  - [ ]* 14.1 Write property test for outcome and exit code mapping
    - **Property 12: Outcome and exit code are a total, exclusive function of the run's
      result**
    - **Validates: Requirements 5.1, 5.2, 5.3, 5.4**
  - [ ] 14.2 Implement `resolveOutcome`
    - The four-row lookup from `design.md` "Outcome and exit code": `usage-error` always
      produces `USAGE_ERROR`/`64`; otherwise `UNREADABLE`/`2` when `!exhumation.ok`,
      `RECOVERED_CLEAN`/`0` when `warningCount === 0`, `RECOVERED_WITH_WARNINGS`/`1` when
      `warningCount > 0`.
    - _Requirements: 5.1, 5.2, 5.3, 5.4_

- [ ] 15. Messages (`src/messages.ts`)
  - [ ]* 15.1 Write property test for the stdout summary line
    - **Property 13: The stdout summary line names the outcome and every written path,
      nothing else**
    - **Validates: Requirements 5.5**
  - [ ] 15.2 Implement the summary-line template and the usage/error message templates
    - Summary-line template: renders a `RunOutcome` keyword (using the terminology
      `recovered`/`verified`/`unreadable` from `product.md`) plus every written path, and no
      path that was not written. `--help` usage text listing the positional argument and every
      option (`--out-dir`, `--force`, `--help`, `--version`). The expected/found error-message
      template for usage errors, with no stack trace. The `--version` output, read from
      `packages/cli/package.json`'s `version` field via a `resolveJsonModule` import.
    - _Requirements: 5.5, 6.1, 6.2, 6.3_
  - [ ]* 15.3 Write unit test for banned terms, exclamation marks, and emoji
    - Collects every fixed string template authored in `messages.ts` and scans each against
      `BANNED_TERMS` (imported from `@exhumed/core`), `!`, and emoji code-point ranges.
    - _Requirements: 5.6_

- [ ] 16. Checkpoint - outcome mapping and messages pass
  - Run `vitest --run`, `tsc --noEmit`, `eslint .` for `packages/cli`. Ask the user if
    questions arise.

- [ ] 17. Writing the Output Set (`src/write.ts`)
  - [ ]* 17.1 Write property test for the written file set
    - **Property 3: The written file set depends only on whether the Exhumation succeeded**
    - **Validates: Requirements 2.2, 2.3, 2.4**
  - [ ]* 17.2 Write property test for report JSON fidelity
    - **Property 4: The report JSON file is the Report, unmodified, round-tripped through
      JSON**
    - **Validates: Requirements 2.5**
  - [ ]* 17.3 Write property test for report text fidelity
    - **Property 5: The report text file is `renderReportText`'s output, unmodified**
    - **Validates: Requirements 2.6**
  - [ ] 17.4 Implement `writeOutputSet`'s file-set and content logic
    - Writes `JSON.stringify(exhumation.report)` to the report-JSON path and
      `renderReportText(exhumation.report)` to the report-text path unconditionally; writes
      `tableToCsv(exhumation.table)` to the CSV path only when `exhumation.ok`. Does not yet
      handle existence checks, `--force`, or directory creation (tasks 18-19).
    - _Requirements: 2.2, 2.3, 2.4, 2.5, 2.6_

- [ ] 18. Overwrite protection (`src/write.ts` continued)
  - [ ]* 18.1 Write property test for all-or-nothing overwrite protection
    - **Property 10: Overwrite protection is all-or-nothing and `--force` is the only
      override**
    - **Validates: Requirements 4.3, 4.4**
  - [ ] 18.2 Implement the existence check and `--force` handling
    - Before any write, checks every one of the three computed paths with `fsAccess.exists`.
      Without `--force`, if any path exists, writes nothing and returns `{ ok: false, reason,
      existingPath }` naming the first existing path found. With `--force`, proceeds to write
      regardless of which paths existed.
    - _Requirements: 4.3, 4.4_

- [ ] 19. Output directory creation (`src/write.ts` continued)
  - [ ]* 19.1 Write property test for `--out-dir` creation
    - **Property 11: A missing `--out-dir` is created before writing**
    - **Validates: Requirements 4.5**
  - [ ] 19.2 Implement output-directory creation
    - When `outDir` is given and `fsAccess.exists(outDir)` is false, calls `fsAccess.mkdir`
      (creating parents) before the existence check in task 18 and before any write.
    - _Requirements: 4.5_
  - [ ]* 19.3 Write unit test for filesystem write failures
    - A test-double `FsAccess` whose `writeFile` returns `{ error }` for one of the three
      paths; assert the failure is reported as a usage error naming the path and reason,
      matching `design.md` "Error Handling."
    - _Requirements: design.md "Error Handling" (filesystem failures during writing)_

- [ ] 20. Checkpoint - writing and overwrite protection pass
  - Run `vitest --run`, `tsc --noEmit`, `eslint .` for `packages/cli`. Ask the user if
    questions arise.

- [ ] 21. Argument parsing (`src/args.ts`)
  - [ ]* 21.1 Write unit tests for positional-argument counts
    - Zero positionals, one positional, two positionals, and a bare flag-like string in
      positional position; assert `{ ok: true, targetFile, options }` only for exactly one
      positional (absent `--help`/`--version`), `{ ok: false, reason }` otherwise.
    - _Requirements: 1.1, 5.4_
  - [ ] 21.2 Implement `parseCliArgs`
    - Wraps `node:util`'s `parseArgs` with `strict: true` and the `--out-dir` (string),
      `--force`/`--help`/`--version` (boolean) options. Catches a `parseArgs` throw (the one
      permitted catch in this package) and converts it to `{ ok: false, reason }`. Returns
      `{ ok: true, mode: 'help' | 'version', options }` when `--help`/`--version` was given
      regardless of positional count.
    - _Requirements: 1.1, 5.4, 8.2_
  - [ ]* 21.3 Write unit tests for `--help` and `--version`
    - Assert `--help` and `--version` are recognized regardless of other arguments present.
    - _Requirements: 6.2, 6.3_

- [ ] 22. Entry point wiring (`src/cli.ts`, `src/bin.ts`)
  - [ ] 22.1 Implement `run(argv, io)`
    - Wires `parseCliArgs` -> (on usage error) `resolveOutcome({ kind: 'usage-error' })` and an
      error message to `io.stderr`, or (on `--help`/`--version`) the matching message to
      `io.stdout` with exit code `0` -> `locateInputs` -> (on failure) the same usage-error
      path -> `computeOutputPaths` -> `exhumeDbf(dbfBytes, memoBytes)` (called exactly once)
      -> `writeOutputSet` -> (on failure) the same usage-error path -> `resolveOutcome({ kind:
      'exhumation', exhumation })` -> the stdout summary line -> returns the resolved exit
      code. `io` is `{ stdout: (text: string) => void; stderr: (text: string) => void }` so
      tests can capture output without a child process.
    - _Requirements: 2.1, 5.1, 5.2, 5.3, 5.4, 5.5, 6.1_
  - [ ] 22.2 Implement `bin.ts`
    - `#!/usr/bin/env node` entry point calling `run(process.argv.slice(2), { stdout: (t) =>
      process.stdout.write(t), stderr: (t) => process.stderr.write(t) })` and `process.exit`
      with the returned code. The only file in the package touching `process.argv`,
      `process.exit`, `process.stdout`, or `process.stderr` directly.
    - _Requirements: 5.1, 5.2, 5.3, 5.4_
  - [ ]* 22.3 Write unit test for exactly-once `exhumeDbf` call
    - A spy replacing `exhumeDbf` for one representative successful run; assert it is called
      exactly once with the expected `dbfBytes`/`memoBytes` arguments.
    - _Requirements: 2.1_
  - [ ]* 22.4 Write unit tests for usage-error message framing
    - One example per usage-error trigger (missing Target_File, wrong positional count,
      pre-existing output without `--force`); assert the message states what was expected and
      what was found, and `io.stderr`'s text contains no stack-trace-style line (no `"    at
      "` substring).
    - _Requirements: 6.1_

- [ ] 23. Static checks (`test/static/`)
  - [ ]* 23.1 Write the dependency-surface test
    - `packages/cli/test/static/deps.test.ts`: `packages/cli/package.json`'s `dependencies`
      deep-equals `{ "@exhumed/core": "*" }` (or the resolved workspace range), matching the
      pattern of `packages/core/test/static/deps.test.ts`.
    - _Requirements: 8.1_
  - [ ]* 23.2 Write the import-surface test
    - `packages/cli/test/static/imports.test.ts`: walks every import statement under
      `packages/cli/src/`, asserting each specifier is a `node:*` built-in, `@exhumed/core`, or
      a relative import within the package, and that none is `node:http`, `node:https`,
      `node:net`, `node:dgram`, `node:tls`, `node:dns`, or `node:child_process`.
    - _Requirements: 7.1, 7.2, 7.3, 8.4_

- [ ] 24. Checkpoint - entry point and static checks pass
  - Run `vitest --run`, `tsc --noEmit`, `eslint .` for `packages/cli`. Ask the user if
    questions arise.

- [ ] 25. Final checkpoint - full verification
  - Run each of the following from the repository root, redirecting combined stdout/stderr to
    a log file under a local, gitignored `./tmp/` directory and echoing each command's exit
    code immediately after it runs, so a failure in one command does not prevent the rest from
    running and every result is visible in one pass:
    ```sh
    mkdir -p tmp
    npx vitest --run --root packages/core > tmp/vitest-core.log 2>&1; echo "vitest core: $?"
    npx vitest --run --root packages/cli > tmp/vitest-cli.log 2>&1; echo "vitest cli: $?"
    npx tsc --noEmit -p packages/core/tsconfig.json > tmp/tsc-core.log 2>&1; echo "tsc core: $?"
    npx tsc --noEmit -p packages/cli/tsconfig.json > tmp/tsc-cli.log 2>&1; echo "tsc cli: $?"
    npx eslint . > tmp/eslint.log 2>&1; echo "eslint: $?"
    npx prettier --check . > tmp/prettier.log 2>&1; echo "prettier: $?"
    ```
    Every requirement R1-R8 is covered by a task above. Treat any non-zero exit code as a
    failing checkpoint: open the corresponding log file, fix the issue, and re-run that one
    command before continuing. Ask the user if questions arise.

## Notes

- Tasks marked `*` are optional test tasks and are not implemented unless explicitly
  requested; all other tasks are implemented in order.
- Task 2 (the `BANNED_TERMS` export) must land before task 15 (`messages.ts`), since the
  banned-terms unit test (15.3) imports it from `@exhumed/core`.
- Task 4's generators are a dependency for every property test task from 5.1 onward.
- Task 6 (`FsAccess`) must land before tasks 7, 17, 18, 19, which all take an `FsAccess`
  parameter.
- Tasks 10-12 (raw token, quoting, Table_Writer) are ordered so the pieces `tableToCsv` calls
  are tested and implemented before `tableToCsv` itself.
- Tasks 17-19 build `write.ts` incrementally: file-set/content logic first, then overwrite
  protection, then directory creation, so each property test lands next to the behavior it
  checks rather than all at once at the end.
- Checkpoints (3, 9, 13, 16, 20, 24) give natural stopping points; the final checkpoint (25) is
  the only one that also runs `prettier` and captures every command's output to a log file with
  its exit code, across both workspace packages.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1", "2.2"] },
    { "id": 2, "tasks": ["3"] },
    { "id": 3, "tasks": ["4.1", "4.2"] },
    { "id": 4, "tasks": ["5.1", "6.1", "8.1"] },
    { "id": 5, "tasks": ["5.2", "7.1", "8.2"] },
    { "id": 6, "tasks": ["7.2"] },
    { "id": 7, "tasks": ["7.3", "7.4"] },
    { "id": 8, "tasks": ["9"] },
    { "id": 9, "tasks": ["10.1", "11.1"] },
    { "id": 10, "tasks": ["10.2", "11.2"] },
    { "id": 11, "tasks": ["12.1"] },
    { "id": 12, "tasks": ["12.2"] },
    { "id": 13, "tasks": ["12.3"] },
    { "id": 14, "tasks": ["13"] },
    { "id": 15, "tasks": ["14.1", "15.1"] },
    { "id": 16, "tasks": ["14.2", "15.2"] },
    { "id": 17, "tasks": ["15.3"] },
    { "id": 18, "tasks": ["16"] },
    { "id": 19, "tasks": ["17.1", "17.2", "17.3"] },
    { "id": 20, "tasks": ["17.4"] },
    { "id": 21, "tasks": ["18.1"] },
    { "id": 22, "tasks": ["18.2"] },
    { "id": 23, "tasks": ["19.1"] },
    { "id": 24, "tasks": ["19.2"] },
    { "id": 25, "tasks": ["19.3"] },
    { "id": 26, "tasks": ["20"] },
    { "id": 27, "tasks": ["21.1"] },
    { "id": 28, "tasks": ["21.2"] },
    { "id": 29, "tasks": ["21.3"] },
    { "id": 30, "tasks": ["22.1"] },
    { "id": 31, "tasks": ["22.2"] },
    { "id": 32, "tasks": ["22.3", "22.4", "23.1", "23.2"] },
    { "id": 33, "tasks": ["24"] },
    { "id": 34, "tasks": ["25"] }
  ]
}
```
