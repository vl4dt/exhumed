# CLI: design

Source of truth: `requirements.md` (R1-R8, Glossary, Assumptions 1-5). Constraints:
`.kiro/steering/` (`tech.md`, `testing.md`, `format-archaeology.md`, `product.md`). Builds on
`@exhumed/core`'s public surface: `exhumeDbf`, `buildReport`, `renderReportText`, and the
`Exhumation`/`Report`/`DbfTable`/`DbfValue` types.

## Overview

This feature creates a new workspace package, `packages/cli`, published as the `exhumed`
command. It is a thin orchestration layer: it reads bytes from disk, calls
`@exhumed/core`'s `exhumeDbf` exactly once, and writes the three `Output_Set` files that
`exhumeDbf`'s `Exhumation` already contains the content for. No parsing, normalization, or
verification logic lives in this package; that is Core's job (`tech.md` module boundaries).

Goals, each tied to requirements:

| Goal | Requirements |
|---|---|
| Locate the `.dbf` file and its memo sidecar from one positional argument. | R1 |
| Never write a table without its report. | R2 |
| Export the table as CSV without collapsing `null`, `0`, and `""`. | R3 |
| Place output files predictably, refusing silent overwrites. | R4 |
| Use the process exit code to tell "clean" from "needs a look" from "unreadable" from "bad command." | R5 |
| Plain-language error messages, no stack traces, no banned terms. | R6 |
| No network access, no telemetry. | R7 |
| Minimal dependency surface: Node built-ins and `@exhumed/core` only. | R8 |

Non-goals (restated from `product.md` and the requirements Introduction): `.mdb`/`.accdb`
input, output formats other than CSV/JSON/text, editing or querying the recovered data, an
explicit memo-path override option, a web or MCP surface (those are separate packages).

## Architecture

### Module layout

```
packages/cli/
  package.json              name "exhumed", bin "exhumed" -> dist/bin.js, dependencies: { "@exhumed/core": "*" }
  tsconfig.json              extends ../../tsconfig.base.json, adds "types": ["node"]
  src/
    bin.ts                   #!/usr/bin/env node entry point. Calls run(process.argv.slice(2))
                             and calls process.exit with the returned code. The only file that
                             touches process.argv/process.exit/process.stdout/process.stderr
                             directly, so run() stays testable without a child process.
    cli.ts                   run(argv, io): Promise<number> (or sync — see "Components"). Wires
                             argument parsing, file location, Core, and the writers together.
                             Returns the exit code; writes to io.stdout/io.stderr instead of the
                             process globals so tests can capture output without forking.
    args.ts                  parseCliArgs(argv): CliArgsResult. Wraps node:util's parseArgs.
    locate.ts                locateInputs(targetFile, fsAccess): LocateResult. Resolves
                             Target_File and searches for a Memo_Sidecar. The directory-search
                             and case-insensitive-match logic is split into a pure function
                             (matchMemoCandidates) so it can be property-tested without real I/O.
    outputs.ts                computeOutputPaths(targetFile, outDir?): OutputPaths. Pure stem
                             and path-join arithmetic (Requirement 4.1, 4.2), no I/O.
    write.ts                  writeOutputSet(paths, exhumation, overwrite, fsAccess): WriteResult.
                             Existence checks, directory creation, and the three writes.
    csv/
      write-csv.ts            tableToCsv(table: DbfTable): string. The Table_Writer (R3).
      raw-token.ts             encodeRawToken(bytes): string, decodeRawToken(token): Uint8Array
                             | null. The prefixed lossless raw-bytes token (R3.7, Assumption 1).
    outcome.ts                 resolveOutcome(exhumation | 'usage-error'): { outcome: RunOutcome;
                             exitCode: number }. The single total mapping function for R5.
    messages.ts                 fixed usage text, error-message templates (expected/found
                             framing), and the stdout summary-line template (R5.5, R6.1, R6.2).
    fs-access.ts                a small interface (`FsAccess`) wrapping the `node:fs`/
                             `node:path` calls the rest of the package needs, with one
                             production implementation backed by `node:fs`. Exists so
                             `locate.ts`/`write.ts` can be tested against a real temp directory
                             (preferred, per testing.md's bias toward real behavior) while still
                             keeping all I/O behind one seam for the static import checks.
  test/
    args.test.ts
    locate.property.test.ts
    outputs.property.test.ts
    csv/
      write-csv.property.test.ts
      raw-token.property.test.ts
    outcome.property.test.ts
    write.property.test.ts
    messages.test.ts
    static/
      deps.test.ts             packages/cli/package.json dependencies === ['@exhumed/core']
      imports.test.ts          every import under src/ is a node: built-in, '@exhumed/core', or
                             a relative import within the package; none is network- or
                             child-process-capable (R7.1, R7.2, R8.4).
```

