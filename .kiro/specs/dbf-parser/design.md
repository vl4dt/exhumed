# DBF parser: design

Source of truth: `requirements.md` (R1-R12, interface, resolved decisions). Risks: `risks.md`
(RK1-RK14). Constraints: `.kiro/steering/` (`tech.md`, `testing.md`,
`format-archaeology.md`, `product.md`).

This document describes the architecture for the full requirements. Section 10 maps it to the
2-day sprint cut list in `tasks.md`.

> Note, 2026-12-02: `parseDbf` now lives in `packages/core/src/dbf-parse.ts` and is no longer
> exported from the package root. The root exports `exhumeDbf`, which returns the table together
> with a verification report (verification-report spec, Assumption 2). References below to
> `parseDbf` in `src/index.ts` record the original design.

## Overview

`parseDbf(bytes, memo?)` takes the bytes of a `.dbf` file and, optionally, its memo sidecar. It
returns `ParseResult<DbfTable>`. It reads no files, throws nothing, and allocates nothing from
file-declared sizes.

Goals, each tied to requirements:

| Goal | Requirements |
|---|---|
| Never throw. Every input yields a `ParseResult`. | R11.1, tech.md rule 4 |
| Derive structure from the buffer. Declared lengths and counts are reported, not obeyed. | R6, R11.8 |
| Return every whole record, with deleted rows kept. | R6.3, R8.4 |
| Keep empty, zero, and invalid distinct. | R5, R12 |
| Report every loss. No silent coercion, truncation, or row skip. | R12.2, product.md |
| Same output for a given byte sequence on any runtime, at any position in a larger buffer. | R9.5, R11.5, R11.7 |
| Fill all five `Diagnostic` fields with in-range, absolute offsets. | R11.4, R11.9 |

Non-goals: writing DBF, index files, encryption, performance tuning (RK13).

## Architecture

### 2.1 Module layout

```
packages/core/src/
  result.ts            ParseResult<T>, Diagnostic (exactly as tech.md)
  codes.ts             registry: every code, its severity, source buffer, requirement
  index.ts             public API: parseDbf, re-exports of types
  bytes/
    source.ts          Source { bytes, view, length }, makeSource(bytes)
    read.ts            bounds-checked readers: readU8, readU16LE, readU32LE, readI32LE,
                       readF64LE, readI64LE, readU16BE, readU32BE, sliceBytes
    diag.ts            makeDiag(source, code, offset, expected, found): clamps offset
    ascii.ts           trimPadding, asciiToString (bytes 0x00-0x7F only), isAllOf
  dbf/
    types.ts           DbfTable, DbfColumn, DbfValue, Family, Codepage
    header.ts          parseHeader, classifyVersion
    descriptors.ts     parseDescriptors, resolveLengths (R3.4), assignNullFlagBits
    layout.ts          reconcile: computed header/record length and count, remainder (R6)
    records.ts         decodeRecord, decodeRecords
    fields/
      decoded.ts       Decoded<T> (empty | value | invalid) and toDbfValue
      index.ts         decodeField dispatch by column type
      character.ts     C
      numeric.ts       N, F (exact source text retained)
      logical.ts       L
      date.ts          D
      binary.ts        I, O, B (VFP), Y
      datetime.ts      T, @
      raw.ts           unknown-type and invalid-length fallback
    codepage/
      tables.ts        five 128-entry high-half tables
      decode.ts        decodeText(bytes, codepage) -> { text, firstUnmappable }
      driver.ts        language driver byte -> codepage (R9.1-R9.3)
  memo/
    resolve.ts         resolveMemoValue: dispatch on family, pointer parsing (R10.3-R10.5)
    dbt.ts             .dbt reader (R10.6-R10.8)
    fpt.ts             .fpt reader (R10.9-R10.11)
```

Nothing under `src/` imports `Buffer`, `TextDecoder`, `node:*`, or DOM globals. Nothing imports
a sibling package.

### 2.2 Data flow

```mermaid
flowchart TD
    A[parseDbf bytes, memo?] --> B[makeSource bytes]
    B --> C[parseHeader]
    C -->|fewer than 32 bytes| X1[ok:false DBF_HEADER_TRUNCATED]
    C --> D[parseDescriptors]
    D -->|no 0x0D terminator| X2[ok:false DBF_FIELD_DESCRIPTORS_UNTERMINATED]
    D --> E[resolveLengths: Clipper candidates R3.4]
    E --> F[reconcile: computed header, record length, count R6]
    F --> G{computed header length > input length?}
    G -->|yes| H[zero rows, DBF_HEADER_TRUNCATED_BODY]
    G -->|no| I[decodeRecords, bounded by computed count]
    I --> J[per row: deletion flag R8]
    J --> K[per column: decodeField]
    K -->|M column| L[resolveMemoValue with memo bytes]
    K --> M[Decoded to DbfValue + diagnostics]
    L --> M
    I --> N[remainder check R6.8: EOF marker, trailing bytes, partial record]
    H --> O[assemble DbfTable]
    M --> O
    N --> O
    O --> P[ok:true value + warnings]
```

Diagnostics are collected into one array through the pipeline, in discovery order: header,
descriptors, layout, then per record in file order, then remainder. Order is deterministic and is
part of the idempotence property.

## Components and Interfaces

All code is TypeScript `strict`. No `any`. Public names match `requirements.md`.

### 3.1 Source and readers

```ts
// bytes/source.ts
export interface Source {
  readonly bytes: Uint8Array;
  readonly view: DataView; // new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  readonly length: number; // bytes.byteLength
}
export function makeSource(bytes: Uint8Array): Source;
```

The `DataView` is built with `byteOffset` and `byteLength`, so every offset is relative to the
start of the given view. This is what makes R11.5 (subarray in a padded buffer) hold. No code
indexes `bytes.buffer` directly.

```ts
// bytes/read.ts
export type Read<T> =
  | { ok: true; value: T }
  | { ok: false; diagnostic: Diagnostic };

export function readU8(src: Source, offset: number): Read<number>;
export function readU16LE(src: Source, offset: number): Read<number>;
export function readU32LE(src: Source, offset: number): Read<number>;
export function readI32LE(src: Source, offset: number): Read<number>;
export function readF64LE(src: Source, offset: number): Read<number>;
export function readI64LE(src: Source, offset: number): Read<bigint>;
export function readU16BE(src: Source, offset: number): Read<number>;
export function readU32BE(src: Source, offset: number): Read<number>;
export function sliceBytes(src: Source, offset: number, length: number): Read<Uint8Array>;
```

Every function checks `Number.isSafeInteger(offset)`, `offset >= 0`, `length >= 0`, and
`offset + length <= src.length` before touching the view. On failure it returns
`{ ok: false, diagnostic }` with a generic code from the caller's context (see 3.2). The
endianness is in each function name. `sliceBytes` returns `bytes.subarray(...)`, which is a view.
Values stored in the result are copied with `slice` so the table does not alias the input
(R11.6 covers mutation of inputs, and aliasing would let a caller mutate the input through the
output).

Callers that have already validated a range (for example, a record inside the computed count)
use the same helpers. The overhead is accepted. The rule in format-archaeology.md is that no
read bypasses the helper.

`readI64LE` uses `DataView.getBigInt64`. This does not throw for in-range offsets. `BigInt` is a
language feature, not a dependency.

### 3.2 Diagnostics

```ts
// codes.ts
export type Severity = 'error' | 'warning';
export type Source_ = 'dbf' | 'memo';
export interface CodeInfo {
  severity: Severity;   // 'error' means the code is only returned with ok:false
  buffer: Source_;      // which buffer the offset refers to (R10.14)
  requirement: string;  // e.g. 'R6.4'
}
export const CODES: Readonly<Record<string, CodeInfo>>;  // literal object, `as const satisfies`
export type DiagnosticCode = keyof typeof CODES;
export function severityOf(code: string): Severity;

// bytes/diag.ts
export function makeDiag(
  src: Source,
  code: DiagnosticCode,
  offset: number,
  expected: string,
  found: string,
): Diagnostic;
```

