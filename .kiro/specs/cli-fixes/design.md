# Design Document

## Overview

Two changes inside `packages/cli`. Language: TypeScript (strict). No change to `packages/core`, `packages/mcp` or `packages/web`.

1. `messages.ts` gains an internal path formatter. Both summary-line builders use it, and `formatUsageError` and the Memo_Note emitter in `cli.ts` apply `escapeControlAndSurrogates` from `@exhumed/core`.
2. `locate.ts` is split into `readTarget` and `locateMemo`. `locateInputs` remains as a wrapper over both. `cli.ts` calls the parts, so the target is read once.

## Architecture

```mermaid
flowchart LR
  cli[cli.ts runUnguarded] --> rt[readTarget]
  rt --> cls{classifyInput}
  cls -- ACCESS --> acc[runAccess]
  cls -- other --> lm[locateMemo]
  lm --> dbf[exhumeDbf, write]
  acc --> sl[formatAccessSummaryLine]
  dbf --> sl2[formatSummaryLine]
  sl --> fp[formatPathToken]
  sl2 --> fp
  fp --> esc[core escapeControlAndSurrogates]
```

Core stays free of CLI concerns. The CLI imports core's existing export, so CLI, web and text reports escape identically.

## Components and Interfaces

### Fix 1: path formatting (`packages/cli/src/messages.ts`)

Escaping with the Escaper alone does not give an unambiguous line, for two reasons found in `packages/core/src/report/escape.ts`:

- The Escaper does not touch the comma, so a path containing `, ` reads as two paths.
- The Escaper does not touch the backslash, so a real path containing the text `\u{0A}` reads the same as a path containing a newline.

Decision: quote only when needed, CSV style, and leave ordinary paths alone.

```ts
// internal to messages.ts
function formatPathToken(path: string): string {
  const escaped = escapeControlAndSurrogates(path);
  const needsQuote =
    path === '' || path.startsWith('"') || path.includes(', ') || escaped !== path;
  if (!needsQuote) return path;
  // Backslash is doubled before escaping so that a literal `\u{0A}` stays distinguishable
  // from an escaped newline. Escaping adds no double quote, so doubling quotes afterwards is safe.
  const body = escapeControlAndSurrogates(path.replace(/\\/gu, '\\\\')).replace(/"/gu, '""');
  return `"${body}"`;
}
```

Rules:

- Ordinary_Path: printed verbatim. Backslashes in Windows paths stay single, so ordinary output is byte-identical.
- Quoted_Token: `"` + body + `"`. In the body, `\\` stands for a backslash, `""` for a double quote, `\u{XX}` or `\u{XXXX}` for a control character or lone surrogate, and every other character is itself.
- Both builders call `formatPathToken` for each printed path and join with `, ` as before. The Access omitted-paths clause is unchanged.

Inverse (test-only, `packages/cli/test/`): split the path list from the line, then read tokens left to right. A token that starts with `"` ends at the first `"` that is not followed by another `"`, and must be followed by `, ` or the end. Any other token ends at the next `, `. Unquoted tokens never contain `, ` and never start with `"`, so the split is unique. The Access line has the fixed head `<phrase>. Tables recovered: N. Files written: M. ` and an optional tail matching `. K further path(s) omitted.` at the end of the line. The inverse removes that tail before splitting.

Known residual case: a DBF line for an empty path list reads `Files written: none.`. Written paths always end in an extension, so a path named `none.` cannot be produced by the CLI. The round-trip test uses non-empty lists.

### Usage and error messages that interpolate paths

| Site | Interpolated text | Same problem |
| --- | --- | --- |
| `locate.ts` `locateInputs` reason | `targetFile`, Node error text (which contains the path) | Yes |
| `locate.ts` Memo_Note, ambiguity | `stem`, `allMatches`, `matched` (directory entry names) | Yes |
| `locate.ts` Memo_Note, unreadable | `memoPath`, Node error text | Yes |
| `write.ts` reasons (create directory, file exists, write failure) | `outDir`, `path`, `step.path`, Node error text | Yes |
| `access-write.ts` reason | `file.name` | Yes, if the name holds control characters |
| `cli.ts` internal failure | exception message | Yes, rarely |

All reasons reach the user through `formatUsageError`, and all notes through `io.stderr` in `cli.ts`. Decision: escape at those two boundaries, not at each interpolation site. This also covers Node error text that embeds a path.

- `formatUsageError(expected, found)` applies `escapeControlAndSurrogates` to `expected` and `found` before `stripTerminalPunctuation`. The template's own `\n` before `Run with --help for usage.` is added after escaping and stays.
- `cli.ts` applies the same function to each note: `io.stderr(`${escapeControlAndSurrogates(note)}\n`)`.
- Paths passed to FsAccess are never altered. Only display text is escaped.
- No quoting here. A message holds one path at a known position, so escaping suffices.

