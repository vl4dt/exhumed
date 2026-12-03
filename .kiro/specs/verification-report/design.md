# Verification report: design

Source of truth: `requirements.md` (R1-R17, Interface, Assumptions 1-5). Constraints:
`.kiro/steering/` (`tech.md`, `testing.md`, `format-archaeology.md`, `product.md`). Builds on
`.kiro/specs/dbf-parser/` (`parseDbf`, `DbfTable`, `Diagnostic`, `ParseResult`, `CODES`).

## Overview

This feature adds three pure functions and one entry point to `packages/core`, and amends the
package root export surface:

- `buildReport(result, input)` turns a `ParseResult<DbfTable>` into a `Report`.
- `renderReportText(report, options?)` turns a `Report` into plain text.
- `exhumeDbf(bytes, memo?)` parses, hashes, and reports in one call, returning `Exhumation`.
- The package root stops exporting any function whose return type contains `DbfTable` without a
  `Report` (Assumption 2). `parseDbf` is no longer at the root; it stays reachable from core's
  own tests through a relative import.

Goals, each tied to requirements:

| Goal | Requirements |
|---|---|
| Never ship a code path that returns a table without a report. | R13.7, R13.8, Assumption 2 |
| A report for every input, including unreadable ones. | R1.1-R1.6, R16.1 |
| Numbers in the report agree with the table arithmetically. | R4, R6, R17 |
| Any single value change is detectable. | R7.11-R7.13 |
| The hash runs unchanged in any runtime, with no dependency. | R8 |
| Every diagnostic is explained in plain words. | R11 |
| The report never claims the conversion is correct. | R12 |
| The schema has no DBF-only field at its top level, for Access later. | R15 |

Non-goals: CLI, MCP, web surfaces; CSV/JSON export of the table; Access parsing; per-column
diagnostic attribution; cryptographic signing; throughput targets (see `requirements.md`
"Non-goals" in Interface section context, restated at the end of this document).

## Architecture

### Module layout

```
packages/core/src/
  index.ts                  public API: exhumeDbf, buildReport, renderReportText, types.
                             parseDbf is NOT exported from here (Assumption 2).
  result.ts                 unchanged: ParseResult<T>, Diagnostic
  codes.ts                  unchanged: CODES, DiagnosticCode, severityOf
  dbf/...                   unchanged (dbf-parser spec)
  memo/...                  unchanged (dbf-parser spec)
  hash/
    sha256.ts               Sha256 incremental hasher, sha256Hex(bytes) convenience wrapper
  report/
    types.ts                Report, Exhumation, ReportInput, and all nested field types
    statement.ts             the Statement constant, Banned_Terms list
    canonical.ts             Canonical_Encoding writer: encodeNull/Bool/Number/String/Bytes,
                             encodeColumnHeader, encodeDeletionHeader
    checksum.ts              columnChecksum(normalizedType, values), deletionFlagsChecksum(rows)
    generic-table.ts         GenericColumn, GenericTable: the format-neutral shape the builder
                             consumes (R15.4). dbfAdapter.ts maps DbfTable -> GenericTable.
    loss.ts                  LOSS_REASONS registry, computeLossReasons(column, values, hasMemo)
    explanations.ts         Explanation_Registry: Record<DiagnosticCode, Explanation>, typed so
                             a new CODES key without an entry fails to compile
    checks.ts                the eight named Checks (Requirement 9), each a pure function
    build.ts                 buildReport(result, input): assembles every section in order
    render.ts                renderReportText(report, options?)
    escape.ts                escapeControlAndSurrogates(text): the Requirement 14.9 escaper
  exhume.ts                  exhumeDbf(bytes, memo?)
```

Dependency direction: `report/*` depends on `dbf/types.ts` (for `DbfTable`, `DbfColumn`,
`DbfValue`) and `codes.ts` only through the DBF adapter and the explanation registry. Every
other `report/*` module operates on the generic shapes in `generic-table.ts`, so the DBF adapter
is the only DBF-specific function in the report path (R15.4). `hash/sha256.ts` depends on
nothing. `exhume.ts` is the only module that calls both `parseDbf` and `buildReport`.

Nothing under `src/` imports `Buffer`, `TextEncoder`, `node:*`, or DOM globals (tech.md rule 2,
R1.8, R8.2). The SHA-256 implementation does its own UTF-8 encoding (section "Canonical
encoding") instead of using `TextEncoder`.

### Data flow

```mermaid
flowchart TD
    A["exhumeDbf(bytes, memo?)"] --> B["parseDbf(bytes, memo)"]
    A --> C["sha256Hex(bytes), sha256Hex(memo) if present"]
    B --> D["ReportInput: byteLengths + digests"]
    C --> D
    D --> E["buildReport(parseResult, input)"]
    B -. ok:false .-> F["outcome UNREADABLE, columns: [], error + warnings"]
    B -. ok:true .-> G["dbfAdapter: DbfTable -> GenericTable"]
    G --> H["per column: counts, lossReasons, checksum"]
    G --> I["row totals, deletionFlagsChecksum"]
    E --> J["checks.ts: 8 named Checks"]
    E --> K["diagnostics + diagnosticSummary (explanations.ts)"]
    H --> L["assemble Report (build.ts)"]
    I --> L
    J --> L
    K --> L
    F --> L
    E --> L
    L --> M["Exhumation { ok, table, report }"]
    L -.-> N["renderReportText(report)"]
```

`buildReport` never throws (R1.4, R1.6): its body is wrapped the same way `parseDbf`'s is, with
a top-level guard that converts a defect to a Report whose `outcome` is `UNREADABLE` and whose
single `Check` `REPORT_CONSTRUCTION` has outcome `failed` (R1.6). The guard is defense, not
control flow, exactly as `DBF_INTERNAL_ERROR` is in `parseDbf`.

## Components and Interfaces

All code is TypeScript `strict`. No `any`. Signatures below extend the normative `Interface`
section of `requirements.md`; nothing here contradicts it.

### Pure SHA-256 (`hash/sha256.ts`)

```ts
export interface Sha256 {
  update(chunk: Uint8Array): void;
  digestHex(): string; // 64 lowercase hex characters; may be called once
}
export function createSha256(): Sha256;
export function sha256Hex(bytes: Uint8Array): string; // createSha256().update(bytes).digestHex()
```

- FIPS 180-4, 32-bit words, implemented with `>>> 0` truncation after every addition (JS
  numbers, not `Uint32Array` state, since the per-round mixing is cheaper as plain numbers; the
  eight working variables and the message schedule use `number`, masked to 32 bits after each
  operation. No `BigInt`: 32-bit ops fit in `number` safely with explicit masking).
- `update` buffers any partial 64-byte block across calls in an internal `Uint8Array(64)`
  scratch buffer, processes full blocks immediately, and tracks the 64-bit bit-length counter as
  two 32-bit halves (`number`) to avoid `BigInt` and avoid floating-point loss up to the
  practical input sizes this product handles (R8.3, R8.5: chunking must not change the digest).
- `update` copies nothing it does not have to: a full-block chunk is read directly via a
  `DataView` over the caller's `Uint8Array` (using the same `byteOffset`/`byteLength`-correct
  construction as `bytes/source.ts` in the dbf-parser), so a caller's large column byte stream
  does not need to be materialized as one array before hashing (R8.3, "need not be held in
  memory in full" — the *canonical encoding* in this design is still built as one `Uint8Array`
  per column today, see "Open design questions" item 2, but the hasher itself has no such limit,
  which keeps the door open).