`Diagnostic` is exactly the type in `tech.md`. It has no `severity` field, so severity is looked
up in `CODES`. (`tasks.md` T2 lists `offset?` and `severity` on `Diagnostic`. That conflicts with
`tech.md` and is not followed. See section 10.)

`makeDiag` clamps `offset` to `[0, src.length]`. `src` is the buffer the offset refers to, so
callers pass the memo `Source` for `MEMO_` codes (except `MEMO_POINTER_INVALID`, which takes
the DBF `Source`). The clamp is the last line of defense for R11.4. The primary mechanism is that
offsets are computed from validated positions.

`expected` and `found` are plain strings, written for a bookkeeper: `"32 bytes"`, `"11 bytes"`,
`"0x1A"`, not internal state dumps. Where a requirement says `found` carries a count or raw text,
that goes in `found` as given. Raw text in `found` is escaped (control bytes as `\xNN`) and
truncated to 64 characters, with the original byte length appended when truncated.

### 3.3 Header

```ts
// dbf/header.ts
export type Family = 'DBASE_III' | 'DBASE_IV' | 'FOXPRO_2' | 'VFP' | 'UNKNOWN';

export interface RawHeader {
  versionByte: number;
  family: Family;
  declared: { recordCount: number; headerLength: number; recordLength: number };
  languageDriver: number;
}

export function classifyVersion(byte: number): Family;
export function parseHeader(src: Source): ParseResult<RawHeader>;
```

`parseHeader` returns `ok: false` with `DBF_HEADER_TRUNCATED` when `src.length < 32` (offset =
length, expected `"32 bytes"`, found the length). It adds `DBF_VERSION_UNKNOWN` at offset 0 for
`UNKNOWN`. The `UNKNOWN` family follows `DBASE_III` rules in every later stage; later stages
branch on a small `FamilyRules` record rather than on the family name:

```ts
interface FamilyRules {
  hasBacklink: boolean;        // VFP only (R6.1)
  memoPointerBinary: boolean;  // VFP with field length 4 only (R10.3)
  memoFormat: 'dbt' | 'fpt';   // R10 preamble
  bFieldIsDouble: boolean;     // VFP only (R4)
  supportsNullFlags: boolean;  // VFP only (R3.9)
}
```

### 3.4 Descriptors

```ts
// dbf/descriptors.ts
export interface RawDescriptor {
  index: number;          // position among all descriptors, including hidden
  offset: number;         // absolute offset of the descriptor in the input
  name: string;           // up to first NUL, ASCII bytes only (see 6.1)
  typeChar: string;
  byte16: number;
  byte17: number;
  flags: number;          // byte 18
}

export interface DescriptorBlock {
  descriptors: RawDescriptor[];
  terminatorOffset: number; // offset of the 0x0D byte
}

export function parseDescriptors(src: Source): ParseResult<DescriptorBlock>;
```

The loop reads at `32 + 32*i`. At each boundary it reads one byte. If the byte is `0x0D` it
stops. If fewer than 32 bytes remain, or the input ends, it returns `ok: false` with
`DBF_FIELD_DESCRIPTORS_UNTERMINATED` at the end of the last complete descriptor (R3.2). The loop
is bounded by `src.length`, never by the declared header length. The maximum number of
descriptors is `floor((length - 32) / 32)`, so allocation is bounded by the buffer.

Descriptor name bytes are decoded as ASCII. A byte above `0x7F` in a name is replaced with
`U+FFFD` and is not reported separately. (Open: see section 11, item 5.)

```ts
export interface ResolvedColumn {
  descriptor: RawDescriptor;
  length: number;
  decimals: number;
  hidden: boolean;       // _NullFlags in VFP
  recordOffset: number;  // sum of preceding resolved lengths, starting at 1 (after deletion flag)
}

export interface ResolvedLayout {
  columns: ResolvedColumn[];       // includes hidden
  computedRecordLength: number;    // 1 + sum of lengths (R6.2)
  diagnostics: Diagnostic[];       // DBF_FIELD_LENGTH_EXTENDED
}

export function resolveLengths(
  src: Source,
  block: DescriptorBlock,
  declaredRecordLength: number,
  rules: FamilyRules,
): ResolvedLayout;
```

`resolveLengths` implements R3.4 (section 4.2) and R3.5 (the offset is a running sum, never the
displacement at descriptor bytes 12-15).

Column classification (`classifyColumn`) happens after lengths are known and applies R3.6-R3.10,
R4.1. It produces the public `DbfColumn[]` plus an internal `ColumnPlan[]`:

```ts
interface ColumnPlan {
  column: DbfColumn;          // public shape; index counts visible columns only
  recordOffset: number;
  length: number;
  decode: FieldKind;          // 'C'|'N'|'F'|'L'|'D'|'M'|'I'|'O'|'B'|'Y'|'T'|'RAW'
  nullBit: number | null;     // bit index in _NullFlags, or null (R3.9, R3.10, R3.12)
}
```

A nullable column whose bit index is at or beyond `8 * _NullFlags length` gets
`nullBit: null`, keeps `nullable: true`, and raises `DBF_NULLFLAGS_BIT_OUT_OF_RANGE` once at its
descriptor offset (R3.12). The check runs only when null flags are applied (not under R3.10).
A column with invalid length or unknown type gets `decode: 'RAW'` and `type: 'unknown'`
(R3.7, R3.8). Its diagnostic (`DBF_FIELD_LENGTH_INVALID` or `DBF_FIELD_TYPE_UNKNOWN`) is emitted
once, at the descriptor offset, not per row.

### 3.5 Records

```ts
// dbf/records.ts
export interface RecordContext {
  src: Source;
  plans: ColumnPlan[];
  nullFlags: { recordOffset: number; length: number } | null;
  headerLength: number;      // computed
  recordLength: number;      // computed
  recordCount: number;       // computed
  codepage: Codepage;
  family: FamilyRules;
  memo: MemoContext | null;
}

export function decodeRecord(
  ctx: RecordContext,
  rowIndex: number,
  out: Diagnostic[],
): { deleted: boolean; values: DbfValue[] };

export function decodeRecords(ctx: RecordContext, out: Diagnostic[]): DbfTable['rows'];
```

`decodeRecords` iterates `rowIndex` from 0 to `recordCount - 1`. `recordCount` was computed from
the buffer (section 4.4), so `headerLength + (rowIndex + 1) * recordLength <= src.length` for
every iteration. `decodeRecord` still reads through the bounds-checked helpers. If a read ever
fails inside a validated record, that is a design error. The function converts it to `null` plus
the helper's diagnostic and continues, so a bug yields a loud wrong result, not a throw.

### 3.6 Field decoders

```ts
// dbf/fields/decoded.ts
export type Decoded<T> =
  | { kind: 'value'; value: T; diagnostics: readonly Diagnostic[] }  // diagnostics may be non-empty (R5.5)
  | { kind: 'empty' }                                                // source is empty: null, no diagnostic
  | { kind: 'invalid'; diagnostics: readonly [Diagnostic, ...Diagnostic[]] };  // null, at least one diagnostic

export function toDbfValue(d: Decoded<DbfValue>): DbfValue; // value -> value, empty/invalid -> null

// dbf/fields/index.ts
export function decodeField(
  ctx: RecordContext,
  plan: ColumnPlan,
  recordStart: number,
  fieldBytes: Uint8Array,    // exactly plan.length bytes, from sliceBytes
  fieldOffset: number,       // absolute offset of fieldBytes[0]
): Decoded<DbfValue>;
```

`decodeField` switches on `plan.decode`. The switch has no `default` branch that returns; it
ends in an exhaustiveness check on `never`, so adding a type without a decoder fails
compilation.

Per-type functions have the same shape, for example:

```ts
export function decodeNumeric(bytes: Uint8Array, offset: number, src: Source,
  kind: 'N' | 'F'): Decoded<number>;
export function decodeDate(bytes: Uint8Array, offset: number, src: Source): Decoded<string>;
export function decodeLogical(bytes: Uint8Array, offset: number, src: Source): Decoded<boolean>;
export function decodeDatetime(bytes: Uint8Array, offset: number, src: Source): Decoded<string>;
export function decodeCurrency(bytes: Uint8Array, offset: number, src: Source): Decoded<string>;
```

Null flags (R3.9) are applied in `decodeRecord` before `decodeField`: if `plan.nullBit` is set
and the bit is set in the record's `_NullFlags` bytes, the value is `null` and `decodeField` is
not called. This is the `empty` variant and emits no diagnostic.

### 3.7 Memo resolvers

```ts
// memo/resolve.ts
export interface MemoContext {
  src: Source;
  format: 'dbt' | 'fpt';
  fptBlockSize: number | null;   // validated once, null if invalid
  headerOk: boolean;             // false after MEMO_HEADER_TRUNCATED / MEMO_BLOCK_SIZE_INVALID
}

export function makeMemoContext(
  memo: Uint8Array,
  rules: FamilyRules,
  memoColumns: ColumnPlan[],
  out: Diagnostic[],
): MemoContext;

export function resolveMemoValue(
  ctx: MemoContext,
  pointerBytes: Uint8Array,
  pointerOffset: number,        // absolute offset in the DBF (for MEMO_POINTER_INVALID)
  dbf: Source,
  codepage: Codepage,
  rules: FamilyRules,
): Decoded<string | Uint8Array>;
```

`makeMemoContext` runs once per table, not per row, so `MEMO_HEADER_TRUNCATED` and
`MEMO_BLOCK_SIZE_INVALID` are emitted once per memo column (R10.6, R10.10), at the memo offset
the requirement names. When the context is not usable, `resolveMemoValue` returns `invalid`
without a further diagnostic. The per-column diagnostic from `makeMemoContext` is the
diagnostic that satisfies R12.2 for these values.

`MEMO_FILE_MISSING` (one per memo column, offset 0) and `MEMO_FILE_UNUSED` (memo offset 0) are
emitted by `parseDbf` before record decoding. When `memo` is `undefined`, `ctx.memo` is `null`
and every memo value is `invalid` with the already-emitted `MEMO_FILE_MISSING` as its covering
diagnostic.

Block readers (`dbt.ts`, `fpt.ts`) take the memo `Source`, a pointer, and return
`Decoded<{ data: Uint8Array; text: boolean }>`. Text decoding uses the table codepage
(section 6). `Decoded` carries diagnostics with memo-buffer offsets.

### 3.8 Codepage

```ts
// dbf/codepage/decode.ts
export type Codepage = 'CP437' | 'CP850' | 'CP1252' | 'CP852' | 'CP866';

export interface TextResult {
  text: string;
  firstUnmappable: number | null;  // index into the bytes passed in, not absolute
}
export function decodeText(bytes: Uint8Array, codepage: Codepage): TextResult;

// dbf/codepage/driver.ts
export function codepageForDriver(byte: number):
  { codepage: Codepage; status: 'mapped' | 'absent' | 'unsupported' };
```

`decodeText` is total and pure. The caller converts `firstUnmappable` to an absolute offset and
emits one `DBF_CODEPAGE_UNMAPPABLE_BYTE` per field value (R9.4).

### 3.9 Public entry

```ts
// index.ts
export function parseDbf(bytes: Uint8Array, memo?: Uint8Array): ParseResult<DbfTable>;
```

The body is one `try { ... } catch { ... }`. The catch is a defect trap, not control flow. It
returns `ok: false` with code `DBF_INTERNAL_ERROR`. See section 7.4 for why that code exists
and the cost.

## Data Models

Public types are those in `requirements.md` (`DbfTable`, `DbfColumn`, `DbfValue`) and `result.ts`
(`ParseResult<T>`, `Diagnostic`). Internal models, each defined in Components and Interfaces:

| Type | Module | Role |
|---|---|---|
| `Source` | `bytes/source.ts` | Input bytes plus `DataView`, offsets relative to the view start |
| `Read<T>` | `bytes/read.ts` | Value-or-`Diagnostic` result of a bounds-checked read |
| `RawHeader`, `FamilyRules` | `dbf/header.ts` | Declared header values and per-family behavior flags |
| `RawDescriptor`, `ResolvedColumn`, `ColumnPlan` | `dbf/descriptors.ts` | Descriptor as read, with resolved length and offset, and decode plan |
| `Decoded<T>` | `dbf/fields/decoded.ts` | `value`, `empty`, or `invalid`; the only path to `null` |
| `MemoContext` | `memo/resolve.ts` | Validated memo header state, built once per table |
| `CodeInfo` | `codes.ts` | Severity, buffer, and requirement for each code |

Column-offset invariant: `plan.recordOffset >= 1`, and `plan.recordOffset + plan.length <=
computedRecordLength` for every plan, because the record length is the sum of the same lengths.

## Reconciliation of Declared and Computed Values

### 4.1 Principle

Declared values are read (R2.2) and stored in `header.declared`. Rows are read with computed
values only (R6.5). The declared header length is consulted for exactly one decision: VFP
backlink (R6.1). Each difference between declared and computed yields one diagnostic (R6.4);
equal values yield none (R6.6).

### 4.2 Clipper length selection (R3.4)

Input: descriptors, declared record length `D`.

1. Let `S` be the set of `C` descriptors with `byte17 != 0`.
2. If `S` is empty, every length is `byte16`. Done.
3. `plain = 1 + sum(byte16 for all descriptors)`.
4. `extended = 1 + sum(byte16 + 256 * byte17 for descriptors in S, byte16 for the rest)`.
5. If `D == plain` and `D != extended`, use `byte16` for all fields. No diagnostic here. The
   field's `decimals` stays `byte17` (the descriptor has real decimals semantics, or junk).
6. Otherwise use the extended length for every field in `S`, set `decimals: 0` for them, and
   emit `DBF_FIELD_LENGTH_EXTENDED` per field in `S` at the descriptor offset, with
   `expected` the plain length and `found` the extended length.

Step 6 includes the case where `D` matches neither candidate. That is RK2 and is accepted.
`plain` and `extended` sums use ordinary `number` arithmetic. Each descriptor length is at most
`255 + 256*255 = 65535`, and the descriptor count is bounded by the buffer, so sums stay far
below `2^53`.

The chosen lengths feed `computedRecordLength` (R6.2). The record stride is then computed, not
declared (R3.4 last sentence, R6.5).

### 4.3 Header length, including VFP backlink (R6.1)

```
terminatorEnd = terminatorOffset + 1
if family is VFP:
    computedHeaderLength = (declaredHeaderLength == terminatorEnd) ? terminatorEnd
                                                                    : terminatorEnd + 263
else:
    computedHeaderLength = terminatorEnd
```

`DBF_HEADER_LENGTH_MISMATCH` is emitted when `declaredHeaderLength != computedHeaderLength`
(offset 8, expected computed, found declared). For non-VFP the declared value is never used
(R6.5, including a declared length smaller than the terminator offset). RK12 records that a
corrupt declared VFP value takes the `+263` path.

### 4.4 Record count and row bounds (R6.3, R11.8)

```
dataBytes = max(0, src.length - computedHeaderLength)
computedRecordCount = floor(dataBytes / computedRecordLength)
```

`computedRecordLength >= 1`, so division is safe. Properties that follow, which the code relies
on and tests assert:

- `rows.length == computedRecordCount` exactly (R8.4).
- `rows.length * computedRecordLength <= src.length`, hence `rows.length <= floor(length /
  computedRecordLength)` (R11.8).
- The declared count never appears in a loop bound or allocation. A declared `0xFFFFFFFF` yields
  `DBF_RECORD_COUNT_MISMATCH` and nothing else (R11.8).