`run()` is synchronous: every Core call (`exhumeDbf`, `buildReport`, `renderReportText`) is
synchronous and pure, and `node:fs`'s synchronous functions (`readFileSync`, `writeFileSync`,
`existsSync`, `mkdirSync`) are sufficient for a single-file command-line tool with no
concurrency requirement in the requirements. This keeps `cli.ts` free of `async`/`await` and
keeps its tests free of `await`.

### Data flow

```mermaid
flowchart TD
    A["bin.ts: run(argv, io)"] --> B["args.ts: parseCliArgs"]
    B -- parse failure / wrong arg count --> Z["outcome.ts: USAGE_ERROR, exit 64"]
    B -- ok --> C["locate.ts: locateInputs"]
    C -- Target_File unreadable --> Z
    C -- ok --> D["outputs.ts: computeOutputPaths"]
    D --> E["write.ts: existence check"]
    E -- exists, no --force --> Z
    E -- ok --> F["exhumeDbf(dbfBytes, memoBytes?)"]
    F --> G{"Exhumation.ok"}
    G -- true --> H["csv/write-csv.ts: tableToCsv(table)"]
    G -- true --> I["JSON.stringify(report)"]
    G -- true --> J["renderReportText(report)"]
    H --> K["write.ts: write all three files"]
    I --> K
    J --> K
    G -- false --> L["write.ts: write report JSON + text only"]
    I -.-> L
    J -.-> L
    K --> M["outcome.ts: resolveOutcome"]
    L --> M
    M --> N["messages.ts: stdout summary line"]
    M --> O["bin.ts: process.exit(exitCode)"]
```

### Dependencies

Workspace `package.json` adds `"packages/cli"` to the `workspaces` array alongside
`"packages/core"`, and the root `test`/`typecheck` scripts (`npm run test --workspaces
--if-present`, `npm run typecheck --workspaces --if-present`) pick the new package up
automatically because they already iterate every workspace. `packages/cli/package.json` depends
on `@exhumed/core` through the npm workspace link (already present under
`node_modules/@exhumed/core` as a symlink, as it is for any future workspace member), listed
with a workspace version range so `npm install` resolves it to the sibling package rather than
the registry.

`eslint.config.js` gains a block for `packages/cli/src/**` and `packages/cli/test/**` that
forbids importing anything other than a `node:*` built-in, `@exhumed/core`, or a relative
import — mirroring the existing `no-restricted-imports` pattern used for core, but denying by
default instead of allow-listing `fs`/`path`/`buffer` (CLI is allowed to use `node:fs` and
`node:path`; core is not). This is belt-and-suspenders alongside the static `imports.test.ts`
test: the lint rule fails fast in an editor, the test is the enforceable, versioned check.

## Components and Interfaces

All code is TypeScript `strict`. No `any`. CLI code may use `Buffer`-free Node built-ins
freely (`node:fs`, `node:path`, `node:util`, `node:process` via `bin.ts` only); it is not bound
by core's `tech.md` rule 2, only by rule 1 (dependency surface) and rule 3 (strict types).

### Argument parsing (`args.ts`)

```ts
export interface CliOptions {
  outDir: string | undefined;
  force: boolean;
  help: boolean;
  version: boolean;
}

export type CliArgsResult =
  | { ok: true; targetFile: string; options: CliOptions }
  | { ok: true; options: CliOptions; mode: 'help' | 'version' } // no Target_File required
  | { ok: false; reason: string }; // usage error; reason is plain text, no stack trace

export function parseCliArgs(argv: readonly string[]): CliArgsResult;
```

