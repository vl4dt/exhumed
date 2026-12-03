# Implementation Plan: DBF parser

## Overview

Source of truth: `requirements.md`. Architecture, signatures, properties P1-P10, code inventory
and writer design: `design.md`. Risks: `risks.md`. Constraints: `.kiro/steering/` (`tech.md`,
`testing.md`, `format-archaeology.md`, `product.md`).

Scope: `packages/core` only. Out of scope here: CLI, MCP server, web app, CSV export, report
generation, deployment, submission material, `.mdb`/`.accdb`.

Conventions for every task:

- TypeScript `strict`. No `any`, `as any`, `@ts-ignore`. No `throw`. No `Buffer`, `TextDecoder`,
  `node:*`, or DOM globals in `packages/core/src` or `packages/core/test`.
- Tests assert on `Diagnostic.code`, never on `message`.
- Only codes defined in `requirements.md` are registered or used. Codes pending approval (task 1)
  are not referenced by any task.
- `- [ ]` marks an optional task. All other tasks are required.

## Tasks

- [x] 1. Confirm open design questions with the user
  - Ask the user and record each answer in a short note appended to the end of this file's
    "Decisions" section (create it). Do not resolve any item without an answer. Do not start
    work that depends on an item before it is answered.
  - Items:
    - `DBF_INTERNAL_ERROR` (design.md 7.4) is not in `requirements.md` and is unapproved. Until
      approved, the code is not registered and `parseDbf` has no defect-guard code path.
    - `Diagnostic` follows `tech.md`: five fields, `offset` required, no `severity`. Severity
      comes from `codes.ts`. Confirm.
    - `MEMO_UNAVAILABLE` and `DBF_VERSION_UNSUPPORTED` are not in `requirements.md`. Confirm they
      stay out. Missing memo uses `MEMO_FILE_MISSING` (R10.1). dBASE Level 7 is not detected
      (RK4).
    - `DBF_CODEPAGE_UNMAPPABLE_BYTE` in memo text: which buffer the offset refers to
      (design.md open question 6, RK11).
    - Exact decimal text for `N` and `F` (RK5, design.md 6.3): `number` only for now, or a sidecar.
    - Browser and edge-runtime golden-file targets need dev dependencies not on the allowed list
      (`tech.md`). Ask before adding any.
  - _Requirements: R1.5, R4, R9.4, R10.1, R10.14_

- [x] 2. Scaffold `packages/core`
  - [x] 2.1 Create the npm workspace and TypeScript configuration
    - Create root `package.json` (`private`, `workspaces: ["packages/core"]`, scripts `test`,
      `lint`, `typecheck`), `tsconfig.base.json` (`strict: true`, `noUncheckedIndexedAccess`,
      `exactOptionalPropertyTypes`, `target` ES2022, no DOM or node types in `lib`/`types`).
    - Create `packages/core/package.json` with an empty `dependencies`, `type: "module"`, and a
      `files` list that excludes `test/`. Create `packages/core/tsconfig.json`.
    - Create `packages/core/src/index.ts` as a placeholder export so the build resolves.
    - _Requirements: tech.md hard constraints 1-3_
  - [x] 2.2 Add vitest and fast-check
    - Dev dependencies: `typescript`, `vitest`, `fast-check` (allowed list only).
    - Create `packages/core/vitest.config.ts` (include `test/**/*.test.ts`, default timeout set
      for property runs).
    - Create `packages/core/test/smoke.test.ts` with one `fast-check` property so
      `vitest --run` passes.
    - _Requirements: testing.md_
  - [x] 2.3 Add eslint rules for core
    - Dev dependencies: `eslint`, `typescript-eslint`, `prettier`. Create root
      `eslint.config.js` and `.prettierrc`.
    - For `packages/core/{src,test}/**`: `no-restricted-globals` (`Buffer`, `TextDecoder`,
      `TextEncoder`, `process`, `window`, `document`), `no-restricted-imports` (`node:*`, `fs`,
      `path`, `buffer`), `no-restricted-syntax` on `ThrowStatement`, and `@typescript-eslint`
      bans on `any` and `@ts-ignore` (`@ts-expect-error` requires a description).
    - For `packages/core/src` outside `bytes/`: `no-restricted-syntax` on member calls named
      `getUint8`, `getUint16`, `getUint32`, `getInt32`, `getFloat64`, `getBigInt64`.
    - _Requirements: tech.md rules 2-4, format-archaeology.md "Reads"_
  - [x] 2.4 Add the zero-runtime-dependency and forbidden-API checks
    - Create `packages/core/test/static/deps.test.ts`: read `packages/core/package.json` through
      a fixture-free path supplied by vitest config (`define`), assert `dependencies` is absent
      or empty.
    - Create `packages/core/test/static/forbidden.test.ts`: scan `src/` and `test/` text for
      `Buffer`, `TextDecoder`, `node:`, `throw ` and fail with the file name. Exclude its own
      file. File reading in this static test is done by a vitest `globalSetup` that supplies the
      file texts, so no test imports `node:*`.
    - _Requirements: tech.md rules 1-4, testing.md "Rules"_