If `computedHeaderLength > src.length` the count is 0, and the parser emits
`DBF_HEADER_TRUNCATED_BODY` (offset = length, expected = computed header length, found = length)
and returns `ok: true` with zero rows (R6.7). The three mismatch checks still run (R6.7 last
sentence).

### 4.5 Remainder: EOF marker, trailing bytes, partial record (R6.8, R7)

```
p = computedHeaderLength + computedRecordCount * computedRecordLength   // valid only if header fits
r = src.length - p
if r == 0:            no diagnostic
else if byte[p] == 0x1A:
    EOF marker consumed; no diagnostic for it (R7.1)
    if r > 1:         DBF_TRAILING_BYTES at p + 1, found = String(r - 1)
else:
    DBF_RECORD_TRUNCATED at p, expected = computedRecordLength, found = r
    // partial bytes are not returned as a row
```

`0x1A` is checked only at `p`. It is never used to change the count (RK3). The partial record
is not decoded. This block is skipped when the header does not fit (there is no `p`).

For `r` between 1 and `computedRecordLength - 1`, `byte[p] == 0x1A` and `r == 1` is the usual
well-formed file. If `byte[p] == 0x1A` and `r > 1` but `r - 1 < recordLength`, only
`DBF_TRAILING_BYTES` is emitted, as R6.8 says.

### 4.6 Truncation behavior (R11.2, R11.3)

Because the count is a function of `src.length` and the per-record decode reads only inside
record `i`, record `i` of a prefix equals record `i` of the full parse whenever record `i` fits
in the prefix. The one exception is VFP: a prefix that holds the terminator but not the 263-byte
backlink can fail R6.1's equality test differently, which only changes the header length and
therefore leaves zero or fewer rows. Rows present are still a prefix of the full-parse rows.
Property P1 asserts this and the generator includes VFP.

## Null Discipline

### 5.1 The decode result type

`Decoded<T>` (section 3.6) has three variants, and the type system carries the rule:

| Variant | Meaning | Diagnostics | Maps to |
|---|---|---|---|
| `value` | Decoded. May carry warnings that do not change the value (R5.5). | 0 or more | the value |
| `empty` | The source is a defined empty form (R5.2, R5.6, R5.9, R4.3, R10.4, null flag). | none, by type | `null` |
| `invalid` | The source is not decodable, missing, or out of range. | at least one, by type (`[Diagnostic, ...Diagnostic[]]`) | `null` |

`empty` has no `diagnostics` field, so a decoder cannot attach a diagnostic to an empty value.
`invalid` has a non-empty tuple, so a decoder cannot return `invalid` without one. This
covers R12.1 and the first half of R12.2 at compile time.

The only function that turns a `Decoded` into `null` is `toDbfValue`. `decodeRecord` calls it
and appends `diagnostics` to the output array in the same step. No other code writes `null` into
`values`.

### 5.2 What the type does not cover

- The offset requirement of R12.2 (a diagnostic carries an offset inside the value's bytes or
  its memo pointer). The type does not check offsets. Property P6 checks it on generated damage.
- `MEMO_FILE_MISSING` covers many values with one diagnostic per column. `Decoded` for those
  values is `invalid` with a tuple that references the shared diagnostic. The record decoder
  de-duplicates by identity so that the diagnostic list holds it once. The identity check is on
  the object reference created in `parseDbf`, not on content.
- A `Decoded<T>` with `kind: 'value'` carrying a diagnostic for a returned value (R5.5,
  `DBF_NUMERIC_PRECISION_LOSS`) is allowed. R12 concerns `null` values only.

### 5.3 Distinctions kept

| Source bytes | Result |
|---|---|
| `C`: all `0x20`/`0x00` | `""` (a `value`, never `empty`) |
| `N`/`F`: all `0x20`/`0x00` | `empty` -> `null` |
| `N`: `0`, `0.00`, `-0` | `value` -> `0` |
| `N`: `.`, `-`, `****` | `invalid` -> `null` + `DBF_NUMERIC_INVALID` |
| `D`: spaces, NULs, `00000000` | `empty` -> `null` |
| `D`: `00000101`, `2024023 ` | `invalid` -> `null` + `DBF_DATE_INVALID` |
| `L`: `?`, space, NUL | `empty` -> `null` |
| `M`: blank or zero pointer | `empty` -> `null` |
| `M`: zero-length block | `value` -> `""` or empty `Uint8Array` (R10.12) |
| `I`, `Y`, `O`, `B`(VFP): all zero | `value` -> `0` / `"0.0000"` (R4.5) |
| `O`, `B`(VFP): `-0` (`00 .. 00 80`) | `value` -> `0` (R4.7) |

## Text, Codepages, and Numerics

### 6.1 Codepage decoding without `TextDecoder`

`TextDecoder` is excluded (tech.md rule 4, static check in "Checks that are not properties").
The parser decodes by table lookup.

- `tables.ts` holds five `readonly string[]` constants of 128 entries each, covering bytes
  `0x80`-`0xFF`, for `CP437`, `CP850`, `CP1252`, `CP852`, `CP866`. Each entry is one UTF-16
  code unit or the marker `undefined` for an undefined byte. Bytes `0x00`-`0x7F` decode as
  themselves in all five.
- `CP437`, `CP850`, `CP852`, `CP866` define all 128 high bytes. `CP1252` leaves `0x81`, `0x8D`,
  `0x8F`, `0x90`, `0x9D` undefined (R9.4).
- Tables are source constants, written once from the published mapping files (Unicode
  Consortium `CP437.TXT`, `CP850.TXT`, `CP852.TXT`, `CP866.TXT`, `CP1252.TXT`). Their origin and
  retrieval date go in a comment at the top of the file. R9.5 requires the test to compare each
  table with an independent copy of the published data, held in `test/` (Testing Strategy).
- `decodeText` loops over bytes, appends to a `string[]` of chunks of at most 4096 code units,
  and joins with `String.fromCharCode` over a small preallocated array per chunk. It never
  calls `String.fromCharCode.apply` with an unbounded array.
- An undefined byte becomes `U+FFFD`. `firstUnmappable` is set on the first occurrence. The
  caller emits one `DBF_CODEPAGE_UNMAPPABLE_BYTE` per field value at
  `fieldOffset + firstUnmappable`.
- Embedded NULs survive (R5.1). Trailing `0x20`/`0x00` padding is trimmed on the byte array
  before decoding, so decoding sees only the kept bytes.
- The output is a function of the bytes and the codepage name alone. No locale, no
  `Intl`, no `String.prototype.normalize`, no `toLowerCase` on decoded data. Duplicate-name
  comparison (R3.6) lowercases ASCII letters by an explicit `A-Z` range check, not by
  `toLowerCase`, so it does not depend on the host.

Language driver mapping (`driver.ts`), a lookup of the five bytes in R9.1:
`0x00` -> `CP1252` with status `absent`; any value not in the table -> `CP1252` with status
`unsupported`. The `codepage` in `header` is the codepage used. The unsupported byte is reported
in the diagnostic's `found`, and the verification report states the codepage used (product.md).

Field names in descriptors are not codepage-decoded. They are ASCII, and a byte above `0x7F` is
`U+FFFD` (open item, section 11).

### 6.2 Numeric text

`N` and `F` decoding (`numeric.ts`):

1. Slice the field. Trim `0x20` and `0x00` from both ends of the byte range (by index, no
   allocation).
2. If nothing remains: `empty`.
3. Convert the remaining bytes to a string by ASCII (any byte above `0x7F` makes the match
   fail).
4. Match with a hand-written scanner equal to `[+-]?(\d+\.?\d*|\.\d+)` (and for `F` an optional
   `[eE][+-]?\d+`). A scanner is used instead of a `RegExp` so that the behavior has no
   backtracking cost on hostile input and is checked by branch coverage. Complexity is linear.
5. On no match: `invalid` with `DBF_NUMERIC_INVALID`, offset = start of the field, `found` = the
   trimmed raw text.