`parseCliArgs` wraps `node:util`'s `parseArgs` with `strict: true` and an `options` object for
`--out-dir` (`type: 'string'`), `--force` (`type: 'boolean'`), `--help` (`type: 'boolean'`),
`--version` (`type: 'boolean'`), and reads `positionals` for Target_File. A `parseArgs` throw
(unknown option, option used without its required value) is caught and converted to `{ ok:
false, reason }` — this is the one place in the CLI package that catches a throw, because
`parseArgs` is a Node built-in outside this package's control, not a parser this spec writes
(unlike Core, which per `tech.md` rule 4 never throws). Zero positionals or more than one
positional is also `{ ok: false, reason }` unless `--help`/`--version` was given, per R1.1 and
R5.4.

### Locating inputs (`locate.ts`)

```ts
export interface FsAccess {
  readFile(path: string): Uint8Array | { error: string }; // never throws
  readDir(path: string): string[] | { error: string };
  exists(path: string): boolean;
  writeFile(path: string, data: Uint8Array | string): { error: string } | undefined;
  mkdir(path: string): { error: string } | undefined;
}

export function createNodeFsAccess(): FsAccess; // the one impure implementation, in fs-access.ts

/** Pure: given a stem and a directory's entry names, picks the Memo_Sidecar per R1.4/R1.5/R1.6. */
export function matchMemoCandidates(
  stem: string,
  entries: readonly string[],
): { matched: string | null; ambiguous: boolean; allMatches: readonly string[] };

export interface LocateResult {
  dbfBytes: Uint8Array;
  memoBytes: Uint8Array | undefined;
  notes: string[]; // ambiguity / unreadable-sidecar notes for the report preface (R1.5, R1.7)
}

export type LocateOutcome = { ok: true; value: LocateResult } | { ok: false; reason: string };

export function locateInputs(
  targetFile: string,
  fsAccess: FsAccess,
): LocateOutcome;
```

`matchMemoCandidates` is pure and the unit this spec's property tests target directly: it takes
a stem and a list of directory entry names (as plain strings, no filesystem involved) and
returns which one wins. `locateInputs` is the thin impure wrapper: it computes the stem from
`targetFile` with `node:path`, lists the directory with `fsAccess.readDir`, calls
`matchMemoCandidates`, and reads whichever files are needed with `fsAccess.readFile`. `FsAccess`
never throws (every method returns an `{ error }` shape instead), so `locate.ts` and `write.ts`
read like the rest of this codebase's never-throw style even though CLI is not bound by core's
rule 4; it is simply good practice carried over.

### Output paths (`outputs.ts`)

```ts
export interface OutputPaths {
  csv: string;
  reportJson: string;
  reportText: string;
}

/** Pure. Strips Target_File's final extension for Stem, then joins with outDir or
 *  Target_File's directory (R4.1, R4.2). */
export function computeOutputPaths(targetFile: string, outDir: string | undefined): OutputPaths;
```

### Writing the Output Set (`write.ts`)

```ts
export interface WriteResult {
  written: Array<'csv' | 'reportJson' | 'reportText'>;
}

export type WriteOutcome =
  | { ok: true; value: WriteResult }
  | { ok: false; reason: string; path: string }; // R4.3; `path` is the path the failure concerns

/**
 * Checks every computed path for existence first (R4.3: all-or-nothing, no partial write when
 * any of the three pre-exists and --force was not given), creates outDir if missing (R4.5),
 * then writes all three files for ok:true Exhumations or the two report files for ok:false
 * ones (R2.2, R2.3, R2.4).
 */
export function writeOutputSet(
  paths: OutputPaths,
  exhumation: Exhumation,
  options: { force: boolean; outDir: string | undefined },
  fsAccess: FsAccess,
): WriteOutcome;
```

The report JSON write is `JSON.stringify(exhumation.report)` with no transform (R2.5); the
report text write is `renderReportText(exhumation.report)` with no transform (R2.6); the CSV
write, only reached when `exhumation.ok`, is `tableToCsv(exhumation.table)`.

### The Table_Writer (`csv/write-csv.ts`, `csv/raw-token.ts`)

```ts
export function tableToCsv(table: DbfTable): string;
```

CSV field encoding, per value, in this fixed precedence order:

1. `null` -> empty field, unquoted (R3.3).
2. `Uint8Array` -> `encodeRawToken(bytes)`, then RFC 4180 field-quoting rules applied to the
   *token string* like any other string (the token's own alphabet is quote-safe by
   construction; quoting only triggers if, incidentally, the field-joining step decides to, but
   the token alphabet excludes `,`, `"`, `\r`, `\n` so it never does) (R3.7).
3. `boolean` -> `'true'` / `'false'`, unquoted (R3.6).
4. `number` -> `String(value)` via a shared helper that renders `-0` as `'0'` and only ever
   appears here, never affecting Core (R3.4; `0` prints as `'0'` through the same path,
   satisfying R3.4 without a special case).
5. `string`:
   - empty string -> the two-character field `""` (a quoted empty field), chosen because an
     unquoted empty field is indistinguishable from `null` in RFC 4180 and this spec's own
     parser (R3.5).
   - non-empty string containing `,`, `"`, `\r`, or `\n` -> wrapped in `"`, every `"` doubled
     (R3.8).
   - any other non-empty string -> written unquoted.

Row 0 is the header: `_deleted` (R3.2) followed by `table.columns.map(c => c.name)`, in column
order (R3.1). Each subsequent row is `_deleted` (`'1'`/`'0'` from `row.deleted`) followed by
`row.values.map(encodeCell)`, in row order (R3.1). Fields are joined with `,`, rows with `\r\n`
(R3.9), with a trailing `\r\n` after the final row so every line, including the last, is
terminated the same way. Header names are quoted by the same text rule as string values
(`quoteTextField`), including the `=RAW:` rule described under the token format.

#### Raw-bytes token format (`csv/raw-token.ts`)

Assumption 1 requires a prefixed, lossless, unquoted-safe text token for `Uint8Array` values —
memo content Core could not decode, or bytes from an unrecognized field type. The token:

```
=RAW:<base64url>
```

- `=RAW:` is the fixed prefix. A leading `=` additionally signals to spreadsheet programs that
  the cell is a formula, which keeps those programs from re-interpreting the token as a number
  or date; `RAW:` makes the prefix self-describing in a plain-text viewer, consistent with the
  dry, archival tone `product.md` requires even in a machine-readable token.
- `<base64url>` is the bytes encoded with the URL-safe base64 alphabet (RFC 4648 section 5: `-`
  and `_` in place of `+` and `/`), **no padding** (`=` is stripped). URL-safe base64 is chosen
  over standard base64 specifically because standard base64's padding character is `=`, and
  this token already uses `=` as its leading sentinel; dropping padding and using the `-`/`_`
  alphabet means the token's only `=` is the one at position 0, keeping `decodeRawToken` able
  to find the prefix unambiguously with a plain string match. The alphabet
  (`A-Za-z0-9_-:=`) contains no comma, double quote, `\r`, or `\n`, so the token is never
  quoted by the CSV writer and never needs escaping inside itself.
- Decoding (test-only, `decodeRawToken`) strips the prefix, restores padding (`length % 4` tells
  how many `=` to add back), and decodes base64url back to the original byte sequence.

```ts
export function encodeRawToken(bytes: Uint8Array): string;
export function decodeRawToken(token: string): Uint8Array | null; // null when the prefix is absent
```

`encodeRawToken` lives in `src/` because the writer needs it; `decodeRawToken` is exported from
the same module (not test-only) because a future consumer of exported CSVs needs the inverse,
but this spec's own tests are the only in-repo caller for now.
- **Collision rule (Assumption 1).** A text value can itself begin with `=RAW:`. The writer
  therefore quotes any string cell, and any column name, that starts with `=RAW:`, even when it
  contains no comma, quote, or line break. An unquoted `=RAW:` cell is always a bytes token; a
  quoted `=RAW:` cell is always text. `quoteCsvField` is unchanged; the rule sits in
  `quoteTextField`, which the string path of `encodeCell` and the header row both use. Readers
  must keep the quoted flag, which `parseCsvCells` does.

### Outcome and exit code (`outcome.ts`)

```ts
export type RunOutcome =
  | 'RECOVERED_CLEAN' | 'RECOVERED_WITH_WARNINGS' | 'UNREADABLE' | 'USAGE_ERROR';

export function resolveOutcome(
  input: { kind: 'usage-error' } | { kind: 'exhumation'; exhumation: Exhumation },
): { outcome: RunOutcome; exitCode: number };
```

The single total mapping (R5.1-R5.4):