- [x] 3. Foundations: result types, code registry, bounds-checked readers
  - [x] 3.1 Create `packages/core/src/result.ts`
    - `ParseResult<T>` and `Diagnostic` exactly as in `tech.md`.
    - _Requirements: R11.9, tech.md "Types"_
  - [x] 3.2 Create `packages/core/src/codes.ts`
    - `CODES` literal object (`as const satisfies`) with `severity`, `buffer` (`dbf` | `memo`),
      and `requirement` for every code in the design.md section 8 inventory except
      `DBF_INTERNAL_ERROR`. Export `DiagnosticCode`, `severityOf`.
    - Codes in registry: `DBF_VERSION_UNKNOWN`, `DBF_HEADER_TRUNCATED`,
      `DBF_FIELD_DESCRIPTORS_UNTERMINATED`, `DBF_FIELD_LENGTH_EXTENDED`,
      `DBF_FIELD_NAME_DUPLICATE`, `DBF_FIELD_NAME_EMPTY`, `DBF_FIELD_LENGTH_INVALID`,
      `DBF_FIELD_TYPE_UNKNOWN`, `DBF_NULLFLAGS_UNRELIABLE`, `DBF_NO_FIELDS`,
      `DBF_DATETIME_INVALID`, `DBF_DOUBLE_NONFINITE`, `DBF_NUMERIC_INVALID`,
      `DBF_NUMERIC_PRECISION_LOSS`, `DBF_DATE_INVALID`, `DBF_LOGICAL_INVALID`,
      `DBF_RECORD_COUNT_MISMATCH`, `DBF_HEADER_LENGTH_MISMATCH`, `DBF_RECORD_LENGTH_MISMATCH`,
      `DBF_HEADER_TRUNCATED_BODY`, `DBF_TRAILING_BYTES`, `DBF_RECORD_TRUNCATED`,
      `DBF_DELETION_FLAG_INVALID`, `DBF_LANGUAGE_DRIVER_ABSENT`,
      `DBF_LANGUAGE_DRIVER_UNSUPPORTED`, `DBF_CODEPAGE_UNMAPPABLE_BYTE`, `MEMO_FILE_MISSING`,
      `MEMO_FILE_UNUSED`, `MEMO_POINTER_INVALID`, `MEMO_HEADER_TRUNCATED`,
      `MEMO_TERMINATOR_MISSING`, `MEMO_LENGTH_INVALID`, `MEMO_BLOCK_SIZE_INVALID`,
      `MEMO_BLOCK_NOT_TEXT`, `MEMO_POINTER_OUT_OF_RANGE`, `MEMO_BLOCK_TRUNCATED`.
    - _Requirements: R1.5, R2.1, R3.2, R3.4, R3.6-R3.8, R3.10, R3.11, R4.4, R4.6, R5.4, R5.5,
      R5.8, R5.9, R6.4, R6.7, R6.8, R8.3, R9.2-R9.4, R10.1, R10.2, R10.5-R10.8, R10.10,
      R10.11, R10.13, R10.14_
  - [x] 3.3 Create the byte layer
    - `src/bytes/source.ts`: `Source`, `makeSource` (DataView built with `byteOffset` and
      `byteLength`).
    - `src/bytes/read.ts`: `Read<T>`, `readU8`, `readU16LE`, `readU32LE`, `readI32LE`,
      `readF64LE`, `readI64LE`, `readU16BE`, `readU32BE`, `sliceBytes`. Each checks
      `Number.isSafeInteger`, non-negative, and `offset + length <= src.length` first. Slices
      stored in output are copied.
    - `src/bytes/diag.ts`: `makeDiag(src, code, offset, expected, found)` clamping the offset to
      `[0, src.length]`, escaping control bytes in `found`, truncating raw text at 64 characters.
    - `src/bytes/ascii.ts`: `trimPadding`, `asciiToString`, `isAllOf`, explicit `A-Z` ASCII
      lowercase.
    - _Requirements: R11.4, R11.5, R11.6, R11.9, R12.2, format-archaeology.md "Reads"_
  - [x] 3.4 Add reader unit tests
    - Create `packages/core/test/bytes/read.test.ts`: property over arbitrary buffers, offsets
      (including negative, fractional, `NaN`, huge) and lengths. Readers never throw, and a
      failure carries an in-range offset.
    - _Requirements: R11.1, R11.4_
  - [x] 3.5 Add the code registry consistency test
    - Create `packages/core/test/codes.test.ts`: every code literal found in `src/` (by the
      `globalSetup` scan from 2.4) exists in `CODES`; every `CODES` key matches
      `^(DBF|MEMO)_[A-Z0-9_]+$`; the table in `design.md` section 8 (supplied by `globalSetup`)
      matches `CODES` on code and severity, except `DBF_INTERNAL_ERROR`.
    - The "every code has a triggering test" half is added in task 17.2.
    - _Requirements: tech.md "Types" (codes are public API), testing.md "Rules"_