6. On match: count digits after removing the sign, the decimal point, and leading zeros (and for
   `F`, the exponent part). If more than 15, add `DBF_NUMERIC_PRECISION_LOSS` to the `value`'s
   diagnostics. The number is computed with `Number(text)`, which does not throw for strings
   that passed the scanner. `-0` becomes `0` by `value === 0 ? 0 : value`.

### 6.3 Exact source text (RK5)

R4 fixes the public `DbfValue` for `N` and `F` as `number`. RK5 notes that this loses exactness,
and that the verification report must hash source text, not floats. The design keeps the exact
text available without changing `DbfTable`:

- Internally `decodeNumeric` returns `Decoded<{ number: number; text: string }>`. `toDbfValue`
  keeps only `number` for the public value.
- `parseDbf` accepts no option today. The extension point is an internal function
  `parseDbfDetailed(bytes, memo?)` that returns the same table plus a sidecar
  `rawNumericText: (string | null)[][]` aligned with `rows` and `columns`. `parseDbf` calls it
  and drops the sidecar.
- Whether the sidecar is exported, or the public value changes to a decimal string, is open
  question 2 in section 11. It is decided with the verification report design. This design does
  not decide it.

The sidecar costs memory proportional to numeric cells. It is built only when `parseDbfDetailed`
is called with `{ keepNumericText: true }`.

### 6.4 Other values

- `D`: eight bytes. Empty forms per R5.6. Otherwise eight ASCII digits form `Y M D`; a calendar
  check (month 1-12, day within the month, leap years by the Gregorian rule, year 0001-9999)
  gates the result. Output `YYYY-MM-DD`, zero-padded by hand.
- `T`, `@`: two `readI32LE` reads. Day and milliseconds are range-checked (R4.4) before
  conversion. The Julian day to Gregorian date uses the integer algorithm (Fliegel and Van
  Flandern) with `Math.floor`, and milliseconds split by integer division. Output has no zone.
- `Y`: `readI64LE` as `bigint`. Output is the sign, `abs / 10000n`, `.`, and `abs % 10000n`
  padded to 4 digits. No `number` conversion, so the result is exact.
- `I`: `readI32LE`. `O`, `B`(VFP): `readF64LE`; `Number.isFinite` gate (R4.6). `-0` becomes
  `0` by `value === 0 ? 0 : value`, the same rule as `N`/`F` (R4.7, R5.3). The output never
  holds `-0`, so the value does not depend on how a consumer treats the sign of zero. The test
  writer encodes `-0` as `+0` and the generators never expect `-0`.
- `L`: one byte, table lookup (R5.9).

## Error Handling

### 7.1 `ok: false` versus warnings

`ok: false` is returned only when nothing usable can be produced (format-archaeology.md):

| Condition | Result | Code |
|---|---|---|
| Fewer than 32 bytes | `ok: false` | `DBF_HEADER_TRUNCATED` |
| No `0x0D` terminator before end of input, or input ends inside a descriptor | `ok: false` | `DBF_FIELD_DESCRIPTORS_UNTERMINATED` |
| Internal defect caught by the top-level guard | `ok: false` | `DBF_INTERNAL_ERROR` (see 7.4) |
| Everything else | `ok: true` with `warnings` | any other code |

The `error` field in `ok: false` holds the failing diagnostic. `warnings` in `ok: false` holds
any diagnostics collected before the failure (for example `DBF_VERSION_UNKNOWN`).

### 7.2 Panic-free structure

- No `throw` statement in `packages/core/src`, enforced by an ESLint rule
  (`no-restricted-syntax` on `ThrowStatement`).
- Every call that can throw is wrapped or avoided:
  - `DataView` getters: reached only through `read.ts`, which checks bounds first. The module
    is the only place `DataView` methods are called (lint rule on `getUint*`, `getInt*`,
    `getFloat*`, `getBigInt64` outside `bytes/`).
  - `new Array(n)`, `new Uint8Array(n)`: `n` is bounded by the buffer length (7.3). No allocation
    takes a file-declared value.
  - `Number(text)`, `BigInt`: `Number(text)` only on scanner-approved text. `BigInt` is not built
    from text; it comes from `getBigInt64`.
  - `String.fromCharCode`: chunked.
  - Recursion: none.
  - Regular expressions: not used on file data.
- The top-level `try`/`catch` in `parseDbf` converts any remaining defect to `ok: false`
  (7.4).
- Memory exhaustion is not handled. Row output is proportional to input size (RK13).

### 7.3 Hostile counts and offsets

| Field | Handling |
|---|---|
| Declared record count | Never used for loop or allocation. Reported in mismatch diagnostic. |
| Declared header length | Used only to choose VFP backlink (4.3). |
| Declared record length | Used only for the Clipper choice (4.2) and the mismatch diagnostic. |
| Descriptor lengths | Summed in `number`. Bounded by descriptor count times 65535. |
| Record offsets and strides | `computedRecordLength * computedRecordCount <= src.length`. |
| Memo pointer (ASCII) | Parsed as a digit string, at most 16 digits kept for the `number` conversion. A longer digit string is `MEMO_POINTER_OUT_OF_RANGE`. Multiplication by the block size stays below `2^53`. |
| Memo pointer (VFP uint32) | `<= 2^32 - 1`, times `blockSize <= 65535` is below `2^53`. |
| `.dbt` dBASE IV length field | `readU32LE`, minus 8, compared with `memo.length - blockOffset - 8` before slicing. |
| `.fpt` block length | `readU32BE`, compared with remaining bytes before slicing. |
| Block size (`.fpt`) | `0` rejected (R10.10). Otherwise at most 65535. |

An ASCII memo pointer with leading zeros and more than 16 digits is parsed by dropping leading
zeros first, then applying the length rule. A pointer with a decimal point, sign, or letters is
`MEMO_POINTER_INVALID` (R10.5).

### 7.4 `DBF_INTERNAL_ERROR`

`requirements.md` lists no code for a defect. The design adds one,
`DBF_INTERNAL_ERROR`, returned as `ok: false` from the top-level guard. It is not a requirement
and it is not expected to occur. Reasons: tech.md rule 4 forbids a parser that throws, the
guard is the only structural way to meet R11.1 if the code has a defect, and a defect must be
visible rather than turned into a table. The property tests assert that this code never
appears for any generated input (P3, P5). If it appears, that is a bug, and the corpus gets a
regression case. The code is approved (tasks.md, Decisions item 1) and specified as R11.10.

## Diagnostic Code Inventory

Severity `error` means the code is returned only with `ok: false`. All other codes are
warnings. `Buffer` is the buffer the offset refers to. Offsets are absolute in that buffer
and in `[0, buffer length]`.