- `digestHex` pads per FIPS 180-4 (0x80, zero pad, 64-bit big-endian length), processes the
  final block(s), and formats the eight 32-bit words as 64 lowercase hex characters.
- `createSha256().update(bytes)` and `sha256Hex(bytes)` never mutate `bytes` (R8.6): the
  internal scratch buffer is a fresh allocation, and any full-block window is read, not copied,
  and never written.
- No `crypto` global, no `node:*`, no `Buffer`, no `TextEncoder` (R8.2). UTF-8 encoding needed by
  the canonical encoder (below) is hand-written in `canonical.ts`, not in the hasher.

### Canonical encoding (`report/canonical.ts`)

```ts
export function encodeColumnHeader(normalizedType: string, rowCount: number): Uint8Array;
export function encodeDeletionHeader(rowCount: number): Uint8Array;
export function encodeValue(value: DbfValue): Uint8Array; // null | boolean | number | string | Uint8Array
export const CANONICAL_ENCODING_NOTE: string; // single constant, reused in Report and renderer
```

- `encodeColumnHeader`: ASCII bytes of `` `exhumed.column.v1:${normalizedType}:${rowCount}\n` ``
  (R7.2).
- `encodeDeletionHeader`: ASCII bytes of `` `exhumed.deleted.v1:${rowCount}\n` `` (R4.5).
- `encodeValue` dispatch, each branch producing a fresh `Uint8Array`:
  - `null` -> `[0x00]` (R7.3).
  - `boolean` -> `[0x01, value ? 0x01 : 0x00]` (R7.4).
  - `number` -> `[0x02, ...8 bytes]`. The 8 bytes are `DataView.setFloat64(0, v, false)`
    (big-endian). Before writing: `v = v === 0 ? 0 : v` folds `-0` to `+0`; `Number.isNaN(v)` is
    written as the canonical quiet NaN `0x7FF8000000000000` instead of whatever bit pattern a
    NaN happened to carry (R7.5). A finite non-zero value needs no adjustment; `setFloat64`
    already gives IEEE 754 binary64.
  - `string` -> `[0x03, ...4-byte BE length, ...UTF-8 bytes]`. UTF-8 is hand-written here (no
    `TextEncoder`, tech.md rule 2): iterate UTF-16 code units, and for each one:
    - BMP code point `U+0000`-`U+D7FF` or `U+E000`-`U+FFFF`: standard 1-3 byte UTF-8.
    - A high surrogate (`U+D800`-`U+DBFF`) immediately followed by a low surrogate
      (`U+DC00`-`U+DFFF`): combine into the astral code point and emit standard 4-byte UTF-8,
      consuming both units.
    - An unpaired surrogate (either kind, alone): emit its **3-byte generalized UTF-8 form**
      (treat the lone surrogate's 16-bit value as if it were a BMP code point and apply the
      ordinary 3-byte UTF-8 pattern to it: `1110xxxx 10xxxxxx 10xxxxxx` over its 16 bits). This
      is CESU-8/WTF-8-style encoding, explicitly chosen over "replace with U+FFFD" so the
      checksum is sensitive to the exact surrogate value (R7.7). This function is never used to
      *display* text; `renderReportText`'s escaper (Requirement 14) is a different code path and
      still substitutes a human-readable escape there.
    - The 4-byte length prefix is the count of UTF-8 bytes produced, not the UTF-16 length
      (R7.6).
  - `Uint8Array` -> `[0x04, ...4-byte BE length, ...bytes]` (R7.8).