- [x] 4. Codepage tables and decoding
  - [x] 4.1 Create the independent reference data
    - Create `packages/core/test/data/{cp437,cp850,cp852,cp866,cp1252}.json` as separate
      transcriptions of the published Unicode Consortium mapping files (256 entries each,
      `null` for undefined). Record source and retrieval date in `test/data/README.md`.
    - _Requirements: R9.5_
  - [x] 4.2 Create `src/dbf/codepage/tables.ts`, `decode.ts`, `driver.ts`
    - Five 128-entry high-half tables. `decodeText(bytes, codepage)` returns
      `{ text, firstUnmappable }`, chunked `String.fromCharCode`, `U+FFFD` for undefined bytes,
      no `TextDecoder`, no locale APIs. `codepageForDriver` maps `0x01`, `0x02`, `0x03`, `0x64`,
      `0x65`; `0x00` is `absent`; anything else is `unsupported` with `CP1252`.
    - _Requirements: R9.1, R9.2, R9.3, R9.4, R9.5_
  - [x] 4.3 Add the exhaustive codepage table test
    - Create `packages/core/test/codepage/tables.test.ts`: for each codepage and each byte
      `0x00`-`0xFF`, `decodeText` equals `test/data/<cp>.json`. CP1252 undefined bytes are
      `0x81`, `0x8D`, `0x8F`, `0x90`, `0x9D`. Driver mapping test for the five bytes, `0x00`,
      and an unsupported byte.
    - _Requirements: R9.1-R9.5_

- [x] 5. Header
  - [x] 5.1 Create `src/dbf/header.ts`
    - `Family`, `FamilyRules`, `RawHeader`, `classifyVersion` (R1.1-R1.4, `UNKNOWN` otherwise),
      `parseHeader`. Fewer than 32 bytes returns `ok: false` `DBF_HEADER_TRUNCATED` (offset =
      length, expected `32`, found the length). Unknown version adds `DBF_VERSION_UNKNOWN` at 0
      and uses `DBASE_III` rules. Reads record count (u32 LE at 4), header length (u16 LE at 8),
      record length (u16 LE at 10), language driver (offset 29). Raw version byte is returned.
    - `src/dbf/types.ts`: `DbfTable`, `DbfColumn`, `DbfValue`, `Family`, `Codepage` exactly as in
      `requirements.md`.
    - _Requirements: R1.1-R1.6, R2.1, R2.2, R2.3_
  - [x] 5.2 Add header unit tests
    - Create `packages/core/test/dbf/header.test.ts`: a property over all 256 version bytes
      mapping to the families in R1.1-R1.5, and declared-field reads at known offsets.
    - _Requirements: R1.1-R1.6, R2.2_

- [x] 6. Field descriptors
  - [x] 6.1 Create `src/dbf/descriptors.ts`: `parseDescriptors`
    - Read 32-byte descriptors from offset 32 until `0x0D` at a boundary. Name up to first NUL,
      type byte 11, length byte 16, decimals byte 17, flags byte 18. Loop bounded by the buffer.
      No `0x0D` or an incomplete descriptor returns `ok: false`
      `DBF_FIELD_DESCRIPTORS_UNTERMINATED` at the end of the last complete descriptor.
    - _Requirements: R3.1, R3.2, R3.3_
  - [x] 6.2 Add `resolveLengths` to `descriptors.ts`
    - Clipper candidates (`plain`, `extended`). Use `byte16` only when the declared record length
      equals `plain` and not `extended`. Otherwise extended, `decimals: 0`, and
      `DBF_FIELD_LENGTH_EXTENDED` per affected field (expected plain length, found extended
      length). Field offsets are a running sum starting at 1, never descriptor bytes 12-15.
      Computed record length is `1 + sum` including hidden fields.
    - _Requirements: R3.4, R3.5, R6.2_
  - [x] 6.3 Add `classifyColumn` and column planning
    - Produce `DbfColumn[]` and internal `ColumnPlan[]`: type mapping (R4.1, `B` split by
      family), duplicate names (ASCII case-insensitive, `DBF_FIELD_NAME_DUPLICATE` at the later
      descriptor), empty names (`DBF_FIELD_NAME_EMPTY`), invalid length per type
      (`DBF_FIELD_LENGTH_INVALID`, `unknown`, raw), unknown type (`DBF_FIELD_TYPE_UNKNOWN`, raw,
      including lower-case, `G`, `P`, `V`, `Q`, `W`), VFP `_NullFlags` hidden but counted,
      null-bit assignment in order of columns with flag `0x02`, `DBF_NULLFLAGS_UNRELIABLE` when
      `V`, `Q`, or `W` is present with `_NullFlags`. `index` counts visible columns only.
    - _Requirements: R3.6, R3.7, R3.8, R3.9, R3.10, R4.1, R4.2_
  - [x] 6.4 Add descriptor unit tests
    - Create `packages/core/test/dbf/descriptors.test.ts` with small hand-built byte arrays for
      the unterminated, extended-length, duplicate-name, and `_NullFlags` cases.
    - _Requirements: R3.2, R3.4, R3.6, R3.9_