| Code | Severity | Buffer | Offset meaning | From |
|---|---|---|---|---|
| `DBF_VERSION_UNKNOWN` | warning | dbf | 0 | R1.5 |
| `DBF_HEADER_TRUNCATED` | error | dbf | input length | R2.1 |
| `DBF_FIELD_DESCRIPTORS_UNTERMINATED` | error | dbf | end of last complete descriptor | R3.2 |
| `DBF_FIELD_LENGTH_EXTENDED` | warning | dbf | start of the affected descriptor | R3.4 |
| `DBF_FIELD_NAME_DUPLICATE` | warning | dbf | start of the later descriptor | R3.6 |
| `DBF_FIELD_NAME_EMPTY` | warning | dbf | start of the descriptor | R3.6 |
| `DBF_FIELD_LENGTH_INVALID` | warning | dbf | start of the descriptor | R3.7 |
| `DBF_FIELD_TYPE_UNKNOWN` | warning | dbf | start of the descriptor | R3.8 |
| `DBF_NULLFLAGS_UNRELIABLE` | warning | dbf | start of the `_NullFlags` descriptor | R3.10 |
| `DBF_NULLFLAGS_BIT_OUT_OF_RANGE` | warning | dbf | start of the affected column's descriptor | R3.12 |
| `DBF_NO_FIELDS` | warning | dbf | 32 | R3.11 |
| `DBF_DATETIME_INVALID` | warning | dbf | start of the field value | R4.4 |
| `DBF_DOUBLE_NONFINITE` | warning | dbf | start of the field value | R4.6 |
| `DBF_NUMERIC_INVALID` | warning | dbf | start of the field value | R5.4 |
| `DBF_NUMERIC_PRECISION_LOSS` | warning | dbf | start of the field value | R5.5 |
| `DBF_DATE_INVALID` | warning | dbf | start of the field value | R5.8 |
| `DBF_LOGICAL_INVALID` | warning | dbf | the field byte | R5.9 |
| `DBF_RECORD_COUNT_MISMATCH` | warning | dbf | 4 | R6.4 |
| `DBF_HEADER_LENGTH_MISMATCH` | warning | dbf | 8 | R6.4 |
| `DBF_RECORD_LENGTH_MISMATCH` | warning | dbf | 10 | R6.4 |
| `DBF_HEADER_TRUNCATED_BODY` | warning | dbf | input length | R6.7 |
| `DBF_TRAILING_BYTES` | warning | dbf | `p + 1` | R6.8 |
| `DBF_RECORD_TRUNCATED` | warning | dbf | `p` | R6.8 |
| `DBF_EOF_MARKER_MISSING` | warning | dbf | `p` | R6.8 |
| `DBF_DELETION_FLAG_INVALID` | warning | dbf | start of the record | R8.3 |
| `DBF_LANGUAGE_DRIVER_ABSENT` | warning | dbf | 29 | R9.2 |
| `DBF_LANGUAGE_DRIVER_UNSUPPORTED` | warning | dbf | 29 | R9.3 |
| `DBF_CODEPAGE_UNMAPPABLE_BYTE` | warning | dbf | first unmappable byte of the value | R9.4 |
| `MEMO_CODEPAGE_UNMAPPABLE_BYTE` | warning | memo | first unmappable byte of the memo value | R10.15 |
| `MEMO_FILE_MISSING` | warning | dbf | 0 (one per memo column) | R10.1 |
| `MEMO_FILE_UNUSED` | warning | memo | 0 | R10.2 |
| `MEMO_POINTER_INVALID` | warning | dbf | start of the pointer bytes | R10.5, R10.14 |
| `MEMO_HEADER_TRUNCATED` | warning | memo | memo length (one per memo column) | R10.6, R10.10 |
| `MEMO_TERMINATOR_MISSING` | warning | memo | block offset | R10.7 |
| `MEMO_LENGTH_INVALID` | warning | memo | block offset | R10.8 |
| `MEMO_BLOCK_SIZE_INVALID` | warning | memo | 6 (one per memo column) | R10.10 |
| `MEMO_BLOCK_NOT_TEXT` | warning | memo | block offset | R10.11 |
| `MEMO_POINTER_OUT_OF_RANGE` | warning | memo | pointer target offset, clamped to memo length | R10.13 |
| `MEMO_BLOCK_TRUNCATED` | warning | memo | block offset | R10.13 |
| `DBF_INTERNAL_ERROR` | error | dbf | 0 | R11.10, section 7.4 |

Notes:

- `DBF_FIELD_NAME_*` and the `DBF_FIELD_*` codes sit at descriptor offsets, so the
  diagnostic offsets are in the descriptor area. R3.7 and R3.8 diagnostics are emitted once per
  column, not per row.
- `MEMO_POINTER_OUT_OF_RANGE`: the pointer target `pointer * blockSize` can exceed the memo
  length by a wide margin. `makeDiag` clamps it to the memo length (R11.4). The unclamped target
  goes in `found`.
- R6.8 `found` for `DBF_TRAILING_BYTES` is the count `r - 1`. For `DBF_RECORD_TRUNCATED` it is `r`.
- Counts and lengths in `expected` and `found` are bare decimal numbers, with no unit
  (`32`, not `32 bytes`). Bounds-checked reads report `expected` = the read width and `found` =
  the bytes available from the offset.
- `DBF_NULLFLAGS_BIT_OUT_OF_RANGE`: `expected` is the number of null-flag bits available
  (`8 * _NullFlags length`), `found` is the column's bit index.
- `codes.ts` is the single registry. A test (the Non-Property Checks section) compares the set of codes in the
  registry with the set referenced in `src/` and with the table in this section.

## Testing Strategy

Framework: `vitest` with `fast-check`, per testing.md. Properties come before example tests.
Example tests are named after a real-world quirk. Assertions on diagnostics use `code`, never
`message`. Core tests import no `Buffer` and no `node:*`.

### 9.1 Test-only DBF writer (`packages/core/test/writer/`)

The writer is a test dependency of core's tests only. It is not exported from `src/` and is
excluded from the package `files` list.

```ts
// test/writer/model.ts
interface TableSpec {
  family: 'DBASE_III' | 'DBASE_IV' | 'FOXPRO_2' | 'VFP';
  versionByte: number;
  languageDriver: number;
  columns: ColumnSpec[];                    // C N F L D M I O B Y T @, with length/decimals/nullable
  rows: { deleted: boolean; cells: CellSpec[] }[];
  eofMarker: boolean;
  vfpBacklink: boolean;                     // 263 bytes, VFP only
  clipperExtended: boolean;                 // C > 255 via decimals byte
  header: { declaredRecordCount?: number; declaredHeaderLength?: number;
            declaredRecordLength?: number }; // overrides, for mismatch cases
}
type CellSpec =
  | { kind: 'null' }                        // empty form for the type, or null flag in VFP
  | { kind: 'value'; value: DbfValue };
interface MemoSpec { format: 'dbt3' | 'dbt4' | 'fpt'; blockSize: number;
                     blocks: { pointerOwner: [row: number, col: number]; data: Uint8Array;
                               fptType?: number }[] }

writeDbf(spec: TableSpec): { dbf: Uint8Array; memo?: Uint8Array };
```

- The writer encodes the empty form for each type (space-padded `N`, `00000000`-style blank `D`,
  `?` `L`, blank memo pointer, null flag bit) and the valid forms listed in R4 and R5.
- It encodes text through its own inverse codepage tables built from the independent published
  data in `test/data/` (section 9.4), not from `src/codepage/tables.ts`. This keeps the
  round-trip honest (RK9).
- `TableSpec.header` overrides produce declared-versus-computed disagreement without damaging
  the body.
- The writer is checked against a few hand-built byte arrays in example tests (for example, the
  32-byte header of a known dBASE III file), so it is not only checked against the parser.

### 9.2 Generators (`test/arbitraries.ts`)

All arbitraries are composed with `fc.record`, `fc.array`, `fc.oneof`, `fc.chain`, and `fc.map`
so that shrinking works. No hand-written random loops.

| Arbitrary | Produces | Used by |
|---|---|---|
| `arbColumn(family)` | `ColumnSpec` with type-valid length and decimals for the family | all |
| `arbTable(opts)` | `TableSpec` with 0-8 columns, 0-40 rows, values drawn from per-type arbitraries that avoid unrepresentable values (no trailing spaces or NULs in `C`; no `null` in non-nullable columns) | P1, P2, P4 |
| `arbValidFile` | `writeDbf(arbTable)` output as `{ dbf, memo }` | P1, P3, P4, P5, P7 |
| `arbMutation` | one of: flip bytes, overwrite a header field with `0`, `0xFF..`, or a random value; set a descriptor length to `0`/`255`/`65535`; delete a range; duplicate a range; insert bytes; change version byte; remove the `0x0D`; append junk after `0x1A` | P3, P6 |
| `arbDamagedFile` | `arbValidFile` then 1-3 `arbMutation` applied | P3, P6 |
| `arbRandomBytes` | `fc.uint8Array({ maxLength: 4096 })` | P3 |
| `arbHeaderPlusBody` | a valid 32-byte header (version in the known set, plausible lengths) followed by `fc.uint8Array` body | P3 |
| `arbHostileHeader` | header with count `0xFFFFFFFF`, header length `0` or `65535`, record length `0` or `65535`, then a valid descriptor block and random body | P3 |
| `arbCodepageBytes(cp)` | `fc.uint8Array` over the bytes the codepage defines | P5 |
| `arbPadding` | two arbitrary `Uint8Array` pads | P7 |
| `arbMemoDamage` | memo sidecar mutated: shortened, block size `0`, pointers beyond end, missing terminators | P3, P6 |