Fixed message text is printable ASCII, so messages for ordinary paths are byte-identical.

### Fix 2: single read (`packages/cli/src/locate.ts`, `cli.ts`)

Options considered:

| Option | Result |
| --- | --- |
| `locateInputs` accepts pre-read bytes | Changes a public signature and mixes two jobs in one function |
| Split into `readTarget` and `locateMemo`, keep `locateInputs` as wrapper | Smallest change that leaves existing tests and callers untouched |

Decision: split.

```ts
export type ReadTargetOutcome =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; reason: string };

export function readTarget(targetFile: string, fsAccess: FsAccess): ReadTargetOutcome;
// reason text is the current text: `Expected a readable file at ${targetFile}; found: ${error}.`

export function locateMemo(
  targetFile: string,
  dbfBytes: Uint8Array,
  fsAccess: FsAccess,
): LocateResult;
// the current body of locateInputs after the first read, unchanged

export function locateInputs(targetFile: string, fsAccess: FsAccess, skipMemo = false): LocateOutcome;
// readTarget, then skipMemo ? no memo : locateMemo
```

`runUnguarded` becomes: `readTarget` once. On failure, `usageError` as now. If `classifyInput(bytes) === 'ACCESS'` and dispatch returns Access, call `runAccess`. Otherwise call `locateMemo(targetFile, bytes, fsAccess)`, emit its notes, and continue as now. Access input never reaches `locateMemo`, so no directory or sidecar lookup happens for it.

Error handling: the unreadable-target message and exit code are unchanged because `readTarget` carries the same text through the same `formatUsageError` call.

## Data Models

No new persisted data. New internal types: `ReadTargetOutcome` as above. `LocateResult` and `LocateOutcome` are unchanged.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Summary line is one printable line

For any non-empty list of paths drawn from a generator that mixes control characters, CR and LF, lone surrogates, commas, `, `, double quotes, backslashes and unicode, and for any outcome and table count, the DBF Summary_Line and the Access Summary_Line contain no character in U+0000 to U+001F or U+007F to U+009F and no unpaired surrogate.

**Validates: Requirements 1.1, 1.2**

### Property 2: Path round trip

For any non-empty list of paths from the same generator, parsing the DBF Summary_Line with the test inverse returns exactly the input list, and parsing the Access Summary_Line returns exactly the first 10 paths of the input list in order, with the omitted count equal to the remainder.

**Validates: Requirements 1.4, 1.5, 1.6, 1.7, 1.8, 1.11**

### Property 3: Ordinary paths are unchanged

For any list of Ordinary_Paths, the DBF Summary_Line equals the previous format `<phrase>. Files written: <paths joined by ", ">` and the Access Summary_Line equals the previous format, computed in the test from literals.

**Validates: Requirements 1.3, 1.9, 1.10**

### Property 4: Usage error framing and escaping

For any expected text and found text of arbitrary Unicode, `formatUsageError` returns exactly two lines, the second being `Run with --help for usage.`, and the first holds no control character. For any printable ASCII input, the output equals the previous template result.

**Validates: Requirements 2.1, 2.3**

## Error Handling

- Formatting functions never throw. They take strings only.
- `readTarget` returns a reason instead of throwing, as `locateInputs` does now.
- Unknown or hostile characters are escaped, never dropped. The line states what was found.

## Testing Strategy

Property tests first, with `fast-check` and `vitest`, minimum 100 runs each (`numRuns: 100` or the default of 100 or more).

- New file `packages/cli/test/summary-path-escaping.property.test.ts`: Properties 1 to 3. The inverse parser lives in the same file. Generators compose `fc.string`, `fc.constantFrom` of control, CR/LF, surrogate and separator fragments, and `fc.string({ unit: 'binary' })` for lone surrogates, joined with `fc.array` so shrinking works.
- New file `packages/cli/test/usage-error-escaping.property.test.ts`: Property 4.
- Example tests: a note with a newline in a sidecar entry name stays one line (Requirement 2.2); `FsAccess` receives the raw path (2.5).
- New file `packages/cli/test/single-read.test.ts`: a counting wrapper over an in-memory `FsAccess`. It asserts one `readFile` call for the target for a DBF and for an Access sample, no `readDir` and no sidecar read for Access, and the same notes and outputs as an unwrapped run. Memo lookup behaviour itself is covered by the existing `locate-sidecar.test.ts`, `locate-failures.test.ts`, `locate.property.test.ts`, `locate-bytes.property.test.ts` and `cli-access.test.ts`. These stay unchanged.
- Regression: `output-set-parity.samples.test.ts`, `access-summary-line.property.test.ts`, `usage-error-framing.test.ts`, `messages.property.test.ts` and `messages.banned.test.ts` must pass with unchanged assertions.
- Static tests in `packages/cli/test/static/` must still pass. The only new import is a value already exported by `@exhumed/core`.