- [x] 7. Layout reconciliation and remainder
  - [x] 7.1 Create `src/dbf/layout.ts`: `reconcile`
    - Computed header length from the terminator offset (VFP: declared equal keeps it,
      otherwise `+263`), computed record length, computed record count
      `max(0, floor((length - headerLength) / recordLength))`. Emit
      `DBF_HEADER_LENGTH_MISMATCH` (offset 8), `DBF_RECORD_LENGTH_MISMATCH` (10),
      `DBF_RECORD_COUNT_MISMATCH` (4) with `expected` computed and `found` declared; none when
      equal. Header past end of input yields count 0 and `DBF_HEADER_TRUNCATED_BODY` at the
      input length. The declared count is never used for a loop or allocation.
    - _Requirements: R6.1-R6.7, R11.8_
  - [x] 7.2 Add the remainder check to `layout.ts`
    - `p = headerLength + count * recordLength`, `r = length - p`. `r = 0`: nothing. Byte at `p`
      is `0x1A`: no diagnostic for the marker, `DBF_TRAILING_BYTES` at `p + 1` with found
      `r - 1` when `r > 1`. Otherwise `DBF_RECORD_TRUNCATED` at `p`, expected record length,
      found `r`; the partial record is not returned. Skipped when the header does not fit.
    - _Requirements: R6.8, R7.1, R7.2_
  - [x] 7.3 Add layout unit tests
    - Create `packages/core/test/dbf/layout.test.ts`: declared count `0xFFFFFFFF`, declared
      header length smaller than the terminator, VFP with and without backlink, `0x1A` at `p`
      with trailing junk.
    - _Requirements: R6.1, R6.4, R6.8, R11.8_

- [x] 8. Field decoders with null discipline
  - [x] 8.1 Create `src/dbf/fields/decoded.ts`
    - `Decoded<T>` with `value`, `empty` (no diagnostics field), and `invalid` (non-empty
      diagnostic tuple), and `toDbfValue`. `toDbfValue` is the only producer of `null` in
      `values`.
    - _Requirements: R12.1, R12.2_
  - [x] 8.2 Create `fields/character.ts` and text helper
    - `C`: strip trailing run of `0x20` and `0x00`, keep embedded NULs, `""` for all padding
      (never `empty`). Decode with the table codepage; one `DBF_CODEPAGE_UNMAPPABLE_BYTE` per
      value at the first unmappable byte's absolute offset.
    - _Requirements: R5.1, R9.4_
  - [x] 8.3 Create `fields/numeric.ts`
    - `N` and `F`: trim, empty is `empty`, hand-written linear scanner for the R5.3 grammar
      (`F` adds exponent), no `RegExp` on file data. No match: `invalid` with
      `DBF_NUMERIC_INVALID` and raw text in `found`. More than 15 significant digits adds
      `DBF_NUMERIC_PRECISION_LOSS` and still returns the value. `-0` yields `0`. Result carries
      exact source text internally (no public change).
    - _Requirements: R5.2, R5.3, R5.4, R5.5_
  - [x] 8.4 Create `fields/logical.ts` and `fields/date.ts`
    - `L`: `T t Y y` true, `F f N n` false, `?`, space, NUL empty, other `DBF_LOGICAL_INVALID`.
    - `D`: all spaces, all NUL, or all `0` is `empty`; eight digits with a valid Gregorian date
      (year 0001-9999) give `YYYY-MM-DD`; anything else `DBF_DATE_INVALID` with raw text.
    - _Requirements: R5.6, R5.7, R5.8, R5.9_
  - [x] 8.5 Create `fields/binary.ts`
    - `I` (int32 LE), `O` and VFP `B` (float64 LE, non-finite gives `DBF_DOUBLE_NONFINITE`),
      `Y` (int64 LE via `bigint`, exact decimal string with 4 fraction digits). All-zero bytes
      yield `0` and `"0.0000"`.
    - _Requirements: R4.2, R4.5, R4.6_
  - [x] 8.6 Create `fields/datetime.ts`
    - `T` and `@`: Julian day (int32 LE) and milliseconds (int32 LE). Day 0 with ms 0 or eight
      `0x20` bytes is `empty`. Day outside 1721426-5373484 or ms above 86399999 (including day 0
      with non-zero ms) is `DBF_DATETIME_INVALID`. Output
      `YYYY-MM-DDTHH:MM:SS.mmm`, integer Julian conversion.
    - _Requirements: R4.3, R4.4_
  - [x] 8.7 Create `fields/raw.ts` and `fields/index.ts`
    - `RAW` returns the field bytes (copy) for unknown type and invalid length. `decodeField`
      dispatches on `plan.decode` with an exhaustiveness check on `never`. The `M` branch is
      stubbed to `invalid` until task 10.4 wires it.
    - _Requirements: R3.7, R3.8, R4_
  - [x] 8.8 Add decoder unit tests
    - Create `packages/core/test/dbf/fields/*.test.ts` named by case: `numeric-star-overflow`,
      `date-00000101`, `date-spaces-and-zeros-mixed`, `numeric-negative-zero`,
      `datetime-day-zero-nonzero-ms`, `currency-int64-extremes`, `logical-nul-is-empty`.
    - _Requirements: R4.3-R4.6, R5.2-R5.9_