| `input.kind` | `exhumation.ok` | `report.summary.warningCount` | `RunOutcome` | exit code |
|---|---|---|---|---|
| `'usage-error'` | — | — | `USAGE_ERROR` | `64` |
| `'exhumation'` | `false` | — | `UNREADABLE` | `2` |
| `'exhumation'` | `true` | `0` | `RECOVERED_CLEAN` | `0` |
| `'exhumation'` | `true` | `> 0` | `RECOVERED_WITH_WARNINGS` | `1` |

`usage-error` always wins when it is the `input.kind`; `cli.ts` only constructs an
`{ kind: 'exhumation' }` input once every usage-error check (arg parsing, Target_File
readability, output-path collisions, `--out-dir` validity) has already passed, so the table's
rows are mutually exclusive by construction rather than by a priority rule inside
`resolveOutcome` — this keeps the function itself a pure four-row lookup.

### Messages (`messages.ts`)

Fixed, hand-authored strings only: the `--help` usage text (positional argument plus every
option, per R6.2), the `--version` output (the literal string read from
`packages/cli/package.json`'s `version` field, embedded at build time via the package's own
`resolveJsonModule` import so no `node:fs` read happens at runtime for this one field, per
R6.3), the expected/found error-message template (R6.1), and the stdout summary-line template
(R5.5). Every fixed string here is scanned by `messages.test.ts` against `BANNED_TERMS`
(imported from `@exhumed/core`'s `src/report/statement.ts` — re-exported or imported directly,
see "Error Handling") and against `!`/emoji, matching R5.6.

## Data Models

No new persistent data model: this package re-serializes `@exhumed/core`'s existing `Report`
and `DbfTable` types (`packages/core/src/report/types.ts`, `packages/core/src/dbf/types.ts`).
The only CLI-local types are the ones listed in "Components and Interfaces" above
(`CliOptions`, `CliArgsResult`, `LocateResult`, `OutputPaths`, `WriteResult`, `RunOutcome`), all
plain data, all already shown with their full shape.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions
of a system — essentially, a formal statement about what the system should do. Properties
serve as the bridge between human-readable specifications and machine-verifiable correctness
guarantees.*

### Property 1: File bytes pass through unchanged

For any byte sequence written to a file, reading that file through `FsAccess.readFile` (or the
real `node:fs` implementation against a temp directory) returns the exact same bytes.

**Validates: Requirements 1.3**

### Property 2: Memo matching picks the right candidate, or none, by a fixed rule

For any stem and any list of directory entry names, `matchMemoCandidates` returns: `null` when
no entry matches `{stem}.dbt` or `{stem}.fpt` case-insensitively; the lexicographically first
(by UTF-16 code unit) matching entry, with `ambiguous: true`, when two or more entries match;
and the single matching entry, with `ambiguous: false`, when exactly one entry matches. Matching
is unaffected by the casing of the stem, the extension, or any non-matching entry.

**Validates: Requirements 1.4, 1.5, 1.6**

### Property 3: The written file set depends only on whether the Exhumation succeeded

For any `Exhumation`-shaped value (constructed directly, independent of real parsing) and any
valid output-path configuration, `writeOutputSet` writes all three Output_Set files when
`ok: true` and writes only the report JSON and report text, never the CSV, when `ok: false`; in
every case, if the CSV file was written then the report JSON file was also written.

**Validates: Requirements 2.2, 2.3, 2.4**

### Property 4: The report JSON file is the Report, unmodified, round-tripped through JSON

For any `Report`-shaped value, parsing the text written to the report JSON file with
`JSON.parse` yields a value deeply equal to the original `Report`, with the same set of object
keys at every level (no field added, removed, or renamed).

**Validates: Requirements 2.5**

### Property 5: The report text file is `renderReportText`'s output, unmodified

For any string `renderReportText` could return (including empty, very long, and strings
containing control characters or mixed line endings), the bytes written to the report text file
decode back to that exact string.

**Validates: Requirements 2.6**

### Property 6: CSV round-trip distinguishes `null`, `0`, and `""`, and preserves every value