Failing seeds are committed to `test/corpus/` as small synthetic byte files with a short
`.txt` note, and a corpus test runs every file through P3's assertions. No real client data is
committed.

## Correctness Properties

"P<n>" elsewhere in this document means "Property <n>" below.

Properties are numbered. Each is a `fast-check` property run at 500 or more runs (1000 for P3).
`parseDbf` is called with the generated bytes. "Well-formed `ParseResult`" means: `ok` is
boolean; `warnings` is an array; every diagnostic has non-empty `code`, `message`, `expected`,
`found`, and an integer `offset`; `ok: false` has an `error`; `ok: true` has a `value` whose
`rows[i].values.length` equals `columns.length`.

### Property 1: Truncation safety

For any valid file `F` (from `arbValidFile`) and any `n` in
`[0, F.length]`, `parseDbf(F.slice(0, n))` does not throw, returns a well-formed result, and
never has `DBF_INTERNAL_ERROR`. If `n` is below the length of header plus descriptors including
`0x0D`, the result is `ok: false` with `DBF_HEADER_TRUNCATED` (when `n < 32`) or
`DBF_FIELD_DESCRIPTORS_UNTERMINATED`. Otherwise it is `ok: true` and `rows` equals the first
`rows.length` rows of the full parse (deep equality of `deleted` and `values`).
**Validates: Requirements 2.1, 3.2, 6.7, 6.8, 11.1, 11.2, 11.3**

### Property 2: Round-trip fidelity

For any `TableSpec` from `arbTable`, `parseDbf(writeDbf(spec))`
returns `ok: true`, the column list matches the spec in name, `sourceType`, `type`, `length`,
`decimals`, `nullable`, and each row's `deleted` and `values` equal the spec's cells. In
particular: `null`, `0`, and `""` stay distinct; deleted rows stay in `rows` with values; memo
values equal their blocks for `.dbt` and `.fpt` (including zero-length blocks); `Y` values equal
the decimal string; `T` values equal the datetime string. For a spec with no header overrides
and valid layout, `warnings` contains no mismatch codes and no `DBF_RECORD_TRUNCATED`.
**Validates: Requirements 4.1, 4.3, 4.5, 5.1, 5.2, 5.3, 5.6, 5.7, 5.9, 8.1, 8.2, 8.4, 10.4, 10.6,**
10.7, 10.8, 10.9, 10.11, 10.12, 12.1

### Property 3: Bounds safety

For any input from `arbRandomBytes`, `arbHeaderPlusBody`,
`arbHostileHeader`, `arbDamagedFile`, and any memo from `arbMemoDamage` or `arbRandomBytes`,
`parseDbf` does not throw, returns a well-formed result, never reports `DBF_INTERNAL_ERROR`,
and every diagnostic offset satisfies `0 <= offset <= L`, where `L` is the length of the
buffer named by `CODES[code].buffer`. For `ok: true`, `rows.length <=
floor(input.length / header.computed.recordLength)` and `rows.length ===
header.computed.recordCount`. A declared count of `0xFFFFFFFF` returns within a fixed
step budget (the test sets a vitest timeout).
**Validates: Requirements 10.13, 10.14, 11.4, 11.8, 11.9, 8.4**

### Property 4: Idempotence and input immutability

For any input and memo, parsing twice returns deeply
equal results (including diagnostic order), and the input and memo bytes equal a pre-call copy
afterward. Feeding the table's values through a second normalization (the report's
`normalize`, once designed) changes nothing. Until the report exists, this clause is stated
as: re-parsing `writeDbf(tableFromResult(parseDbf(x)))` for a valid `x` gives the same rows.
**Validates: Requirements 11.6, 11.7**

### Property 5: Codepage stability

For each codepage `cp` and bytes `b` from `arbCodepageBytes(cp)`,
`decodeText(b, cp).text` equals the string derived from the independent published table
(`test/data/`), has the same length as `b`, and contains no `U+FFFD`. For bytes that include an
undefined CP1252 byte, the text has `U+FFFD` at exactly those positions, `firstUnmappable` is
the first of them, and `parseDbf` emits exactly one `DBF_CODEPAGE_UNMAPPABLE_BYTE` for that
field value. A file with a language driver byte for each of the five codepages decodes a `C`
field to the same characters as the table. Decoding the same bytes in two separate calls gives
the same string. For an exhaustive example check, every byte `0x00`-`0xFF` of every codepage is
asserted against the published table (this is a fixed test, not generated).
**Validates: Requirements 9.1, 9.2, 9.3, 9.4, 9.5**

### Property 6: Null discipline

For any input from `arbValidFile` or `arbDamagedFile`, for every row
`i` and column `j` with `values[j] === null`: if the cell's source bytes are an empty form for
its type (or the null-flag bit is set, or the memo pointer is blank or zero), no diagnostic has
an offset inside `[fieldStart, fieldStart + length)` or at the pointer's offset; otherwise at
least one diagnostic has an offset inside that range, or the table has a `MEMO_FILE_MISSING`
for the column, or (for memo columns) a column-level memo diagnostic. The test derives
`fieldStart` from `header.computed` and the column's resolved offset in the result, using the
spec for valid files and an independent re-derivation of the layout for damaged files.
**Validates: Requirements 12.1, 12.2, 3.9, 5.2, 5.4, 5.6, 5.8, 5.9, 10.1, 10.4, 10.5, 10.13**

### Property 7: Subarray-padding equivalence

For any input `x` from `arbValidFile` or `arbDamagedFile`
(and any memo), and any pads `a` and `b`, parsing `x` equals parsing
`concat(a, x, b).subarray(a.length, a.length + x.length)`, by deep equality. The same holds for
the memo.
**Validates: Requirements 11.5**

### Property 8: Declared-versus-computed reconciliation

For any `TableSpec` with `header` overrides
and a valid body: `header.declared` equals the overridden values; `header.computed` equals the
values derived from the buffer; each mismatch code appears if and only if declared differs
from computed, at offset 4, 8, or 10; rows equal the spec's rows when only the count and the
non-VFP header length are overridden.
**Validates: Requirements 2.2, 2.3, 6.1, 6.2, 6.3, 6.4, 6.5, 6.6**

### Property 9: Remainder handling

For any valid file with `eofMarker` true or false, with 0-3 trailing
junk bytes, and with a final partial record of any length from 1 to `recordLength - 1`,
diagnostics follow R6.8 exactly: none when `r = 0`; none for a lone `0x1A`; `DBF_TRAILING_BYTES`
at `p + 1` with the right count; `DBF_RECORD_TRUNCATED` at `p` with expected and found; the
partial record is not in `rows`.
**Validates: Requirements 6.8, 7.1, 7.2**

### Property 10: Clipper length selection

For any table with `C` fields carrying a non-zero decimals
byte, with a declared record length equal to the plain candidate, equal to the extended
candidate, or equal to neither: the selected length and the presence of
`DBF_FIELD_LENGTH_EXTENDED` follow R3.4, and `decimals` is `0` for extended fields.
**Validates: Requirements 3.4, 3.5**

## Fixed Tests

- Zero-byte and 1-byte inputs: named example tests (R2.1).
- Example tests, one per real-world quirk, named for it, for example
  `clipper-c-field-over-255`, `foxpro-nullflags-without-visible-columns`,
  `dbase4-memo-flag-without-memo-column`, `eof-marker-followed-by-junk`,
  `cp1252-undefined-byte-0x81`. Each asserts on `code`.