- [x] 9. Records, deletion flags, null flags
  - [x] 9.1 Create `src/dbf/records.ts`
    - `RecordContext`, `decodeRecord`, `decodeRecords`. Iterate `0..computedCount - 1` only.
      Deletion flag: `0x20` false, `0x2A` true and kept, other byte false with
      `DBF_DELETION_FLAG_INVALID` at the record offset. Apply `_NullFlags` bit before
      `decodeField` (value `null`, no diagnostic). Convert any internal read failure to `null`
      plus the helper's diagnostic. `rows.length` equals the computed count; no row dropped.
    - _Requirements: R3.9, R8.1-R8.4, R11.8, R12.1, R12.2_
  - [x] 9.2 Add record unit tests
    - Create `packages/core/test/dbf/records.test.ts`: deleted row keeps values, invalid
      deletion byte, null-flag bit order across two nullable columns.
    - _Requirements: R3.9, R8.1-R8.3_

- [x] 10. Memo sidecars
  - [x] 10.1 Create `src/memo/resolve.ts`
    - `MemoContext`, `makeMemoContext` (validates once per table; emits per-memo-column
      `MEMO_HEADER_TRUNCATED` or `MEMO_BLOCK_SIZE_INVALID`), `resolveMemoValue`. Pointer: u32 LE
      when family is `VFP` and field length is 4, otherwise ASCII digits. Blank or zero pointer
      is `empty`. Non-digit pointer is `MEMO_POINTER_INVALID` at the DBF offset. Digit strings
      longer than 16 after dropping leading zeros are `MEMO_POINTER_OUT_OF_RANGE`.
    - _Requirements: R10.3, R10.4, R10.5, R10.6, R10.10, R10.14, R12.2_
  - [x] 10.2 Create `src/memo/dbt.ts`
    - Block size 512. Block without `FF FF 08 00`: text ends at first `0x1A 0x1A` pair, lone
      `0x1A` is text, no pair gives text to end of memo plus `MEMO_TERMINATOR_MISSING`. Block with
      `FF FF 08 00`: length is u32 LE at +4 minus 8, data at +8, length below 8 gives
      `MEMO_LENGTH_INVALID`.
    - _Requirements: R10.6, R10.7, R10.8_
  - [x] 10.3 Create `src/memo/fpt.ts`
    - Block size is u16 BE at memo offset 6. Block: u32 BE type, u32 BE length, data. Type 1 is
      text. Other types return `Uint8Array` plus `MEMO_BLOCK_NOT_TEXT`. Zero-length block is `""`
      or an empty `Uint8Array`, no diagnostic. Declared length past the memo end is
      `MEMO_BLOCK_TRUNCATED`, `null`, no partial data. Pointer at or past end is
      `MEMO_POINTER_OUT_OF_RANGE`.
    - _Requirements: R10.9, R10.10, R10.11, R10.12, R10.13_
  - [x] 10.4 Wire memo into `fields/index.ts` and `records.ts`
    - `M` and non-VFP `B` columns call `resolveMemoValue`. `MEMO_FILE_MISSING` (one per column,
      offset 0) is shared by identity and appears once in the output. Memo text uses the table
      codepage.
    - _Requirements: R10.1, R10.12, R10.13, R10.14, R12.2_
  - [x] 10.5 Add memo unit tests
    - Create `packages/core/test/memo/{dbt,fpt}.test.ts`: `dbt-lone-1a-in-text`,
      `dbt4-length-below-8`, `fpt-zero-block-size`, `fpt-block-past-end`,
      `memo-zero-length-block-vs-blank-pointer`.
    - _Requirements: R10.4-R10.13_

- [x] 11. Assemble `parseDbf` and the public entry
  - [x] 11.1 Implement `parseDbf` in `src/index.ts`
    - Pipeline from design.md 2.2: `makeSource`, `parseHeader`, `parseDescriptors`,
      `resolveLengths`, column planning, `reconcile`, codepage and language-driver diagnostics
      (offset 29), memo context, `decodeRecords`, remainder. Zero descriptors: `ok: true`, zero
      columns, computed record length 1, rows from R6.3, `DBF_NO_FIELDS` at offset 32.
      `MEMO_FILE_UNUSED` when a memo is given and there are no memo columns. Diagnostics in
      discovery order. Fill `header.declared`, `header.computed`, `languageDriver`, `codepage`.
      Re-export public types.
    - Do not add a try/catch defect guard or `DBF_INTERNAL_ERROR` until task 1 records approval.
      If approved, add the guard and register the code in a separate sub-task here.
    - _Requirements: R1.6, R2.3, R3.11, R6.3-R6.8, R7, R8.4, R9.2, R9.3, R10.1, R10.2, R11.1,
      R11.9_
  - [x] 11.2 Add a smoke test over a hand-built file
    - Create `packages/core/test/parse-smoke.test.ts`: a 3-row dBASE III file built from literal
      bytes parses to the expected columns and rows with no warnings.
    - _Requirements: R2, R3, R4, R5, R8_

- [x] 12. Checkpoint: core implementation compiles and passes
  - Run `vitest --run`, `tsc --noEmit`, and `eslint .` in `packages/core`. Fix failures. Ask the
    user if questions arise.