- Column name, source type, and the row's deletion flag never appear in any of the above
  (R7.9); the deletion flag has its own separate stream (`encodeDeletionHeader` + one byte per
  row, consumed only by `deletionFlagsChecksum`, never mixed into a column's stream).
- `CANONICAL_ENCODING_NOTE` is one short paragraph restating this section in prose. `build.ts`
  puts it in `checksum.encodingNote` on every column (R7.14) and `render.ts` imports the same
  constant, so the two surfaces cannot drift.

### Checksums (`report/checksum.ts`)

```ts
export function columnChecksum(normalizedType: string, values: readonly DbfValue[]): string;
export function deletionFlagsChecksum(deletedFlags: readonly boolean[]): string;
```

- `columnChecksum` feeds `createSha256()` the header (`encodeColumnHeader`) then each value's
  `encodeValue` output, in row order, and returns `digestHex()`. Zero rows: header only (R7.10).
- `deletionFlagsChecksum` feeds the deletion header then one byte per row (`0x01`/`0x00`, R4.5).
  Returns `null` when the format has no deletion concept (R4.9); DBF always supplies this today
  (Assumption 4), so the DBF adapter always calls this function with `table.rows`.
- Both functions are the only callers of `createSha256()` for report purposes; `exhume.ts`
  calls `sha256Hex` directly for the whole-file digests (R13.3), which is a different use of the
  same hasher.

Sensitivity (R7.11-R7.13) falls out of the encoding, not extra logic: every value tag-prefixes
its payload and every payload is length-prefixed or fixed-width, so the byte stream for a list
of values is a prefix-free (uniquely decodable) concatenation — two different value sequences of
the same length never produce the same byte stream, and SHA-256 is assumed collision-resistant
at application scale (same assumption the Assumption-1 rationale already makes).

### Generic table and the DBF adapter (`report/generic-table.ts`)

```ts
export interface GenericColumn {
  name: string;
  sourceType: string;
  normalizedType: string;
  length: number;
  decimals: number;
  values: readonly DbfValue[]; // one per returned row, aligned with GenericTable.deleted
}
export interface GenericTable {
  columns: readonly GenericColumn[];
  deleted: readonly boolean[]; // one per returned row; length equals every column's values.length
  declaredRowCount: number | null;
  computedRowCount: number | null;
  hasDeletionConcept: boolean; // Requirement 4.9 / 15.5 escape hatch
}
```

`report/dbf-adapter.ts`:

```ts
export function dbfTableToGeneric(table: DbfTable): GenericTable;
```

maps `table.columns[j].type` to a `normalizedType` string (`'string' | 'number' | 'float' | ...`
copied as-is, R15.3), copies `table.rows[i].deleted` into `deleted`, and transposes
`table.rows[i].values[j]` into `columns[j].values[i]`. `declaredRowCount` and
`computedRowCount` come from `table.header.declared.recordCount` /
`table.header.computed.recordCount`. `hasDeletionConcept` is always `true` for DBF.

Every function in `report/checks.ts`, `report/checksum.ts`, `report/loss.ts`, and the counting
logic in `build.ts` takes a `GenericTable` (or a single `GenericColumn`), never a `DbfTable`
directly (R15.4). `build.ts` calls `dbfTableToGeneric` exactly once, at the top, when
`result.ok` is `true`.

### Loss reasons (`report/loss.ts`)

```ts
export type LossReason =
  | 'UNINTERPRETED_BYTES'
  | 'POSSIBLE_NUMERIC_PRECISION_LOSS'
  | 'REPLACEMENT_CHARACTERS_PRESENT'
  | 'MEMO_RETURNED_AS_BYTES'
  | 'MEMO_NOT_PROVIDED';
export const LOSS_REASON_EXPLANATIONS: Readonly<Record<LossReason, string>>;
export interface LossAnalysis {
  reasons: LossReason[]; // in the fixed order below
  replacementCharacterValues: number;
}
export function computeLossReasons(
  column: GenericColumn,
  hasMemoInput: boolean,
): LossAnalysis;
```

Checks run in this fixed order (R5.8), matching the order criteria 3-7 introduce them:

1. `normalizedType === 'unknown'` -> `UNINTERPRETED_BYTES` (R5.3).
2. `sourceType` is `N` or `F` (the DBF adapter copies `sourceType` unchanged, so this check reads
   it directly) and `length - (decimals > 0 ? 1 : 0) > 15` -> `POSSIBLE_NUMERIC_PRECISION_LOSS`
   (R5.4).
3. `normalizedType` is `string` or `memo` and any value is a string containing `U+FFFD` ->
   `REPLACEMENT_CHARACTERS_PRESENT`, with `replacementCharacterValues` set to the count of such
   values (R5.5).
4. `normalizedType === 'memo'` and any value is a `Uint8Array` -> `MEMO_RETURNED_AS_BYTES`
   (R5.6).
5. `normalizedType === 'memo'` and `!hasMemoInput` -> `MEMO_NOT_PROVIDED` (R5.7).

`LOSS_REASON_EXPLANATIONS` is the "companion table" R5.10 requires; a fixed test
(`test/report/loss-reasons.test.ts`) asserts its key set equals the `LossReason` union (enforced
at compile time by `Record<LossReason, string>`, and at the value level by checking every entry
is non-empty).

### Explanation registry (`report/explanations.ts`)

```ts
export interface Explanation {
  meaning: string;
  effect: string;
  action: string;
}
export const EXPLANATIONS: Readonly<Record<DiagnosticCode, Explanation>>;
export const UNREGISTERED_EXPLANATION: Explanation; // fixed text for R11.7
export function explanationFor(code: string): Explanation;
```

`EXPLANATIONS` is typed as `Record<DiagnosticCode, Explanation>` (not `Partial<...>`), so adding
a key to `CODES` in `codes.ts` without a matching entry here is a compile error (R11.2) — this is
the same technique `codes.ts` itself uses for `CODES` (`as const satisfies`), applied one layer
up. `explanationFor` returns `EXPLANATIONS[code]` for a registered code and
`UNREGISTERED_EXPLANATION` otherwise (checked with `isDiagnosticCode` from `codes.ts`, R11.7).
Every string is written in the dry, archival tone (product.md), avoiding `Banned_Terms`,
exclamation marks, emoji, and any source identifier other than the code itself (R11.4). A fixed
test iterates `Object.values(EXPLANATIONS)` plus `UNREGISTERED_EXPLANATION` and asserts
non-empty strings and tone compliance (R11.3, R11.4); this is a scan over the static registry,
not a generated property (see Testing Strategy).

### Checks (`report/checks.ts`)

Each of the eight checks (R9.2-R9.8, plus the construction guard R1.6) is one pure function
returning `{ outcome: 'passed' | 'failed' | 'not_run'; detail: string }`, taking only the data it
needs rather than the whole `Report`, so each is independently testable:

```ts
export function checkRowsReturnedEqualsComputed(generic: GenericTable, returned: number):
  CheckResult;
export function checkRowsDeclaredEqualsComputed(generic: GenericTable): CheckResult;
export function checkEveryRowHasOneValuePerColumn(generic: GenericTable): CheckResult;
export function checkValuesMatchNormalizedType(generic: GenericTable): CheckResult;
export function checkDiagnosticOffsetsWithinBuffer(
  diagnostics: readonly Diagnostic[],
  bufferLengths: { dbf: number; memo: number | null },
): CheckResult;
export function checkDiagnosticCodesRegistered(diagnostics: readonly Diagnostic[]): CheckResult;
export function checkDeletedRowsRetained(rows: { deleted: number; live: number; returned: number }):
  CheckResult;
```

`checkDiagnosticOffsetsWithinBuffer` and `checkDiagnosticCodesRegistered` run for both `ok: true`
and `ok: false` (R9.6, R9.7, R9.9 exception clause); the other five are called by `build.ts` only
when `result.ok` is `true`, and `build.ts` fills in `{ outcome: 'not_run', detail: '...because
the file could not be read.' }` directly for `ok: false` (R9.9) without calling these functions
at all — `not_run` is a property of *when `build.ts` calls the function*, not something each
check function decides for itself. `checkValuesMatchNormalizedType` validates against the
permitted-JS-type table in `dbf-parser/requirements.md` section R4 (the normalized-type ->
JS-type mapping already fixed by that spec): `string`->`string`, every numeric-family type (
`number`, `float`, `integer`, `double`, `currency`)->`number`-or-`string` per that type's
documented value encoding, `boolean`->`boolean`, `date`/`datetime`->`string`, `memo`->`string`
or `Uint8Array`, `unknown`->`Uint8Array`, and any value may additionally be `null`.

### Report assembly (`report/build.ts`)

```ts
export interface ReportInput {
  dbfByteLength: number;
  memoByteLength?: number;
  dbfSha256?: string;
  memoSha256?: string;
}
export function buildReport(result: ParseResult<DbfTable>, input: ReportInput): Report;
```

Steps, in the field order of the `Report` interface (R2.4):

1. `schemaVersion: 1`, `statement: STATEMENT`.
2. `outcome`: `'RECOVERED'` if `result.ok`, else `'UNREADABLE'` (R1.1, R1.2).
3. `source`: `format: 'DBF'`; `inputs` from `ReportInput` (R3.2, R3.3); `version` and `codepage`
   populated from `result.value.header` when `result.ok`, else both `null` (R1.3); the
   `codepage.selection` partition and `version.note`/`codepage.note` rules are pure functions of
   the language driver byte and family (R3.4-R3.10), implemented as two small lookup functions
   `codepageSelectionFor(languageDriverByte)` and `isUnknownFamily(family)` colocated in
   `build.ts` since they are one-line each and used nowhere else.
4. `rows`: when `result.ok` is `false`, every field is `null` except `returned: 0` (R1.3).
   When `true`: `declared`/`computed` from the generic table; `returned` from
   `generic.deleted.length`; `deleted`/`live` counted from `generic.deleted`;
   `declaredMatchesComputed` from the equality; `deletionFlagsChecksum` from
   `checksum.ts` (or `null` per `hasDeletionConcept`, R4.9).
5. `columns`: `[]` when `result.ok` is `false` (R1.2). Otherwise one entry per
   `generic.columns[j]`: identity fields copied (R5.1); `valueCount`/`nullCount`/`emptyCount`/
   `presentCount` from a single pass over `column.values` (R6.1-R6.6: a value counts as empty
   when it is `""` or a zero-length `Uint8Array`, and as present whenever it is not `null`,
   which includes `0`, `false`, and `""`); `lossReasons`/`lossy`/`replacementCharacterValues`
   from `computeLossReasons`; `checksum` from `columnChecksum` plus the shared
   `CANONICAL_ENCODING_NOTE`.
6. `lossyColumnCount`: count of `columns` with `lossy: true` (R5.9).
7. `checks`: the eight entries in the fixed order of Requirement 9's list (the seven named
   checks plus — note `REPORT_CONSTRUCTION` is never in this list; it only appears when the
   top-level guard fires, replacing the whole report, see step 10).