- Codepage tables: for each of the five codepages, a fixed test that compares all 256 byte
  values with `test/data/<cp>.json`, an independent transcription of the published mapping.
  The two copies are produced separately and compared in CI.
- Writer self-check: the writer's bytes for three small tables equal committed byte fixtures.

## Non-Property Checks

| Check | Mechanism |
|---|---|
| No `Buffer`, `TextDecoder`, `node:*`, DOM globals in `packages/core/src` or `packages/core/test` | ESLint `no-restricted-globals`, `no-restricted-imports`, `no-restricted-syntax` (plus `ThrowStatement`), and a CI grep as a second guard |
| No `any`, `as any`, `@ts-ignore`; `@ts-expect-error` has a comment | `typescript-eslint` rules, `strict: true` |
| `DataView` getters only in `bytes/read.ts` | `no-restricted-syntax` selector for member calls named `get*` outside `bytes/` |
| Zero runtime dependencies | test reads `packages/core/package.json` and asserts `dependencies` is empty or absent |
| Every code in use is registered, and every registered code has a triggering test | test compares three sets: `CODES` keys, code literals found in `src/` by a static scan, codes asserted in tests; plus a table of `code -> test name` generated at test time |
| Section 8 table equals `CODES` | a test parses this file's table and compares codes and severities |
| Same output on Node, a browser, an edge runtime | golden files (JSON of `parseDbf` over fixed byte fixtures) compared under `vitest` in Node, and in a browser and an edge-runtime test target in CI |
| `ok: false` only for the codes in 7.1 | covered in P3 as an assertion over generated input |

## Sprint Scope Mapping

`tasks.md` is the sprint contract and is not edited. This design describes the full
requirements. The table shows what the sprint builds, so that the two documents do not
conflict. Deferred modules exist in the layout above, but the sprint does not write them.

| Area | Requirements | Module(s) | Sprint (tasks.md) | Behavior in the sprint build |
|---|---|---|---|---|
| Version classification, III/IV/FoxPro 2 | R1.1-R1.3, R1.5, R1.6 | `dbf/header.ts` | In (T3) | as designed |
| VFP version bytes `0x30`-`0x32` | R1.4, R6.1 backlink, R3.9, R3.10 | `header.ts`, `descriptors.ts`, `layout.ts` | Deferred | classified as `UNKNOWN`, `DBF_VERSION_UNKNOWN`, DBASE_III rules |
| dBASE Level 7 | RK4 | none | Deferred | tasks.md T1 mentions a `DBF_VERSION_UNSUPPORTED` diagnostic, which is not in requirements.md. Not added here. Open question 1 |
| Header fields | R2 | `header.ts` | In (T3) | as designed |
| Descriptors, no Clipper | R3.1-R3.3, R3.5-R3.8 | `descriptors.ts` | In (T4) | `byte16` always used. `resolveLengths` is a stub returning `byte16` and no diagnostics |
| Clipper extended `C` | R3.4, R3.10 | `descriptors.ts` (`resolveLengths`) | Deferred | see above |
| Types `C N F L D` | R4 (C, N, F, L, D), R5 | `fields/character.ts`, `numeric.ts`, `logical.ts`, `date.ts` | In (T5) | as designed |
| Type `M` | R4, R10 | `fields/index.ts`, `memo/*` | Partial (T5) | values `null`; `MEMO_UNAVAILABLE` per tasks.md T5, T7. Not in `requirements.md`. Open question 3 |
| Memo reading | R10 | `memo/resolve.ts`, `dbt.ts`, `fpt.ts` | Deferred | not written |
| Types `I B O Y T @` | R4, R4.3-R4.6 | `fields/binary.ts`, `datetime.ts` | Deferred | returned as raw bytes under R3.8 rules, `DBF_FIELD_TYPE_UNKNOWN` |
| Layout and remainder | R6, R7, R8 | `layout.ts`, `records.ts` | In (T5) | as designed |
| Codepages CP437, CP850, CP1252 | R9.1-R9.5 | `codepage/*` | In (T6) | two tables (`CP852`, `CP866`) not built; their driver bytes (`0x64`, `0x65`) give `DBF_LANGUAGE_DRIVER_UNSUPPORTED` |
| `Diagnostic` shape | tech.md | `result.ts` | T2 text differs | design follows tech.md (five fields, no `severity`). tasks.md T2 lists `offset?` and `severity`. Reconcile before T2. Open question 3 |
| Property tests | testing.md five invariants | `test/` | Two (T8): P1, P3 | P2, P4-P10 follow after the sprint. testing.md requires all five invariants per parser, so the sprint is a stated exception |
| Static checks and codes test | tech.md, testing.md | lint, `test/codes.test.ts` | Not listed | cheap, recommended inside T1 and T2 |

Sprint-deferred requirements remain requirements. The design does not weaken them.

## Open Design Questions

1. **dBASE Level 7 detection (RK4).** Version `0x04` is shared with dBASE IV. Level 7 files
   have 48-byte descriptors. Options: (a) detect and return a new code `DBF_VERSION_UNSUPPORTED`
   (needs a new code in `requirements.md` and in this inventory); (b) support the layout;
   (c) leave as is and rely on the `DBF_FIELD_DESCRIPTORS_UNTERMINATED` or mismatch warnings.
   The design assumes (c) until a decision. `tasks.md` T1 already mentions option (a).
2. **Exact decimals (RK5).** `N` and `F` are `number` in R4. Options: (a) keep, with the
   `parseDbfDetailed` sidecar from 6.3; (b) change `N`/`F` public values to a decimal string like
   `currency`; (c) add a second `DbfColumn` property for the raw text. This changes `R4`, the
   interface, and the checksum design. Decide with the verification report.
3. **`Diagnostic.source` (RK11) and sprint codes.** RK11 proposes `source: 'primary' | 'memo'`,
   which requires a `tech.md` change. The design uses the `CODES[code].buffer` field instead,
   which is internal and public-API neutral. Also, `tasks.md` uses `MEMO_UNAVAILABLE`,
   `DBF_VERSION_UNSUPPORTED`, and `offset?`/`severity` on `Diagnostic`, none of which are in
   `requirements.md` or `tech.md`. Either those tasks adopt `MEMO_FILE_MISSING` and the tech.md
   shape, or the requirements gain the codes. Codes are public API, so this needs approval
   before T2.
4. **`DBF_INTERNAL_ERROR`.** New code from 7.4, not in `requirements.md`. Approve it, or
   replace it with a different defect-reporting path. Without a guard, R11.1 depends on the code
   having no defect.
5. **Non-ASCII descriptor names.** Names are read as ASCII with `U+FFFD` for high bytes. dBASE
   names are usually ASCII, but files with a non-English driver can hold high bytes. Options:
   decode names with the table codepage (which requires reading the language driver first, an
   ordering already satisfied) and report `DBF_CODEPAGE_UNMAPPABLE_BYTE` for undefined bytes. The
   requirements are silent.
6. **Offset buffer for `DBF_CODEPAGE_UNMAPPABLE_BYTE` in memo text.** R9.4 says "the first such
   byte's offset". R10.14 assigns buffers by code prefix, and this code has the `DBF_` prefix.
   For memo text the byte is in the memo buffer. The design emits the memo-buffer offset and
   lists the buffer as `memo` for that case, so the registry needs a per-call buffer, not a
   per-code one. Options: (a) a second code `MEMO_CODEPAGE_UNMAPPABLE_BYTE`; (b) the
   `source` field from item 3. Decide with item 3. P3 uses the per-call buffer until then.
7. **`C` memory and report sizes (RK13).** `parseDbf` is eager. If a bookkeeper's file exceeds
   browser memory, an iterator API is needed. No design change now. Revisit after the first real
   file (RK9).
8. **R3.4 gating (RK2).** The design implements R3.4 as written. A plausibility gate (for
   example, the extended record length must fit in the file) would reduce junk-byte
   misreads. This changes the requirement.