- [x] 13. Test-only writer (`packages/core/test/writer/`)
  - [x] 13.1 Create `test/writer/model.ts` and the header and descriptor writer
    - `TableSpec`, `ColumnSpec`, `CellSpec`, `MemoSpec`, `writeDbf(spec)` returning
      `{ dbf, memo? }`. Supports families `DBASE_III`, `DBASE_IV`, `FOXPRO_2`, `VFP`, version
      byte, language driver, VFP backlink, Clipper extended `C`, EOF marker, and declared-value
      overrides (`header`). Never imported from `src/`; excluded from the package `files` list.
    - _Requirements: R1, R2, R3, R6_
  - [x] 13.2 Create the cell encoders
    - Valid and empty forms for `C N F L D M I O B Y T @`, deletion flag, and the VFP
      `_NullFlags` bytes. Rejects values the format cannot carry.
    - _Requirements: R4, R5, R8, R3.9_
  - [x] 13.3 Create the memo writers
    - `.dbt` (dBASE III terminator form, dBASE IV `FF FF 08 00` form), `.fpt` (big-endian
      header, typed blocks, any block size). Pointers written as ASCII or u32 LE per family.
    - _Requirements: R10_
  - [x] 13.4 Create the inverse codepage encoder
    - `test/writer/codepage.ts` builds encoders from `test/data/*.json` only, never from
      `src/dbf/codepage/tables.ts`.
    - _Requirements: R9.5_
  - [x] 13.5 Add the writer self-check
    - Create `packages/core/test/writer/writer.test.ts` and `test/writer/fixtures/*.bin`: the
      writer output for three small tables equals committed byte fixtures (synthetic).
    - _Requirements: testing.md "Generators"_

- [x] 14. Generators (`packages/core/test/arbitraries.ts`)
  - [x] 14.1 Create valid-table arbitraries
    - `arbColumn(family)`, `arbTable(opts)` (0-8 columns, 0-40 rows; no trailing space or NUL in
      `C`; no `null` in non-nullable columns), `arbValidFile`. Compose with `fc.record`,
      `fc.array`, `fc.oneof`, `fc.chain`, `fc.map` only.
    - _Requirements: R4, R5, R8, R10_
  - [x] 14.2 Create damage and hostile-input arbitraries
    - `arbMutation`, `arbDamagedFile` (1-3 mutations), `arbRandomBytes`, `arbHeaderPlusBody`,
      `arbHostileHeader` (count `0xFFFFFFFF`, lengths `0` or `65535`), `arbMemoDamage`,
      `arbPadding`, `arbCodepageBytes(cp)`.
    - _Requirements: R11.1, R11.4, R11.5, R11.8_

- [x] 15. Invariant and supporting property tests
  - [x] 15.1 P1 truncation safety
    - Create `packages/core/test/properties/truncation.test.ts`. For every valid file and every
      cut `n` in `[0, length]`: no throw, well-formed result, rows equal the matching prefix of
      the full parse, and `ok: false` with `DBF_HEADER_TRUNCATED` or
      `DBF_FIELD_DESCRIPTORS_UNTERMINATED` below the header-plus-descriptors length. Includes VFP.
    - **Property 1: Truncation safety**
    - **Validates: Requirements 2.1, 3.2, 6.7, 6.8, 11.1, 11.2, 11.3**
  - [x] 15.2 P2 round-trip fidelity
    - Create `packages/core/test/properties/roundtrip.test.ts`. Write with the test writer,
      parse, compare columns and rows. Keep `null`, `0`, and `""` distinct, deleted rows kept,
      memo values for `.dbt` and `.fpt` including zero-length blocks, no mismatch warnings.
    - **Property 2: Round-trip fidelity**
    - **Validates: Requirements 4.1, 4.3, 4.5, 5.1, 5.2, 5.3, 5.6, 5.7, 5.9, 8.1, 8.2, 8.4,
      10.4, 10.6, 10.7, 10.8, 10.9, 10.11, 10.12, 12.1**
  - [x] 15.3 P3 bounds safety
    - Create `packages/core/test/properties/bounds.test.ts`. Inputs from `arbRandomBytes`,
      `arbHeaderPlusBody`, `arbHostileHeader`, `arbDamagedFile`, memo from `arbMemoDamage`. No
      throw, well-formed result, each `Diagnostic.offset` in `[0, L]` for the buffer named by
      `CODES[code].buffer` (the per-call rule for memo text depends on the answer to task 1),
      `rows.length` equals `header.computed.recordCount` and is at most
      `floor(input.length / computed record length)`, declared count `0xFFFFFFFF` returns.
    - **Property 3: Bounds safety**
    - **Validates: Requirements 8.4, 10.13, 10.14, 11.4, 11.8, 11.9**
  - [x] 15.4 P4 idempotence and input immutability
    - Create `packages/core/test/properties/idempotence.test.ts`. Two parses are deeply equal
      including diagnostic order; `bytes` and `memo` equal a pre-call copy afterward;
      re-writing the parsed table with the test writer and re-parsing gives the same rows.
    - **Property 4: Idempotence and input immutability**
    - **Validates: Requirements 11.6, 11.7**
  - [x] 15.5 P5 codepage stability
    - Create `packages/core/test/properties/codepage.test.ts`. For each codepage and
      `arbCodepageBytes(cp)`: text equals the independent table, same length, no `U+FFFD` for
      defined bytes. CP1252 undefined bytes give `U+FFFD` at exactly those positions and exactly
      one `DBF_CODEPAGE_UNMAPPABLE_BYTE` per field value through `parseDbf`. Each of the five
      language driver bytes decodes a `C` field through `parseDbf` to the table characters.
      `0x00` and unsupported driver bytes give `DBF_LANGUAGE_DRIVER_ABSENT` and
      `DBF_LANGUAGE_DRIVER_UNSUPPORTED` with `CP1252`. Output does not vary across repeated calls.
    - **Property 5: Codepage stability**
    - **Validates: Requirements 9.1, 9.2, 9.3, 9.4, 9.5**
  - [x] 15.6 P6 null discipline
    - Create `packages/core/test/properties/null-discipline.test.ts`. For every `null` value in
      valid and damaged files: an empty-form source has no diagnostic offset inside its bytes or
      at its pointer; any other `null` has a diagnostic inside its bytes or pointer, or a
      `MEMO_FILE_MISSING` for its column, or a column-level memo diagnostic. Layout for damaged
      files is re-derived independently of `src/`.
    - **Property 6: Null discipline**
    - **Validates: Requirements 3.9, 5.2, 5.4, 5.6, 5.8, 5.9, 10.1, 10.4, 10.5, 10.13, 12.1,
      12.2**
  - [x] 15.7 P7 subarray-padding equivalence
    - Create `packages/core/test/properties/subarray.test.ts`. Parsing `x` equals parsing
      `concat(a, x, b).subarray(a.length, a.length + x.length)`, for the DBF and the memo.
    - **Property 7: Subarray-padding equivalence**
    - **Validates: Requirements 11.5**
  - [x] 15.8 P8 declared-versus-computed reconciliation
    - Create `packages/core/test/properties/reconcile.test.ts`. Overridden declared values appear
      in `header.declared`; mismatch codes appear exactly when declared differs from computed, at
      offsets 4, 8, 10.
    - **Property 8: Declared-versus-computed reconciliation**
    - **Validates: Requirements 2.2, 2.3, 6.1, 6.2, 6.3, 6.4, 6.5, 6.6**
  - [x] 15.9 P9 remainder handling
    - Create `packages/core/test/properties/remainder.test.ts`. With and without EOF marker,
      0-3 trailing junk bytes, and a partial final record of length 1 to `recordLength - 1`,
      diagnostics follow R6.8 and the partial record is not in `rows`.
    - **Property 9: Remainder handling**
    - **Validates: Requirements 6.8, 7.1, 7.2**
  - [x] 15.10 P10 Clipper length selection
    - Create `packages/core/test/properties/clipper.test.ts`. Declared record length equal to
      plain, equal to extended, or neither: chosen widths, `DBF_FIELD_LENGTH_EXTENDED`
      presence, and `decimals: 0` follow R3.4.
    - **Property 10: Clipper length selection**
    - **Validates: Requirements 3.4, 3.5**

