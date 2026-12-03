# Design Document

## Overview

Language: TypeScript, `strict: true`, as in the rest of `packages/core`. All changes are in `packages/core` and in the verification-report spec text.

The change adds one diagnostic code. It has three parts:

1. `checkRemainder` in `src/dbf/layout.ts` returns `DBF_EOF_MARKER_MISSING` when the input ends exactly at Record_End.
2. The code is registered in `src/codes.ts` and explained in `src/report/explanations.ts`.
3. Tests, generators, and Golden_Files are brought in line with the new warning.

The amendment of verification-report requirement 10.5 and of its design repeats is already written. `src/report/build.ts` already writes `-1` for a non-finite offset (line 174), and this change does not edit that file. This spec pins the behavior with tests that already exist, and adds one explicit example if none names the case.

## Existing state that constrains the design

- `checkRemainder` computes `p = headerLength + recordCount * recordLength` and `r = src.length - p`. For `r <= 0` it returns `[]`. For `r > 0` it reads the byte at `p`. A `0x1A` there is the marker, and `r > 1` yields `DBF_TRAILING_BYTES`. Any other byte yields `DBF_RECORD_TRUNCATED`.
- No existing code reports a missing marker. `DBF_TRAILING_BYTES` and `DBF_RECORD_TRUNCATED` apply only when bytes remain. The new code is therefore required.
- `checkRemainder` returns `[]` when `computed.headerTruncated` is true. That guard stays, which satisfies requirement 1.8.
- The Test_Writer writes the marker when `spec.eofMarker` is true (`test/writer/model.ts`). The generator in `test/arbitraries.ts` currently picks `eofMarker` with `fc.boolean()` and forces `false` when there are no columns, because a marker in a file with no columns would parse as a one-byte record (dbf-parser R6.3).
- `test/properties/remainder.test.ts` builds files without a marker on purpose. Its `none` tail case asserts that no remainder diagnostic is raised. That assertion contradicts the new rule and changes.
- `test/report/truncation.property.test.ts` excludes the marker-only cut from the "at least one diagnostic" assertion. That exclusion is removed.

## Architecture

```mermaid
flowchart LR
  A[parseDbf] --> B[reconcile]
  B --> C[checkRemainder]
  C -->|r = 0| D[DBF_EOF_MARKER_MISSING]
  C -->|0x1A at p| E[none or DBF_TRAILING_BYTES]
  C -->|other byte at p| F[DBF_RECORD_TRUNCATED]
  D --> G[Report diagnostics]
  G --> H[diagnosticSummary with explanation]
```

## Components and interfaces

### `src/codes.ts`

Add, next to the other `R6.8` entries:

```ts
DBF_EOF_MARKER_MISSING: { severity: 'warning', buffer: 'dbf', requirement: 'R6.8' },
```

The `requirement` string follows the existing convention of naming the dbf-parser requirement. The existing dbf-parser R6.8 and R7.2 text says that no diagnostic is raised when `r` is 0 or when no `0x1A` is present. Those two sentences are superseded by this spec, and the dbf-parser spec text should be amended in a follow-up.

### `src/dbf/layout.ts`

`checkRemainder` changes at one branch. The doc comment is updated to state the new rule.

```ts
export function checkRemainder(src: Source, computed: ComputedLayout): Diagnostic[] {
  if (computed.headerTruncated) return [];
  const p = computed.headerLength + computed.recordCount * computed.recordLength;
  const r = src.length - p;
  if (r <= 0) {
    return [
      makeDiag(src, 'DBF_EOF_MARKER_MISSING', p, 'the EOF marker 0x1A at the end of the records', 'the input ends at this offset'),
    ];
  }
  // unchanged below
}
```

Notes:

- `p` equals `src.length` here, because the record count is derived from the buffer. `r < 0` cannot occur when the header fits. The branch uses `r <= 0` to keep the existing guard shape.
- `makeDiag` already fills `message`, and the offset is absolute because `p` is measured from the start of the input. The exact `expected` and `found` strings are fixed by the implementer in the style of neighboring diagnostics, and tests assert on `code` and `offset` and on non-empty `expected` and `found`, never on `message`.
- The code is emitted only when `r <= 0`. A partial final record (`DBF_RECORD_TRUNCATED`) is not reported a second time as a missing marker, because the partial record already states that the file ends early.
- A file with no columns cannot carry a marker (dbf-parser R6.3). It receives the warning when it ends at Record_End. This matches the warning for any file that lacks the marker, and `DBF_NO_FIELDS` still reports the real defect.

### `src/report/explanations.ts`

Add an entry in the `DBF_TRAILING_BYTES` neighborhood. The record type is `Record<DiagnosticCode, Explanation>`, so omitting it fails compilation.

```ts
DBF_EOF_MARKER_MISSING: {
  meaning: 'The file ends right after the last record. The end-of-file marker that normally follows the last record is absent.',
  effect: 'All complete records were returned and are kept with this warning. The file may have been cut short after its last record.',
  action: 'Compare the row count with another source, such as a printout or an earlier copy. If the counts differ, obtain a complete copy of the file and run the conversion again.',
},
```

The wording follows the product tone: it states what was found and does not claim that the conversion is correct.

### Test writer and generators

- `test/arbitraries.ts`: the default for `eofMarker` becomes `true` for files with at least one column. The option `eofMarker: false` stays available. The line `eofMarker: base.eofMarker && columns.length > 0` stays.
- `expected.warningCodes` is computed as the existing `DBF_NO_FIELDS` entry for a file with no columns, plus `DBF_EOF_MARKER_MISSING` when the spec has no marker. The order must equal the order in which the Parser emits them. The implementer confirms the order by running the parser, and the round-trip property compares the arrays.
- `test/arbitraries.test.ts`: the coverage assertion `files.some(columns.length > 0 && !eofMarker)` is replaced by a check that uses the explicit option, and a new assertion states that the default arbitrary writes the marker for every file with columns.
- `test/writer/specs.ts` already sets `eofMarker: true`.

### Golden files

`test/golden/inputs.ts` builds fixed inputs. A golden input that ends at Record_End without a `0x1A` gains the warning in its `.json`, its `.report.txt`, and its summary counts. The implementer reviews each input, runs `npm run golden:update` in `packages/core`, and reads the diff of every golden file. Every changed line must follow from the new warning (requirement 4.6). A golden input that should model a complete file gets the `0x1A` appended in `inputs.ts` instead of a changed golden, and the intent of each such edit is stated in a comment.

## Data models

No type changes. `Diagnostic` keeps its five fields. `DiagnosticCode` gains one member through `CODES`.

## Error handling

- The new branch calls `makeDiag` only. No `throw`, no `Buffer`, no `node:*`.
- `offset` equals `src.length` at most, so `DIAGNOSTIC_OFFSETS_WITHIN_BUFFER` passes (offset within `[0, length]`).
- In the Report, a `dbf` buffer diagnostic with offset at the end of the returned rows gets `record: null`, because the offset is not before `headerLength + rows * recordLength`.
- A non-finite offset in any diagnostic is written as `-1` by `build.ts`, and the offset check fails on the original value (requirements 5.5 and 5.6).

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: A removed marker is reported at its offset

For any valid file written with an EOF_Marker and at least one column, parsing the file with its last byte removed returns `ok: true`, exactly one `DBF_EOF_MARKER_MISSING` warning with `offset` equal to the file length minus 1 and non-empty `expected` and `found`, and rows equal to the rows of the full parse. Parsing the full file returns no `DBF_EOF_MARKER_MISSING` warning.

**Validates: Requirements 1.2, 1.3, 1.4, 1.5, 1.6, 1.9, 3.2, 3.4**

### Property 2: Remainder classification is exclusive