For any generated table (arbitrary columns and arbitrary rows, with values covering every
`DbfValue` variant: `null`, numbers including `0` and `-0`, booleans, strings including ones
containing `,`/`"`/`\r`/`\n`, and `Uint8Array` including the empty array and arrays containing
every byte value 0-255), writing the table with `tableToCsv` and then parsing the result with a
test-only RFC-4180-aware CSV reader plus `decodeRawToken` produces, for every cell, a value the
test's own equality check treats as identical to the original — distinguishing `null` from `0`
from `""` — and produces a `_deleted` column whose value matches each row's `deleted` flag, a
header row naming every column in order, and exactly as many data rows as the original table
had. Additionally, for any string cell or column name starting with `=RAW:`, the written field
is quoted and parses back to the same text, so no string is read back as a bytes token; every
`Uint8Array` cell is unquoted and decodes to the original bytes.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.10**

### Property 7: The raw-bytes token is lossless for any byte sequence

For any `Uint8Array`, including the empty array and arrays containing every byte value,
`decodeRawToken(encodeRawToken(bytes))` returns a `Uint8Array` deeply equal to the original, and
`encodeRawToken`'s output contains no `,`, `"`, `\r`, or `\n` character.

**Validates: Requirements 3.7**

### Property 8: RFC 4180 quoting round-trips any string

For any string, including ones built from arbitrary combinations of commas, double quotes,
carriage returns, line feeds, and ordinary characters, writing the string as a CSV field with
the Table_Writer's quoting rule and parsing it back with a test-only RFC-4180-aware reader
yields the original string.

**Validates: Requirements 3.8**

### Property 9: Output path naming is a pure function of Target_File and `--out-dir`

For any non-empty file-name-safe base name and extension, and any optional output directory,
`computeOutputPaths` returns exactly `{Stem}.csv`, `{Stem}.report.json`, and `{Stem}.report.txt`
where `Stem` is the input file name with only its final extension removed, placed in `--out-dir`
when given and in the input file's own directory otherwise.

**Validates: Requirements 4.1, 4.2**

### Property 10: Overwrite protection is all-or-nothing and `--force` is the only override

For any subset of the three computed output paths pre-existing in a temp directory: without
`--force`, `writeOutputSet` writes none of the three Output_Set files and reports the usage
error naming an existing path, and every pre-existing file's content is unchanged; with
`--force`, `writeOutputSet` writes all files appropriate to the Exhumation's outcome (Property
3) regardless of which paths pre-existed.

**Validates: Requirements 4.3, 4.4**

### Property 11: A missing `--out-dir` is created before writing

For any nested, non-existent directory path (one to three new path segments under an existing
temp root) passed as `--out-dir`, `writeOutputSet` creates that directory (and any missing
parent within it) before writing, and every Output_Set file ends up inside it.

**Validates: Requirements 4.5**

### Property 12: Outcome and exit code are a total, exclusive function of the run's result

For any combination of `{ kind: 'usage-error' }` or `{ kind: 'exhumation'; exhumation }` (with
`exhumation.ok` and `report.summary.warningCount` generated independently, including the
boundary at `warningCount === 0`), `resolveOutcome` returns exactly the `RunOutcome`/exit-code
pair from the mapping table in "Outcome and exit code," with `usage-error` always producing
`USAGE_ERROR`/`64` and never consulting `exhumation`.

**Validates: Requirements 5.1, 5.2, 5.3, 5.4**

### Property 13: The stdout summary line names the outcome and every written path, nothing else

For any `RunOutcome` and any subset of the three Output_Set file paths reported as written, the
summary line produced for that pair contains the outcome's defined keyword and every given path
as a substring, and contains no path from the full Output_Set that was not in the given subset.

**Validates: Requirements 5.5**

## Error Handling

- **Usage errors** (R5.4, R6.1): every usage-error path (arg-parse failure, wrong Target_File
  count, unreadable Target_File, pre-existing output without `--force`, unreadable or invalid
  `--out-dir`) produces a plain-text `reason` string built from the "expected ... found ..."
  template in `messages.ts`. `bin.ts` writes `reason` to `io.stderr` with no stack trace: no
  path in `cli.ts` re-throws or lets a caught error's `.stack` reach output. `parseArgs`'s own
  throw is the sole exception caught in `args.ts`, immediately converted to the same plain-text
  shape.