- [x] 16. Checkpoint: properties pass
  - Run `vitest --run`. Any failing property is a parser bug or a generator bug. Do not weaken a
    property to make it pass. If an invariant looks wrong, stop and ask the user.

- [x] 17. Named example tests, corpus, and static checks
  - [x] 17.1 Add named example tests for real-world quirks
    - Create `packages/core/test/quirks/*.test.ts`, one test per quirk, named for it, each
      asserting on `code`: `zero-byte-input`, `one-byte-input`, `clipper-c-field-over-255`,
      `foxpro-nullflags-without-visible-columns`, `dbase4-memo-flag-without-memo-column`,
      `eof-marker-followed-by-junk`, `cp1252-undefined-byte-0x81`, `vfp-header-without-backlink`,
      `declared-record-count-0xffffffff`, `no-fields-table`.
    - _Requirements: R2.1, R3.4, R3.9, R3.11, R6.1, R6.8, R9.4, R10.2, R11.8_
  - [x] 17.2 Add the "every registered code has a triggering test" check
    - Extend `packages/core/test/codes.test.ts`: a registry of `code -> test name` is produced
      at test time by a small helper that each test file calls (`covers('DBF_...')`), and the set
      equals `Object.keys(CODES)`. Add the missing triggers as tests under
      `packages/core/test/codes/` (one per uncovered code, input built with the writer or by
      hand).
    - _Requirements: testing.md "Rules", tech.md "Types"_
  - [x] 17.3 Create `packages/core/test/corpus/` and its runner
    - `test/corpus/*.bin` (small, synthetic) with a one-line `*.txt` note each, and
      `test/corpus/corpus.test.ts` running every file through the P3 assertions and P1 cuts. Seed
      it with cases for each hostile-field category: count `0xFFFFFFFF`, header length 0, record
      length 0, descriptor length 65535, missing terminator, memo block size 0. No real client
      data.
    - _Requirements: R11.1, R11.4, R11.8, testing.md "Generators"_
  - [x] 17.4 Add golden-file tests
    - Create `packages/core/test/golden/golden.test.ts` and `test/golden/*.json`: JSON of
      `parseDbf` output over fixed synthetic byte fixtures, compared byte-for-byte. Runs under
      Node via vitest. Browser and edge-runtime targets are added only if the user approves the
      dependencies (task 1).
    - _Requirements: R9.5, R11.7_
  - [x] 17.5 Finalize static checks
    - Confirm `deps.test.ts`, `forbidden.test.ts`, and the eslint rules from task 2 pass on the
      full tree. Confirm no `throw`, no raw `DataView` getter outside `src/bytes/`, no
      `Buffer`, `TextDecoder`, or `node:*` in `packages/core/src` or `packages/core/test`.
    - _Requirements: tech.md rules 1-4_