For any valid file written without an EOF_Marker and at least one column, and any tail appended to it, the parser returns: for an empty tail, exactly one `DBF_EOF_MARKER_MISSING` at Record_End and no other remainder diagnostic; for a tail that is the marker plus zero junk bytes, no remainder diagnostic; for a tail that is the marker plus one or more junk bytes, only `DBF_TRAILING_BYTES`; for a partial record whose first byte is not `0x1A`, only `DBF_RECORD_TRUNCATED`. In every case the rows equal the rows of the file without the tail.

**Validates: Requirements 1.2, 1.6, 1.7, 1.10, 3.3**

### Property 3: Every cut that removes trailing bytes is reported

For any valid file written with an EOF_Marker and any cut point `n` with `0 <= n < length`, `exhumeDbf` on the first `n` bytes returns a Report with at least one Diagnostic, including `n = length - 1`. For every such cut, every diagnostic offset in the table file lies within `[0, n]`, and the byte-level parse never returns `DBF_EOF_MARKER_MISSING` for a cut where the header does not fit.

**Validates: Requirements 1.8, 3.1**

### Property 4: Round trip carries the expected warning codes

For any generated valid file, the warning codes of the parse equal `expected.warningCodes`, which contains `DBF_EOF_MARKER_MISSING` exactly when the generated file has no marker, and `DBF_NO_FIELDS` exactly when it has no columns. The parsed table equals the expected table.

**Validates: Requirements 4.1, 4.2, 4.3, 4.4**

### Property 5: Offset wording matches the builder

For any list of diagnostics, each Report diagnostic entry has `offset` equal to the input offset when the input offset is finite, and `-1` otherwise. For any list containing a non-finite offset, the check `DIAGNOSTIC_OFFSETS_WITHIN_BUFFER` has the outcome `failed`.

**Validates: Requirements 5.5, 5.6**

## Testing Strategy

Property tests use `fast-check` with `vitest`, at least 100 runs each, and each carries the tag `Feature: eof-marker-and-offset-wording, Property N: <title>`. Assertions use `Diagnostic.code`, `offset`, `expected`, and `found`, never `message`. The core tests import no `Buffer` and no `node:*`.

| Test | File | Notes |
| --- | --- | --- |
| Property 1 | new `test/properties/eof-marker.test.ts` | Written first. It fails against the current parser, which is the failing test that starts the bug fix. |
| Property 2 | `test/properties/remainder.test.ts` | The `none` case changes to require `DBF_EOF_MARKER_MISSING` at Record_End. The partial and marker cases add an absence assertion. `REMAINDER_CODES` gains the new code. |
| Property 3 | `test/report/truncation.property.test.ts` | The `eofBytes` exclusion is removed, so the condition is `cut < file.dbf.length`. The property is not weakened. |
| Property 4 | `test/properties/roundtrip.test.ts`, `test/arbitraries.test.ts` | `MISMATCH_CODES` does not list the new code, because a file without a marker is a legitimate generator option. |
| Property 5 | existing `test/report/diagnostics.property.test.ts` and `test/report/checks.property.test.ts` | Already cover finite and non-finite offsets. No new test is required. |
| Code trigger | `test/codes/dbf-structure.test.ts` | One `covers('DBF_EOF_MARKER_MISSING', ...)` example, and the `test/codes.test.ts` coverage test continues to require a trigger for every code. |
| Quirk example | `test/quirks/eof-marker-removed.test.ts` | Example named after the quirk: a file whose only defect is a removed trailing `0x1A`. |
| Unit | `test/dbf/layout.test.ts` | `checkRemainder` examples: `r = 0`, header truncated, and the existing cases. |
| Report | `test/report/` | One example that a Report with the code has a `diagnosticSummary` entry with the registered explanation. |
| Goldens | `test/golden/` | Updated deliberately and reviewed line by line. Run under Node, edge, and browser. |

Corpus: if a failing seed appears while the properties are written, commit it under `test/corpus/` as a synthetic regression case.