- **Core failures** (`Exhumation.ok === false`): not an error from the CLI's point of view.
  `write.ts` writes the report JSON and text (the report explains the failure) and
  `resolveOutcome` selects `UNREADABLE`/exit `2`. No exception, no stderr beyond the normal
  stdout summary line.
- **Filesystem failures during writing** (disk full, permission denied partway through the
  three writes): `FsAccess.writeFile`/`mkdir` return `{ error }` instead of throwing (mirroring
  `node:fs`'s calls wrapped in a try/catch inside `createNodeFsAccess`, so a real `fs` throw
  becomes this same shape at the one seam). `writeOutputSet` treats any write failure as a
  usage error naming the path and the underlying reason, the same way a pre-existing-without
  `--force` failure is reported, rather than leaving a partially-written Output_Set with no
  explanation. This is a CLI-local decision, not a requirement text quote, so it is called out
  here rather than attributed to a requirement number.
- **`BANNED_TERMS` import**: `packages/core/src/report/statement.ts` exports `BANNED_TERMS` but
  `packages/core/src/index.ts` does not currently re-export it. This design adds `BANNED_TERMS`
  to core's public export surface (one new named export, additive, no existing export changed)
  so `messages.test.ts` can import it from `@exhumed/core` instead of duplicating the list —
  duplicating it would risk the two lists drifting, which is exactly the failure mode R5.6
  exists to prevent. This is the only change this spec makes to `packages/core`.

## Testing Strategy

**Dual approach.** Property tests (above) cover the thirteen universal properties; unit/example
tests cover the branches the prework analysis classified as `EXAMPLE`: exact positional-argument
counts, specific filesystem error scenarios (missing file, directory given as a file, unreadable
sidecar), `--help`/`--version` output, the fixed `,`/`\r\n` separator choice, the static
import/dependency checks, and the banned-terms/exclamation-mark/emoji scan of the CLI's own
fixed strings. Both are necessary: property tests catch logic bugs across a wide input space
that a handful of examples would miss (quoting edge cases, byte-value edge cases, path-naming
edge cases); unit tests pin down the small number of real-world, low-cardinality scenarios
(a file that doesn't exist, a flag that wasn't recognized) where generating 100 variations adds
no value over 2-3 concrete cases.

**Library and configuration.** `fast-check` with `vitest`, matching `packages/core`. Every
property test runs a minimum of 100 iterations (fast-check's default `numRuns` is 100, so no
test needs an explicit override unless a property's generator is unusually expensive). Each
property test is tagged immediately above the test:

```
// Feature: cli, Property N: <title>
```

**Generators.** `packages/cli/test/arbitraries.ts` holds test-only generators composed from
`fast-check` primitives (`fc.record`, `fc.array`, `fc.oneof`, `fc.string`, `fc.uint8Array`):
`arbDbfValue` (the five `DbfValue` variants, with dedicated sub-generators for hostile strings
containing `,`/`"`/`\r`/`\n` and for byte arrays covering every value 0-255), `arbDbfTable`
(arbitrary columns and rows built from `arbDbfValue`), `arbExhumationStub` (a lightweight
`Exhumation`-shaped value for the orchestration property, not a full parsed table, since
`writeOutputSet`'s branching only depends on `ok` and `report.summary.warningCount`),
`arbReport` (a `Report`-shaped value for the JSON round-trip property — reuses
`@exhumed/core`'s own existing report arbitraries from
`packages/core/test/report/arbitraries.ts` where available, rather than duplicating them),
`arbSafeFileNameSegment` (for path-naming and overwrite-protection properties, restricted to
characters valid in a file name on the test runner's filesystem), and `arbRunOutcomeInput` (the
`resolveOutcome` input union). Properties that need real files (Property 1, Property 10,
Property 11) write into a fresh `node:fs` `mkdtempSync` temp directory per test run and clean it
up in an `afterEach`, following `testing.md`'s preference for a real environment over a mock
where the cost is low. Properties that do not need real I/O (Properties 2-9, 12, 13) stay
in-memory, using `FsAccess` test doubles only where `writeOutputSet` itself is under test without
needing real disk timing.

**Unit test balance.** Kept deliberately small, per `testing.md` and the workflow's "avoid
writing too many unit tests" guidance: one or two examples per `EXAMPLE`-classified criterion
from the prework analysis, not a combinatorial sweep — the property tests already own the wide
input space.