8. `diagnosticSummary`: group `result`'s diagnostics (error then warnings, when `ok: false`; just
   warnings, when `ok: true` — this is the same list as step 9) by `code`, sort by code ascending
   ASCII, each entry's `count`/`severity`/explanation from `codes.ts` and `explanations.ts`
   (R10.8, R11.6, R11.7).
9. `diagnostics`: the full unfiltered, unordered-by-grouping list, in parse order (error first
   when `ok: false`, then warnings, R10.1, R10.2), each entry's `record` computed by the formula
   in R10.6 only for `buffer === 'dbf'` diagnostics on an `ok: true` result whose offset falls in
   the record region.
10. `summary`: counts derived from `checks` and `diagnostics` (R9.11).

The whole body of `buildReport` is one `try { ... } catch { ... }` (mirroring `parseDbf`'s
guard, R1.6): the catch branch returns a minimal Report with `outcome: 'UNREADABLE'`,
`columns: []`, `diagnostics` set to whatever `result` already carried (error + warnings, or just
warnings), and `checks: [{ id: 'REPORT_CONSTRUCTION', description: '...', outcome: 'failed',
detail: <defect message> }]` — every other field set to its `ok: false` default from step 3-4.
This path is not expected to be reached by any valid input; it exists because R1.5 and R1.6
require totality even against a defect in the builder itself, the same reasoning
`DBF_INTERNAL_ERROR` uses in the dbf-parser design.

`buildReport` reads only its two arguments, calls only the pure functions above, and does not
mutate `result` or `input` (R1.7): every array it produces is a fresh array built with `map`/
`filter`/manual push into a new array, never `result.value.rows` or `result.warnings` returned
by reference.

### Rendering (`report/render.ts`, `report/escape.ts`)

```ts
export interface RenderOptions { maxPerCode?: number; } // default 20
export function renderReportText(report: Report, options?: RenderOptions): string;
export function escapeControlAndSurrogates(text: string): string; // "\u{XX}" uppercase hex
```

`renderReportText` builds an array of lines and `join('\n')`s them at the end (LF only, R14.3).
Sections, in this fixed order (R14.2): statement+outcome, source, row counts, columns, checks,
diagnostic summary, diagnostics. When `report.outcome === 'UNREADABLE'`, the renderer writes the
outcome line and the error diagnostic's explanation (via `explanationFor`) immediately after the
statement line, before the source section (R14.10) — this is a special first paragraph, not a
reordering of the seven sections, which still follow afterward with whatever data they have
(e.g. an empty `columns` section renders as a one-line "no columns" statement).

Every string that originated in the input file (column `name`, diagnostic `message`, `expected`,
`found`) is passed through `escapeControlAndSurrogates` before being written (R14.9, R12.6).
Every string the renderer or builder authored itself (section headers, check descriptions,
explanations, the Statement) is never passed through the escaper, because it is written in
printable ASCII to begin with and is covered instead by the tone/Banned_Terms check (R14.13).

`escapeControlAndSurrogates` walks the string by UTF-16 code unit. For each unit:

- C0 control (`U+0000`-`U+001F`) including LF and DEL (`U+007F`), or C1 control
  (`U+0080`-`U+009F`): emit `` \u{XX} `` with `XX` the two-digit uppercase hex of the code point
  (R14.9).
- An unpaired surrogate (a high surrogate not immediately followed by a low surrogate, or a low
  surrogate not immediately preceded by one): emit `` \u{XXXX} `` with the 4-digit uppercase hex
  of that surrogate's 16-bit value (R14.9 "the same form" — four hex digits because a surrogate's
  value exceeds one byte, while a control byte's value fits in two hex digits).
- A valid surrogate pair, or any other code unit: copied through unchanged.

This is the one place in the whole feature that intentionally destroys the distinction the
canonical encoder (above) preserves — the encoder hashes the exact surrogate value, the renderer
makes it legible and safe to paste into a terminal or email. The two are independent; a reader
comparing rendered text to the JSON report is told exactly this in the per-code omission note
(R14.8) and nowhere does the design claim the rendered text round-trips to the Report.

Per-code diagnostic capping (R14.7, R14.8): group `report.diagnostics` by `code` in the order
they already appear; for each code's group, write up to `maxPerCode` entries (offset, `record`
when not `null`, escaped `expected`/`found`); if the group has more, write one line stating the
omitted count (`group.length - maxPerCode`) and that the JSON report lists all of them.

## Entry point (`src/exhume.ts`)

```ts
export type Exhumation =
  | { ok: true; table: DbfTable; report: Report }
  | { ok: false; table: null; report: Report };
export function exhumeDbf(bytes: Uint8Array, memo?: Uint8Array): Exhumation;
```

```ts
function exhumeDbf(bytes, memo) {
  const result = parseDbf(bytes, memo);           // relative import, not re-exported
  const input: ReportInput = {
    dbfByteLength: bytes.byteLength,
    dbfSha256: sha256Hex(bytes),
    ...(memo !== undefined && { memoByteLength: memo.byteLength, memoSha256: sha256Hex(memo) }),
  };
  const report = buildReport(result, input);
  return result.ok
    ? { ok: true, table: result.value, report }
    : { ok: false, table: null, report };
}
```

This function cannot throw beyond what `parseDbf` (already total) and `buildReport` (guarded,
above) can throw, i.e. it cannot throw (R13.6). `sha256Hex` never throws (it is pure arithmetic
over bytes already validated to be a `Uint8Array` by the type system). R13.10 and R13.11 are
definitional from this body: `exhumeDbf(bytes, memo).report` is exactly
`buildReport(parseDbf(bytes, memo), inputOf(bytes, memo))` by construction, and `table` is
exactly `result.value` when `ok`.

## Public export surface (`src/index.ts`)