- [x] 18. Final checkpoint
  - Run `vitest --run`, `tsc --noEmit`, and `eslint .` for `packages/core`. Every requirement
    R1-R12 is covered by a task above. Ask the user if questions arise.

## Notes

- Task 1 gates only the items it lists. Tasks 2 to 10 do not depend on its answers, except the
  `DBF_CODEPAGE_UNMAPPABLE_BYTE` memo-offset rule used by 8.2 and 10.4 (default: DBF-prefixed
  code, buffer from the registry, revisited after the answer) and the defect guard in 11.1.
- 4.1 (reference data) has no code dependency and can run in parallel with 3.x.
- 17.2 depends on every code-producing task (6 to 11) and on the writer (13) for building inputs.

## Decisions

Recorded by task 1. Each answer is the user's.

1. `DBF_INTERNAL_ERROR`: approved. Register it in `codes.ts` and add the `parseDbf` defect guard
   (try/catch converting a defect to this diagnostic). Task 3.2 must include the code; task 11.1
   needs a separate guard sub-task. P3 and P5 assert the code never appears for generated input.
2. `Diagnostic` shape: confirmed. Five fields (`code`, `message`, `offset`, `expected`, `found`),
   `offset` required, no `severity`. Severity comes from `codes.ts`.
3. `MEMO_UNAVAILABLE` and `DBF_VERSION_UNSUPPORTED`: both stay out. Missing memo uses
   `MEMO_FILE_MISSING` (R10.1). dBASE Level 7 is not detected (RK4).
4. Unmappable bytes in memo text: use a separate code, `MEMO_CODEPAGE_UNMAPPABLE_BYTE`. Its
   `offset` is into the memo buffer. `DBF_CODEPAGE_UNMAPPABLE_BYTE` keeps its offset into the DBF
   buffer for `C` fields. Register the new code in `codes.ts` (task 3.2) with buffer `memo`;
   tasks 4.2, 8.2, 10.4, and 15.5 use it for memo text. Note: the code is not yet in
   `requirements.md`; add it there (R9.4 or R10.14) and in design.md section 8.
5. Exact decimal text for `N` and `F`: `number` only for now. Exact source text stays internal
   (task 8.3). No sidecar and no public change. Revisit with the verification report design.
6. Browser and edge golden-file dev dependencies: approved. Packages: `@vitest/browser`,
   `playwright` (browser target), `@edge-runtime/vm` (edge target). Add them to dev dependencies
   when task 17.4 is executed, not before. This extends the allowed list in `tech.md` for
   `packages/core` dev use only; update `tech.md`.

Recorded by task 18 (final checkpoint follow-up). Each answer is the user's.

7. Counts in `expected` and `found` are bare decimal numbers (`32`, not `32 bytes`), as R2.1
   and R6.4 specify. Applied to every diagnostic; golden files regenerated.
8. `O` and VFP `B` normalize `-0` to `0`, as `N`/`F` do. Specified as R4.7.
9. New code `DBF_NULLFLAGS_BIT_OUT_OF_RANGE` (warning, buffer dbf) for a nullable column whose
   null bit lies at or beyond the `_NullFlags` length. Specified as R3.12.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1", "2.1"] },
    { "id": 1, "tasks": ["2.2", "2.3"] },
    { "id": 2, "tasks": ["2.4", "3.1", "3.2"] },
    { "id": 3, "tasks": ["3.3", "4.1"] },
    { "id": 4, "tasks": ["3.4", "3.5", "4.2", "5.1"] },
    { "id": 5, "tasks": ["4.3", "5.2", "6.1"] },
    { "id": 6, "tasks": ["6.2", "8.1"] },
    { "id": 7, "tasks": ["6.3", "6.4", "8.2", "8.3", "8.4", "8.5", "8.6"] },
    { "id": 8, "tasks": ["7.1", "8.7", "8.8"] },
    { "id": 9, "tasks": ["7.2", "7.3", "9.1"] },
    { "id": 10, "tasks": ["9.2", "10.1"] },
    { "id": 11, "tasks": ["10.2", "10.3"] },
    { "id": 12, "tasks": ["10.4", "10.5"] },
    { "id": 13, "tasks": ["11.1"] },
    { "id": 14, "tasks": ["11.2", "12"] },
    { "id": 15, "tasks": ["13.1", "13.4"] },
    { "id": 16, "tasks": ["13.2", "13.3"] },
    { "id": 17, "tasks": ["13.5", "14.1", "14.2"] },
    { "id": 18, "tasks": ["15.1", "15.2", "15.3", "15.4", "15.5", "15.6", "15.7", "15.8", "15.9", "15.10"] },
    { "id": 19, "tasks": ["16"] },
    { "id": 20, "tasks": ["17.1", "17.2", "17.3", "17.4", "17.5"] },
    { "id": 21, "tasks": ["18"] }
  ]
}
```