```ts
export { exhumeDbf } from './exhume.js';
export { buildReport } from './report/build.js';
export { renderReportText } from './report/render.js';
export type { Report, ReportInput, Exhumation } from './report/types.js';
export type { DiagnosticCode } from './codes.js';
export type { Codepage, DbfColumn, DbfTable, DbfValue, Family } from './dbf/types.js';
export type { Diagnostic, ParseResult } from './result.js';
// parseDbf is intentionally NOT exported here (Assumption 2, R13.7).
```

`parseDbf` stays defined in `src/dbf-parse.ts` (moved from today's `src/index.ts`; see "Open
design questions" item 1 for the exact file-move mechanics) and is imported by core's own tests
and by `exhume.ts` through a relative path (`../dbf-parse.js` or similar), never through the
package's own name. A fixed test (`test/static/exports.test.ts`) imports the compiled package
root and asserts: `typeof exhumeDbf === 'function'`, `typeof buildReport === 'function'`,
`typeof renderReportText === 'function'`, and `'parseDbf' in moduleNamespace === false` (R13.7,
R13.8). Because `parseDbf`'s return type (`ParseResult<DbfTable>`) is the only type in the
package containing `DbfTable` without a `Report` alongside it, excluding that one function from
the root satisfies R13.7 for the whole current surface; a future function added to the root with
a similar shape would need the same review, which is a code-review rule, not a mechanism this
design can enforce by itself beyond the one static test naming `parseDbf` specifically.

R13.9 (sibling packages import only the root) has no sibling package yet (`cli`, `mcp`, `web` do
not exist in this repository today). The check is deferred to whichever spec creates the first
sibling package; this design does not add a lint rule with nothing to lint.

## Data Models

| Type | Module | Role |
|---|---|---|
| `Sha256` | `hash/sha256.ts` | Incremental FIPS 180-4 state |
| `GenericColumn`, `GenericTable` | `report/generic-table.ts` | Format-neutral input to every counting/checksum/check function (R15.4) |
| `LossReason`, `LossAnalysis` | `report/loss.ts` | The five stable loss identifiers and their per-column computation |
| `Explanation` | `report/explanations.ts` | `meaning`/`effect`/`action` for one `DiagnosticCode` |
| `CheckResult` | `report/checks.ts` | `{ outcome, detail }`, before it is given an `id`/`description` in `build.ts` |
| `ReportInput` | `report/types.ts` | Byte lengths and optional digests; the second argument to `buildReport` |
| `Report`, `Exhumation` | `report/types.ts` | Public shapes, exactly the normative `Interface` in `requirements.md` |

`Report` is the normative interface already given in `requirements.md`'s Interface section; this
design does not repeat its field list, only the modules that produce each part of it.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of
a system — essentially, a formal statement about what the system should do. Properties serve as
the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Generators reuse `packages/core/test/arbitraries.ts` (`arbValidFile`, `arbDamagedFile`,
`arbRandomBytes`, `arbHeaderPlusBody`, `arbHostileHeader`, `arbMemoDamage`, `arbPadding`) and the
test-only writer (`packages/core/test/writer/`) from the dbf-parser spec, plus new arbitraries
for `GenericTable`/`GenericColumn` (section "New generators" below) so loss-reason and
counting properties do not have to go through a full DBF byte encoding to exercise rare value
shapes like `Uint8Array` memo values or injected `U+FFFD`.

### Property 1: Outcome reflects parse result

For any `ParseResult<DbfTable>` (from `arbValidFile`, `arbDamagedFile`, or a parse of
`arbRandomBytes`/`arbHeaderPlusBody`/`arbHostileHeader`), `buildReport(result, input).outcome` is
`'RECOVERED'` when `result.ok` and `'UNREADABLE'` otherwise, is always one of exactly those two
values, and when `'UNREADABLE'`: `columns` is `[]`, `diagnostics` is the error diagnostic
followed by the warnings in order, and every field named in R1.3 is `null`/`0` as specified.

**Validates: Requirements 1.1, 1.2, 1.3, 12.3**

### Property 2: Determinism, purity, and non-mutation

For any `ParseResult` and `ReportInput`, calling `buildReport` twice with deep-equal (but not
reference-equal) arguments returns Reports whose `JSON.stringify` strings are identical, and the
arguments are deep-equal to a pre-call copy of themselves afterward. The same holds for
`renderReportText` called twice on the same Report, and for `exhumeDbf` called twice on deep-equal
`bytes`/`memo` (the two Reports are identical and the input byte arrays are unmodified).

**Validates: Requirements 1.4, 1.7, 2.5, 8.6, 14.11, 16.4**

### Property 3: JSON stability

For any Report produced by `buildReport`, `JSON.parse(JSON.stringify(report))` is deeply equal to
`report`, `schemaVersion` is the literal `1`, and no value anywhere in the structure is
`undefined`, `NaN`, `Infinity`, `-Infinity`, `BigInt`, `Uint8Array`, `Map`, `Set`, `Date`, or a
function (checked by a recursive walk that classifies every leaf).

**Validates: Requirements 2.1, 2.2, 2.3, 2.7**

### Property 4: Never throws, Report always produced

For any `Uint8Array` input and optional memo — including `arbRandomBytes`,
`arbHeaderPlusBody`, `arbHostileHeader`, `arbDamagedFile`, and the zero-length array — calling
`exhumeDbf(bytes, memo)` does not throw and returns an `Exhumation` with a `Report`. The same
holds for `buildReport` called directly on a `ParseResult` whose fields are deliberately made
mutually inconsistent (constructed in the test, not produced by the real parser): a `rows` array
whose length disagrees with a `columns` entry's declared count, or a `Diagnostic` with an
unregistered code or an out-of-range offset.

**Validates: Requirements 1.5, 13.5, 13.6, 16.1**

### Property 5: Entry-point coupling

For any `bytes` and optional `memo`, `exhumeDbf(bytes, memo).report` equals
`buildReport(parseDbf(bytes, memo), inputOf(bytes, memo))` (where the test's local `inputOf`
mirrors `exhume.ts`'s construction of `ReportInput`), and when `parseDbf(bytes, memo)` has
`ok: true`, `exhumeDbf(bytes, memo).table` deeply equals its `value`; when `ok: false`,
`exhumeDbf(bytes, memo).table` is `null`.

**Validates: Requirements 13.3, 13.4, 13.10, 13.11**

### Property 6: Row totals agree with the table

For any table from `arbValidFile` (and its damaged/truncated variants from `arbDamagedFile`,
restricted to those that still parse `ok: true`): `rows.returned` equals `table.rows.length`;
`rows.live` plus `rows.deleted` equals `rows.returned`; `rows.declared`/`rows.computed` equal
`table.header.declared/computed.recordCount`; `rows.declaredMatchesComputed` is the equality of
those two; and flipping any single row's `deleted` flag (constructed directly on a
`GenericTable`, not through the writer) changes `rows.deletionFlagsChecksum`. Every deleted row
is counted in `rows.returned`, in its columns' `valueCount`, and in its columns' checksums (no
row is ever excluded from a count or a checksum because it is marked deleted).

**Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 17.1, 17.2**

### Property 7: Column counts partition every value exactly once

For any `GenericColumn.values` list constructed directly (covering `null`, `0`, `false`, `""`,
a non-empty string, a zero-length `Uint8Array`, a non-empty `Uint8Array`, and — for `memo`
columns — strings containing `U+FFFD`): `valueCount` equals the list length;
`nullCount + presentCount` equals `valueCount`; `presentCount` counts `0`, `false`, and `""` as
present; `emptyCount` counts exactly the `""` and zero-length-`Uint8Array` values, and is
disjoint from `nullCount` (a value is never counted in both). Applied to a whole table from
`arbValidFile`: `columns.length` equals `table.columns.length` and every column's `valueCount`
equals `rows.returned`.

**Validates: Requirements 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 17.3**

### Property 8: Loss reasons trigger exactly on their stated condition, in fixed order

For any `GenericColumn` constructed to hit zero or more of the five conditions in combination
(unknown normalized type; `N`/`F` with `length - (decimals>0?1:0) > 15` at and around the 15/16
boundary; a string value containing `U+FFFD`; a memo column with a `Uint8Array` value; a memo
column with `hasMemoInput: false`): `lossReasons` contains exactly the reasons whose condition
holds, in the fixed order UNINTERPRETED_BYTES, POSSIBLE_NUMERIC_PRECISION_LOSS,
REPLACEMENT_CHARACTERS_PRESENT, MEMO_RETURNED_AS_BYTES, MEMO_NOT_PROVIDED; `lossy` is `true` iff
`lossReasons` is non-empty; `replacementCharacterValues` equals the exact count of values
containing `U+FFFD`; and `lossyColumnCount` over a whole report equals the count of columns with
`lossy: true`.

**Validates: Requirements 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9**

### Property 9: Column checksum sensitivity and independence

For any `GenericColumn` with at least one row, changing any single value to a different value —
including a change between `null`, `0`, `""`, and `false` — changes `columnChecksum`. For any
two columns with the same `normalizedType`, the same `values` (deep equal, in the same order),
and the same row count, but different `name`, `sourceType`, `length`, or `decimals`,
`columnChecksum` is identical. For any column with at least two rows whose values differ,
swapping those two rows' values changes `columnChecksum`.

**Validates: Requirements 7.1, 7.11, 7.12, 7.13**

### Property 10: SHA-256 is chunk-invariant, non-mutating, and matches a reference

For any `Uint8Array` (including the empty array and arrays well beyond one 64-byte block) and
any way of splitting it into consecutive chunks, feeding the whole array to `createSha256()` in
one `update` call produces the same `digestHex()` as feeding each chunk in sequence. For the
same arrays, `sha256Hex` run twice returns the same digest, and the input array is unchanged
afterward (compared against a pre-call copy). For every such array, `sha256Hex(bytes)` equals
`nodeCrypto.createHash('sha256').update(bytes).digest('hex')`, computed by a test-only module
that imports `node:crypto` (never imported by `src/`).

**Validates: Requirements 8.3, 8.5, 8.6, 8.7**

### Property 11: Checks reflect their stated condition, including constructed mismatches

For any `GenericTable` plus a `returned` row count and a diagnostics list — including cases
built to disagree (a `returned` different from the table's computed count; a `Diagnostic` with
an out-of-range offset or an unregistered code; a row whose deleted-plus-live does not sum to
returned) — each of the seven named checks (`ROWS_RETURNED_EQUALS_COMPUTED`,
`ROWS_DECLARED_EQUALS_COMPUTED`, `EVERY_ROW_HAS_ONE_VALUE_PER_COLUMN`,
`VALUES_MATCH_NORMALIZED_TYPE`, `DIAGNOSTIC_OFFSETS_WITHIN_BUFFER`,
`DIAGNOSTIC_CODES_REGISTERED`, `DELETED_ROWS_RETAINED`) has outcome `passed` exactly when its
condition holds and `failed` otherwise, with `detail` stating the expected and found values on
failure. For any `ParseResult` with `ok: false`, every check except the two diagnostic checks has
outcome `not_run` with a stated reason, while the two diagnostic checks still run.

**Validates: Requirements 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 9.8, 9.9, 9.10, 16.3**

### Property 12: Diagnostics and diagnosticSummary are a faithful, grouped view

For any `ParseResult`'s diagnostics (including unregistered codes and out-of-range offsets, from
`arbDamagedFile`/`arbHostileHeader`), `report.diagnostics` has exactly one entry per input
diagnostic, in the same order, with `code`/`message`/`expected`/`found` copied unchanged and
`offset` copied unchanged when finite (a non-finite offset, `NaN`, `Infinity`, or `-Infinity`, is
written as `-1` so the Report stays JSON-representable, R2.2, while
`DIAGNOSTIC_OFFSETS_WITHIN_BUFFER` evaluates the original value and fails on it), `severity` equal to `severityOf(code)`, `buffer` equal to `CODES[code].buffer` or
`'unknown'`, and `registered` equal to `isDiagnosticCode(code)`; a `dbf`-buffer diagnostic on an
`ok: true` result gets `record` equal to the R10.6 formula when its offset falls in the record
region and `null` otherwise. `diagnosticSummary` has exactly one entry per distinct code present,
sorted ascending by code, each `count` equal to the number of diagnostics with that code (summing
to `diagnostics.length`), and each entry's `meaning`/`effect`/`action` equal to the registered
explanation, or the fixed unregistered explanation when the code is not in `CODES`.

**Validates: Requirements 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9, 11.6, 11.7, 17.4, 17.5, 17.6**

### Property 13: Report carries no claim of correctness

For any `ParseResult` and `ReportInput`, with column names and diagnostic `message`/`expected`/
`found` drawn from a safe alphabet (so no copied-from-file string can coincidentally defeat the
scan), every string value in the Report that the builder itself authored — found by walking the
Report and excluding the known copied fields (column `name`; diagnostic `message`, `expected`,
`found`) — contains none of the `Banned_Terms`, no exclamation mark, and no emoji, except inside
`statement`, which equals the fixed Statement exactly.

**Validates: Requirements 9.12, 12.1, 12.4, 12.5**

### Property 14: Rendered text is ordered, complete, and capped

For any Report, `renderReportText` places the seven section markers in the fixed order (by
string-index comparison), and — when `outcome` is `'UNREADABLE'` — places the outcome and error
explanation immediately after the statement and before every other section. The rendered text
contains every `diagnostics[*].code`, every `checks[*].id`, and every `columns[*].checksum.value`
present in the Report (substring search). For any code with more than `maxPerCode` diagnostics,
exactly `maxPerCode` of that code's entries are distinguishably present (by their `offset`
values) and one line states the omitted count and that the JSON report lists all of them; a code
with `maxPerCode` or fewer entries has no omission line.

**Validates: Requirements 14.2, 14.4, 14.5, 14.6, 14.7, 14.8, 14.10, 14.12**

### Property 15: Rendering escapes hostile characters and stays within a safe character set

For any Report built with a column `name` or diagnostic `message`/`expected`/`found` containing
C0 controls (including LF and DEL), C1 controls, and unpaired surrogates (constructed directly,
not via the DBF writer, since the writer cannot produce most of these), the rendered text
contains the uppercase-hex escape form at each such position instead of the raw character, and
the full rendered text contains no C0 character other than LF and no C1 character anywhere
(including in the renderer's own fixed text). For Report strings drawn from a safe alphabet, the
rendered text outside the Statement contains no exclamation mark, no emoji, and no `Banned_Term`.
Calling `renderReportText` twice on the same Report returns identical strings (the same
determinism guarantee as Determinism, purity, and non-mutation, restated here for the renderer
layer; the same test function may assert it inline).

**Validates: Requirements 14.3, 14.9, 14.13, 14.14**

### Property 16: Truncation safety at the report layer

For any valid file `F` from `arbValidFile` and any cut point `n` in `[0, F.length]`: calling
`exhumeDbf` on `F.slice(0, n)` does not throw and returns a Report; for the rows the cut parse
returns (`rows.returned`), each such row's contribution to every column's `columnChecksum` is
identical to the same row's contribution in the full parse — checked indirectly by asserting
that a column's checksum computed over just the first `rows.returned` rows of the *full* parse's
values equals the cut report's checksum for that column, reusing `columnChecksum` as the test's
own oracle. Column identity fields (`name`, `sourceType`, `normalizedType`, `length`,
`decimals`) are unchanged between the cut and full reports for every column present in both.

**Validates: Requirements 16.2**

### Property 17: Round-trip fidelity against an independent count

For any `TableSpec` from the dbf-parser's test writer (`arbTable`/`arbValidFile`), the figures
the test computes directly from the `TableSpec` — without going through `buildReport` or
`dbfTableToGeneric` — for `rows.returned`, `rows.deleted`, and each column's `nullCount` and
`emptyCount` equal the corresponding fields in `buildReport(parseDbf(writeDbf(spec)), input)`.
This exercises `null` vs `0` vs `""` and the deleted flag end to end, from a `TableSpec` through
the real writer, the real parser, and the real report builder, against a count computed by a
separate code path in the test.

**Validates: Requirements 16.6**

## Property reflection

Before finalizing the list above, each prework-identified property was checked against the
others for redundancy:

- R2.4 (fixed key order) is not a separate property: it is implied by and checked through
  Property 2's `JSON.stringify` equality, which only holds if key order is also fixed.
- R2.6 (no timestamp/random id/etc.) is not a separate property: any such field would make
  Property 2's two-calls-are-identical check fail in practice (a timestamp differs between two
  calls made moments apart in a real test run), so Property 2 already polices this.
- R12.2 ("report names every check/lossy column/diagnostic") is not a separate property: it is
  fully implied by Properties 8, 11, and 12 each asserting the full, unfiltered presence of
  columns/checks/diagnostics.
- The "unchanged copy" half of R12.6 is folded into Property 12 (diagnostics copied unchanged,
  except a non-finite offset, which is written as `-1` per R10.5)
  and Property 6/8 (column `name` copied as an identity field); the "escaped by renderer" half
  is Property 15.
- R7.1 (checksum field format) has no independent property: it is asserted as part of Property 9
  (every checksum produced in that property is checked to be 64 lowercase hex characters as a
  precondition of the comparison).
- R13.1/R13.2 (signature and union shape) and R13.7-R13.9 (export-surface composition) are
  TypeScript-shape or static-scan concerns, listed under "Checks that are not properties" rather
  than duplicated as runtime properties.
- R4.9/R9.9's `not_run`-for-`ok:false` behavior appears once, in Property 11, rather than being
  split per check.

## New generators

Beyond the dbf-parser generators reused as-is, this feature adds, in
`packages/core/test/report/arbitraries.ts`:

| Arbitrary | Produces | Used by |
|---|---|---|
| `arbGenericValue(normalizedType)` | A `DbfValue` valid for a given normalized type, including `null`, `""`, zero-length `Uint8Array`, and — only for `string`/`memo` — a string containing `U+FFFD` at a random position | P7, P8 |
| `arbGenericColumn(opts)` | A `GenericColumn` with controllable `normalizedType`, `sourceType`, `length`/`decimals` (to hit the 15/16 boundary deliberately), and a `values` array from `arbGenericValue` | P7, P8, P9 |
| `arbGenericTable(opts)` | A `GenericTable` of several `arbGenericColumn`s sharing one row count, plus a `deleted` flag array | P6, P11 |
| `arbHostileDiagnostic` | A `Diagnostic` with either a registered code and an in-range offset, or an unregistered code, or an out-of-range offset, labeled so the test knows which case it is | P11, P12 |
| `arbSafeAlphabetString` | A string over a fixed ASCII-letters-and-spaces alphabet, for Properties 13 and 15's "safe alphabet" clauses | P13, P15 |
| `arbHostileText` | A string mixing C0 controls, C1 controls (as individual code units), lone high/low surrogates, and valid surrogate pairs | P15 |
| `arbInconsistentParseResult` | A `ParseResult<DbfTable>`-shaped value built directly (not via `writeDbf`) whose `rows`/`columns`/`header` counts deliberately disagree, for R1.5's "mutually inconsistent fields" clause | P4, P11 |

All are composed with `fc.record`, `fc.array`, `fc.oneof`, `fc.chain`, and `fc.map`, per
testing.md.

## Fixed Tests

Per testing.md, "Example tests cover known real-world quirks only, each named after the quirk,"
plus the structural completeness checks this feature's registries need (parallel to the
dbf-parser's `codes.test.ts`):

- **NIST SHA-256 known-answer vectors** (R8.4): the empty message, `"abc"`, the 448-bit message,
  and one million repetitions of `"a"`, each asserted against the published digest. Named
  `sha256-nist-empty`, `sha256-nist-abc`, `sha256-nist-448-bit`, `sha256-nist-million-a`.
- **One hand-computed canonical-encoding vector** (R7, R8.4 cross-reference in the Property-test
  derivation table of `requirements.md`): a three-row `number` column with values `[0, null,
  -0]` (which must encode identically to `[0, null, 0]`), checksum computed by hand from the
  byte rules in "Canonical encoding" and compared to the implementation's output.
- **Explanation registry completeness** (`test/report/explanations.test.ts`): `Object.keys`
  of `EXPLANATIONS` equals `Object.keys(CODES)` (not hard-coded to a count, per R11.8, mirroring
  the dbf-parser's `codes.test.ts` pattern); every entry's three strings are non-empty and pass
  the tone scan (R11.3, R11.4).
- **Loss-reason registry completeness** (`test/report/loss-reasons.test.ts`): the explanation
  table's keys equal the `LossReason` union members (R5.10).
- **Export surface** (`test/static/exports.test.ts`): the compiled root exports `exhumeDbf`,
  `buildReport`, `renderReportText`, and does not export `parseDbf` (R13.7, R13.8).
- **Zero-byte input** (R16.5): `exhumeDbf(new Uint8Array(0))` gives `outcome: 'UNREADABLE'` and a
  `diagnostics` entry with `code: 'DBF_HEADER_TRUNCATED'`.
- **Golden report text**: one small synthetic table (reusing a dbf-parser golden fixture, e.g.
  `ledger`), its full `renderReportText` output committed as text and compared byte-for-byte
  under Node, the edge-runtime project, and (when the browser target runs) a browser, mirroring
  the dbf-parser's `test/golden/golden.test.ts` mechanism and config (`vitest.config.ts`
  projects, `vitest.browser.config.ts`).

## Checks that are not properties

| Check | Mechanism |
|---|---|
| No `Buffer`, `TextEncoder`, `node:*`, DOM globals in `packages/core/src` | Same ESLint rules and `forbidden.test.ts` scan the dbf-parser spec already added, extended to cover `src/hash/` and `src/report/` (they already cover all of `packages/core/src`) |
| `dependencies` of `packages/core/package.json` stays empty | Same `deps.test.ts` as the dbf-parser spec; no change needed, this feature adds no runtime dependency |
| `EXPLANATIONS` has no missing key for a `CODES` key | Enforced at compile time by the `Record<DiagnosticCode, Explanation>` type (R11.2); the runtime completeness test above is the key-set-equality half (R11.8) |
| `exhumeDbf`/`buildReport`/`renderReportText` exported from root; `parseDbf` is not | `test/static/exports.test.ts`, a fixed test (R13.7, R13.8) |
| Sibling packages import the core root only | Deferred: no sibling package exists yet (R13.9); revisited when `cli`/`mcp`/`web` are created |
| `report/*` modules other than `dbf-adapter.ts` take only `GenericTable`/`GenericColumn` | Code review against the module layout in this document (R15.4); not independently runtime-checkable beyond the fact that the property tests above construct `GenericTable` values directly without going through a `DbfTable` |

## Error Handling

Two independent guard points, both following the same pattern `parseDbf` already uses:

1. **`buildReport`'s top-level guard** (R1.6): converts any defect during report assembly into
   a minimal `UNREADABLE` Report with one `REPORT_CONSTRUCTION` `failed` Check. This is the only
   way `buildReport` can produce a non-standard Check id; `REPORT_CONSTRUCTION` is not listed
   among the eight Requirement-9 checks and never appears except through this path. Property 4
   does not assert this code appears for any of its generated inputs — like `DBF_INTERNAL_ERROR`,
   it is not expected to be reached, and if a property test ever observes it, that is a bug in
   `buildReport`, not a feature of the generator, and gets a regression test the same way the
   dbf-parser's corpus does.
2. **`exhumeDbf` performs no additional guarding** beyond calling two already-total functions
   (`parseDbf`, `buildReport`) and a pure hasher; there is no third failure mode to guard.

No other function in this design can throw: every function described above is total over its
declared input type (arrays, strings, numbers, the `GenericTable`/`GenericColumn` shapes), with
no `JSON.parse`, no external I/O, no regular expression run against untrusted data without a
fixed, non-backtracking pattern (the UTF-8 and escaping walks in `canonical.ts`/`escape.ts` are
single-pass code-unit loops, not regular expressions).

## Testing Strategy

Framework: `vitest` with `fast-check`, per testing.md. Properties come before example tests.
Assertions on diagnostics and checks use `code`/`id`, never `message`/`description` text. Core
tests import no `Buffer` and no `node:*`, except the one test-only module in Property 10 that
imports `node:crypto` purely as an independent oracle (testing.md's "Rules" section permits this
for cross-checking, matching the dbf-parser's codepage-table cross-check precedent).

- **Property tests come first**, one `fast-check` property per numbered property above, at a
  minimum of 100 iterations (500 where the generator space is large, matching the dbf-parser's
  convention for its bounds-safety property).
- **Unit/example tests are limited to named quirks** and the registry-completeness/export-surface
  checks listed under "Fixed Tests", per testing.md.
- Every property test is tagged with a comment in the form
  `// Feature: verification-report, Property N: <title>`, immediately above the `it`/`describe`
  block, matching the format this workflow requires.
- Generators are composed arbitraries only (`fc.record`, `fc.array`, `fc.oneof`, `fc.chain`,
  `fc.map`), reusing `packages/core/test/arbitraries.ts` and the writer from the dbf-parser spec
  wherever the input is naturally DBF-shaped, and the new `report/arbitraries.ts` generators
  (above) wherever the input is more naturally expressed at the `GenericTable` layer.
- Any failing seed is committed to `packages/core/test/corpus/` as a small synthetic fixture,
  per testing.md; this feature does not expect to need new corpus entries beyond what the
  dbf-parser spec already committed, since it reuses those inputs, but the mechanism applies
  identically if one is found.

## Open design questions

1. **Moving `parseDbf` out of `src/index.ts`.** Assumption 2 requires `parseDbf` to no longer be
   at the package root. The design renames today's `src/index.ts` (which contains `parseDbf`'s
   body) to `src/dbf-parse.ts`, and writes a new `src/index.ts` with the export list in "Public
   export surface" above. This is a file move with import updates inside `packages/core` only
   (`exhume.ts` and any test importing `parseDbf` switch from `../src/index.js` to
   `../src/dbf-parse.js`). No test asserts the specific file name `dbf-parse.ts`; a different
   name is fine as long as `parseDbf` stays out of `index.ts`. Confirm the name during task
   execution if it matters to the user; otherwise this is the default.
2. **Canonical encoding builds one `Uint8Array` per column today.** R8.3 asks the hasher to
   accept input incrementally so a column's stream "need not be held in memory in full." The
   hasher (`Sha256.update`) genuinely supports incremental feeding, but `checksum.ts` as
   designed still calls `encodeValue` per row and feeds each result to `update` immediately
   rather than concatenating first — so in practice no single `Uint8Array` holding the whole
   column's stream is ever materialized; each row's encoded bytes are small and transient. This
   satisfies R8.3 without further change. Noted here so a future reader does not need to
   re-derive it.
3. **`VALUES_MATCH_NORMALIZED_TYPE`'s permitted-type table** is defined by reference to the
   dbf-parser's `requirements.md` R4 table rather than restated here, to avoid the two documents
   drifting. If that table changes, this check's behavior changes with it; no action needed now.

## Non-goals (restated)

- CLI, MCP, and web surfaces, and any file output.
- CSV, JSON, or other export of the table.
- Access (`.mdb`, `.accdb`) parsing. Only the schema is kept reusable (R15).
- Per-column attribution of diagnostics (Assumption 3).
- Cryptographic signing of the report. SHA-256 here detects change; it does not prove who
  produced the report.
- Throughput targets.
