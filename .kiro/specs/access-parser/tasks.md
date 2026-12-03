# Implementation Plan: Access parser

## Overview

Source of truth: `requirements.md` (R1-R18, Interface, Assumptions 1-7). Architecture, module
layout, signatures, Properties 1-7, and the registries: `design.md`, including its resolution of
"Open design questions" 1 and 2 (per-table diagnostic attribution via `AccessTable.diagnostics`,
and a shared `buildReportFromGeneric` extracted from `report/build.ts`). Constraints:
`.kiro/steering/` (`tech.md`, `testing.md`, `format-archaeology.md`, `product.md`).

Scope: `packages/core` only. Out of scope here: CLI, MCP server, web app, deployment, writing
`.mdb`/`.accdb`, forms/reports/macros/VBA, queries, relationships, complex column values,
password derivation, `BIGINT`/`EXTDATETIME` decoding.

Phasing (R18.1, design.md "Phasing and risks"): build and test against Jet4 first, then add Jet3,
then add Ace-specific detection and encryption handling. The task order below follows that
sequence; Jet3 and Ace tasks extend already-written Jet4 functions rather than duplicating them.

This spec amends existing files from prior specs (`codes.ts`, `report/types.ts`, `src/index.ts`,
`bytes/read.ts`, and extracts a shared decimal-formatting helper out of `dbf/fields/binary.ts`,
plus a `buildReportFromGeneric` extraction from `report/build.ts`); every task touching one of
these calls it out explicitly, and every such task must leave existing DBF tests passing
unchanged (R17.1).

Conventions for every task:

- TypeScript `strict`. No `any`, `as any` (a documented `@ts-expect-error` is allowed with a
  comment explaining why), no `@ts-ignore`. No `throw`. No `Buffer`, `TextEncoder`, `node:*`, or
  DOM globals in `packages/core/src` or `packages/core/test`.
- `DataView`/`Uint8Array` only for all multi-byte reads; every read names its endianness
  explicitly (`readU16LE`, `readU32BE`, and so on, extending `bytes/read.ts`).
- Tests assert on `Diagnostic.code` and not on `message` text.
- Property tests are written before their example tests (testing.md), tagged
  `// Feature: access-parser, Property N: <title>` immediately above the test, at a minimum of
  100 iterations.
- The test-only Access writer (`packages/core/test/access-writer/`) is never imported by `src/`
  and is excluded from `package.json`'s `files` list, same as `test/writer/`.
- All tasks, including test tasks, are required.

## Tasks

- [x] 1. Shared byte-level amendments
  - [x] 1.1 Add `readI16LE` and `readF32LE` to `bytes/read.ts`
    - Same bounds-checked pattern as the existing `readI32LE`/`readF64LE`: `check` the range,
      return `Read<number>`, no new pattern introduced.
    - _Requirements: R12 (INT, FLOAT column types)_
  - [x] 1.2 Write unit tests for `readI16LE` and `readF32LE`
    - Exercise a valid read, an out-of-range offset, and a truncated buffer, parallel to the
      existing `test/bytes/read.test.ts` cases for `readI32LE`/`readF64LE`.
    - _Requirements: R12_
  - [x] 1.3 Extract a shared decimal-formatting helper
    - New `bytes/decimal.ts` exporting a function that formats a signed integer magnitude
      (as a `bigint` or big-endian byte array) scaled by a fixed fraction-digit count into a
      decimal string, matching the exact formatting `dbf/fields/binary.ts`'s `Y` (currency)
      decoder already produces.
    - Update `dbf/fields/binary.ts` to call the extracted helper instead of its inline logic,
      with no change in output.
    - _Requirements: R12.1 (MONEY), design.md "Amendments to existing files" item 4_
  - [x] 1.4 Run the existing DBF currency tests unchanged
    - `test/dbf/fields/numeric.test.ts` and any `Y`-type coverage in `test/dbf/records.test.ts`
      must still pass byte-for-byte after the extraction, confirming no DBF behavior changed.
    - _Requirements: R17.1_

- [x] 2. Checkpoint - shared amendments compile and existing suite passes
  - Run `vitest --run`, `tsc --noEmit`, and `eslint .` for `packages/core`. The full existing
    dbf-parser and verification-report suites must pass unchanged. Ask the user if questions
    arise.

- [x] 3. Access type definitions and page abstraction
  - [x] 3.1 Create `access/types.ts`
    - `AccessDatabase`, `AccessTable` (including a `diagnostics: Diagnostic[]` field per design.md
      "Open design question 1"), `AccessColumn`, `AccessEngine`, `SkippedObject`, and
      `AccessValue` re-exported as exactly `DbfValue` from `dbf/types.ts` (R14.2), matching the
      normative `Interface` section of `requirements.md`.
    - _Requirements: Interface, R14, R15_
  - [x] 3.2 Create `access/page.ts`
    - `Page`, `pageAt`, `pageType` as `design.md` "Page abstraction" specifies: `pageAt` returns
      `null` when the page does not exist at all in the buffer; a short final page returns a
      `Page` whose `bytes.length < pageSize` rather than throwing or padding.
    - _Requirements: R13.4, format-archaeology.md "check offset + length"_
  - [x] 3.3 Write unit tests for `pageAt` and `pageType`
    - A full page, a short final page, a page number past the end of the buffer (`null`), and
      each page-type byte in the table design.md gives.
    - _Requirements: R13.4_

- [x] 4. Test-only Access writer, Jet4 shape
  - [x] 4.1 Create `test/access-writer/model.ts`
    - `TableSpec`, `ColumnSpec`, `RowSpec`, `CatalogRowSpec`, `LongValueSpec` types parallel to
      `test/writer/model.ts`'s DBF equivalents, parameterized by `engine: 'JET3' | 'JET4' |
      'ACE_2007' | ...` from the start (R18.1: one writer, parameterized, not three).
    - _Requirements: testing.md "test-only writer... never ships"_
  - [x] 4.2 Create `test/access-writer/writer.ts`
    - `writeAccess(spec)`: assembles Page 0 (engine name, format/sub-version bytes, header-masked
      region with a chosen database key and code page), Page 1 (minimal global usage map), Page 2
      (`MSysObjects` TDEF plus its data pages built from `CatalogRowSpec[]`), one TDEF page per
      table, and Data_Pages holding the table's rows, for the Jet4 (4096-byte page) layout only
      in this task.
    - _Requirements: design.md "Test-only Access writer"_
  - [x] 4.3 Create `test/access-writer/longvalue.ts`
    - `buildLongValue(spec)`: writes the three Long_Value forms (inline, single Lval_Page row,
      chained Lval_Page rows) the writer's Data_Page assembly calls into for `MEMO`/`OLE` columns.
    - _Requirements: R11.2-R11.4_
  - [x] 4.4 Write a writer self-check test
    - Assert the writer's own output has the expected page count, page-0 engine name bytes, and
      TDEF column count for a small fixed `TableSpec`, so a bug in the writer is caught before it
      is used as ground truth for parser tests.
    - _Requirements: testing.md_

- [x] 5. Database definition page and header mask
  - [x] 5.1 Implement `access/header.ts`
    - `parseDatabaseDefinitionPage`: length checks (R1.1, R1.6), engine-name comparison (R1.2),
      format/sub-version byte reads (R1.3-R1.5), the fixed 128-byte `HEADER_MASK` constant restated
      from the public Jackcess `BASE_HEADER_MASK` (first 126 bytes for Jet3, all 128 for Jet4/Ace,
      applied from offset `0x18`), mask removal into a fresh copy (R2.1), `databaseKey` and
      `codepage` field reads (R2.2, R2.3), and the unmasked `officeEncryptionDescriptorLength`
      read at absolute offset `0x299`.
    - _Requirements: R1, R2_
  - [x] 5.2 Write named example tests for truncation and engine detection
    - Zero-byte input, 1-byte input, each engine-name mismatch, each format byte R1.3 lists
      (including an unrecognized one), matching dbf-parser's own zero/one-byte convention.
    - _Requirements: R1.1, R1.2, R1.3, R1.6_
  - [x] 5.3 Write property test for header-mask round trip
    - **Property 5 (partial): header mask removal is its own inverse** — masking then unmasking
      the fixed region with the same key stream returns the original bytes, for any 126- or
      128-byte region.
    - **Validates: Requirements 2.1**

- [x] 6. Checkpoint - header parsing passes against the writer
  - Run `vitest --run`, `tsc --noEmit`, `eslint .`. Confirm `parseDatabaseDefinitionPage` reads
    back every field the writer wrote for a Jet4 fixture. Ask the user if questions arise.

- [x] 7. Encryption detection
  - [x] 7.1 Implement `access/encryption.ts`
    - `detectEncryption`: R3.1 (non-zero database key, any engine incl. Ace/Unknown), R3.2 (Ace non-zero encryption
      descriptor length), R3.3 (neither, proceed). Never computes an RC4 or AES key.
    - _Requirements: R3_
  - [x] 7.2 Write unit tests for each encryption branch
    - A zero-key Jet4 file (not encrypted), a non-zero-key Jet4 file (`MDB_DATABASE_ENCRYPTED` at
      `0x3E`), an Ace file and an Unknown-engine file with a non-zero key
      (`MDB_DATABASE_ENCRYPTED` at `0x3E`), an Ace file with a zero-length descriptor (not
      encrypted), an Ace file with a non-zero-length descriptor (`MDB_DATABASE_ENCRYPTED` at
      `0x299`).
    - _Requirements: R3.1, R3.2, R3.3, R3.4_
  - [x] 7.3 Write property test for encryption refusal and no page reads beyond page 0
    - **Property 6: Encryption refusal**
    - **Validates: Requirements 3.1, 3.2, 3.3**
    - Instrument `pageAt` in the test only to assert it is never called with `pageNumber >= 1`
      for a file `detectEncryption` marks encrypted.

- [x] 8. Row and column primitives shared by catalog and table reading
  - [x] 8.1 Implement `access/rows.ts` row-boundary and null-mask helpers
    - The row-offset-table lookup (shared between Data_Pages and Lval_Pages, per design.md "Long
      Value resolution"), deleted/overflow flag masks (`0x8000`/`0x4000`/`0x1FFF`), Null_Mask
      read for a given column count (R6.1), and the Jet4 2-byte / Jet3 1-byte-plus-jump-table
      variable-offset-table decode (R6.3).
    - _Requirements: R6.1, R6.3, R6.6, R6.7, R6.8_
  - [x] 8.2 Implement `decodeRow` and `decodeTable` in `access/rows.ts`
    - Dispatches each column through its `ColumnPlan.decode` closure (task 9), applies R6.2/R6.4
      (fixed columns read regardless of the row's declared count; a column beyond the row's own
      count is `null` with no diagnostic), R6.5 (bounds failure degrades to `null` plus
      `MDB_ROW_BOUNDS_INVALID`, continuing the row), and R6.6-R6.8 (deleted and overflow handling,
      including both flags set on one row). `decodeTable` first collects every overflow pointer
      target of the table (R6.10), then skips those slots as rows of their own whatever their
      deleted flag, reading them only through the pointer, so a relocated row is returned once and
      never counted as deleted (R6.11, R6.12). The TDEF `num_rows` is a declared count only,
      compared with the rows found (R5.7).
    - _Requirements: R6_
  - [x] 8.3 Write property test for truncation safety over row decoding
    - **Property 1: Truncation safety**
    - Extend `test/access-writer/` `RowSpec` with an overflow-target placement option: `unowned`
      (the current layout) and `owned-deleted` (target on a page the table owns, slot flag
      `0x8000`, original slot a 4-byte `0x4000` pointer, the Jackcess layout). The generator draws
      both placements.
    - **Validates: Requirements 13.1, 13.2, 13.3, 1.1, 1.6, 4.6, 5.6**

- [x] 9. Column type dispatch: numeric, boolean, datetime, text, guid
  - [x] 9.1 Implement `access/columns/boolean.ts`
    - `BOOL` read from the Null_Mask bit only (R8.1).
    - _Requirements: R8.1_
  - [x] 9.2 Implement `access/columns/numeric.ts`
    - `BYTE`, `INT`, `LONGINT`, `FLOAT`, `DOUBLE` as bounds-checked fixed-width little-endian
      reads; `MONEY` via the shared decimal helper (task 1.3) (R12.1); `NUMERIC` via the 1-byte
      sign plus 16-byte four-group-reversed magnitude, scaled by declared scale, bounded to
      0-28 digits (R12.2, R12.3).
    - _Requirements: R7 (numeric rows), R12.1, R12.2, R12.3_
  - [x] 9.3 Write unit tests for `NUMERIC` sign, scale, and overflow
    - A positive value, a negative value, scale 0, scale 28, and a magnitude that exceeds the
      28-digit bound (`MDB_NUMERIC_INVALID`).
    - _Requirements: R12.2, R12.3_
  - [x] 9.4 Implement `access/columns/datetime.ts`
    - `DATETIME`: float64 read, non-negative-fraction day/time split (R9.1), pure-arithmetic
      calendar conversion from the 1899-12-30 epoch (no `Date` object), millisecond formatting
      (R9.2), NaN/Infinite handling (R9.3).
    - _Requirements: R9_
  - [x] 9.5 Implement `access/codepage.ts`
    - `jet3CodepageFor` (reusing `dbf/codepage/driver.ts`'s mapping where codepage numbers
      coincide, R10.1), `decodeJet3Text` (reusing `dbf/codepage/decode.ts` directly), and
      `decodeJet4Text` (hand-written UCS-2LE decode with the `0xFF 0xFE` compressed-mode toggle,
      R10.3, and unpaired-surrogate substitution, R10.5).
    - _Requirements: R10.1, R10.2, R10.3, R10.4, R10.5_
  - [x] 9.6 Implement `access/columns/text.ts`
    - `TEXT` dispatch to `access/codepage.ts` by engine (Jet3 vs Jet4/Ace), shared by the
      Long_Value `MEMO` path (task 10).
    - _Requirements: R10.1, R10.2_
  - [x] 9.7 Implement `access/columns/guid.ts`
    - `REPID`: 4-2-2-8 byte-swap and braced-hyphenated-uppercase-hex formatting (R12.4).
    - _Requirements: R12.4_
  - [x] 9.8 Write property test for round-trip fidelity across column types
    - **Property 2: Round-trip fidelity**
    - Extend `test/access-writer/` `ColumnSpec` with `storage: 'fixed' | 'variable'`, setting TDEF
      column flag bit `0x01` to match; `NUMERIC` defaults to variable (the Jackcess default) and
      the generator also draws fixed. Write `BIGBINARY` as plain declared-length bytes with no
      Long_Value header. The generator draws overflow rows in both target placements (task 8.3);
      each written row reads back once and the deleted count equals the writer's deleted rows.
    - **Validates: Requirements 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 7.1, 8.1, 9.1, 9.2, 10.1, 10.2, 10.3, 10.6, 11.2, 11.3, 11.4, 11.6, 12.1, 12.2, 12.4, 14.1, 14.3**
  - [x] 9.9 Write property test for codepage stability
    - **Property 5: Codepage stability**
    - **Validates: Requirements 10.1, 10.3, 10.4, 10.5**

- [x] 10. Long Value (memo/OLE) resolution
  - [x] 10.1 Implement `access/columns/longvalue.ts`
    - `parseLongValueHeader` (12-byte header, length/type-tag split, R11.1), `resolveLongValue`
      covering inline (R11.2), single-page (R11.3, reusing task 8.1's row-boundary helper), and
      chained (R11.4) forms, truncation handling (R11.5), and the compressed-text check applied
      to assembled bytes (R11.6).
    - _Requirements: R11_
  - [x] 10.2 Write unit tests for each Long_Value form and for truncation
    - Inline, single-page, chained (2+ links), and a chain that ends early
      (`MDB_LONG_VALUE_TRUNCATED` with the gathered-length `found` value).
    - _Requirements: R11.2, R11.3, R11.4, R11.5_
  - [x] 10.3 Implement `access/columns/unsupported.ts`
    - `BINARY`/`OLE`/`BIGBINARY` as copied raw bytes with `type: 'unknown'` and no diagnostic
      (R11.7); `BIGBINARY` reads the column's declared-length bytes from the area its fixed flag
      selects and is never parsed as a Long_Value header (R7.4); `COMPLEX` as the raw id plus
      `MDB_COLUMN_TYPE_UNSUPPORTED` (R7.3, Assumption 3);
      `BIGINT`/`EXTDATETIME` as raw bytes plus the same diagnostic (R7.3, Assumption 4); any other
      byte as raw bytes plus `MDB_COLUMN_TYPE_UNKNOWN` (R7.2).
    - _Requirements: R7.2, R7.3, R11.7_
  - [x] 10.4 Implement `access/columns/index.ts`
    - `planColumn`: the dispatch table mapping `RawColumnHeader.sourceType` to a `ColumnPlan`
      built from tasks 9 and 10's decoders, per the type table in Requirement 7.
    - _Requirements: R7.1_
  - [x] 10.5 Write unit test for the full Requirement 7 type table
    - One column of each source type byte in the table, asserting `normalizedType` and the
      decode function selected, including the three unsupported/unknown branches.
    - _Requirements: R7_

- [x] 11. Checkpoint - column and Long Value decoding pass against the writer
  - Run `vitest --run`, `tsc --noEmit`, `eslint .`. Confirm every column type the writer can
    produce round-trips through `planColumn` and `decodeRow`. Ask the user if questions arise.

- [x] 12. Table definition (TDEF) parsing
  - [x] 12.1 Implement `access/tdef.ts`
    - `parseTableDefinition`: per-version TDEF header field reads (R5.1), `next_pg` chain
      following with the continuation-page-type check (R5.2), column header block and column
      name reads at the per-version byte offsets design.md's constants table gives (R5.3, R5.4),
      index block skipping by byte-length arithmetic only (R5.5), and truncated-TDEF degradation
      (R5.6). Fixed versus variable storage for every column comes from the column flags byte bit
      `0x01`, never from the type code (R6.9); `planColumn` uses that bit.
    - _Requirements: R5_
  - [x] 12.2 Write unit tests for TDEF parsing
    - A single-page TDEF, a TDEF spanning two pages via `next_pg`, a `next_pg` pointing at a
      non-TDEF page (`MDB_TDEF_CHAIN_BROKEN`), and a TDEF truncated mid-column-block
      (`MDB_TDEF_TRUNCATED`).
    - _Requirements: R5.1, R5.2, R5.6_
  - [x] 12.3 Write property test for bounds safety over TDEF parsing
    - **Property 3: Bounds safety**
    - **Validates: Requirements 6.5, 11.5, 13.4, 13.5, 5.2, 4.4**

- [x] 13. Page usage maps and table page discovery
  - [x] 13.1 Implement `access/usagemap.ts`
    - `readUsageMap` (type 0 inline, type 1 reference, per the bitmap layout design.md
      describes), `iterateTablePages` using it, with the page-type-and-`tdef_pg`-matching linear
      scan fallback bounded by `src.length / pageSize` (R4.4). The map's start page is used as
      stored, with no multiple-of-8 alignment assumed (R4.7).
    - _Requirements: R4.4_
  - [x] 13.2 Write unit tests for both map types and the fallback
    - A type-0 map, a type-1 map with two reference pages, and a deliberately unreadable map that
      exercises the fallback scan (`MDB_USAGE_MAP_UNREADABLE`).
    - _Requirements: R4.4_

- [x] 14. System catalog and object classification
  - [x] 14.1 Implement `access/catalog.ts`
    - `readSystemCatalog` (Page 2 fixed location, R4.1; reuses `tdef.ts` and `rows.ts` to read
      `MSysObjects`' four needed columns, R4.2) and `classify` (the `Type`/`Flags` bitmask rules
      of R4.3, using the three constants copied from Jackcess's `DatabaseImpl`).
    - _Requirements: R4.1, R4.2, R4.3, R4.6_
  - [x] 14.2 Write unit tests for classification
    - A `Type` 1 row with no system/hidden flags (table), one with `0x80000000` set (system
      table, skipped), one with `0x08` set (hidden, skipped), one of each `Type` 4/5/6/other
      (skipped with the matching `SkippedObject.type`), and an unreadable Page 2
      (`MDB_SYSTEM_CATALOG_UNREADABLE`).
    - _Requirements: R4.2, R4.3, R4.6_

- [x] 15. Checkpoint - catalog, TDEF, and usage maps pass against a multi-table writer fixture
  - Run `vitest --run`, `tsc --noEmit`, `eslint .`. Build one writer fixture with at least two
    User_Tables and one row of each skipped `Type`, and confirm `readSystemCatalog` and `classify`
    together produce the expected table/skip split. Ask the user if questions arise.

- [x] 16. Top-level Jet4 parser
  - [x] 16.1 Implement `access-parse.ts`
    - `parseAccess`: the pipeline design.md's "Top-level parser" section gives — header, then
      encryption check, then system catalog, then per-table TDEF and row decoding, assembling
      `AccessDatabase` with `AccessTable.diagnostics` populated per table (design.md "Open design
      question 1", resolved as a field on `AccessTable`) and `skippedObjects` populated per R4.5,
      `R15`. Top-level `try`/`catch` guard returning `MDB_INTERNAL_ERROR` at offset 0 (R13.8).
    - _Requirements: R1, R3, R4, R5, R6, R13, R14, R15, Interface_
  - [x] 16.2 Write unit tests for the end-to-end Jet4 pipeline
    - A writer fixture with multiple tables, mixed column types, deleted and overflow rows, and
      at least one skipped object, asserting the full `AccessDatabase` shape.
    - _Requirements: R14, R15_
  - [x] 16.3 Write property test for idempotence and input immutability
    - **Property 4: Idempotence and input immutability**
    - **Validates: Requirements 13.6**

- [x] 17. Checkpoint - Jet4 parsing is feature-complete
  - Run `vitest --run`, `tsc --noEmit`, `eslint .`. All of Properties 1-4 pass against Jet4-only
    writer output. Ask the user if questions arise before extending to Jet3.

- [x] 18. Jet3 support
  - [x] 18.1 Extend `test/access-writer/writer.ts` and `model.ts` for `engine: 'JET3'`
    - 2048-byte pages, 18-byte column header blocks, 1-byte row column-count field and
      variable-offset entries, the jump table for rows of 256 bytes or more. The `storage` option
      and both overflow-target placements added in tasks 8.3 and 9.8 apply to Jet3 output too.
    - _Requirements: testing.md "Compose arbitraries"_
  - [x] 18.2 Extend `access/tdef.ts`, `access/rows.ts`, and `access/columns/index.ts` for Jet3
    - The per-version branches these files already parameterize by `DatabaseHeader.engine` (no
      new files; `engine === 'JET3'` selects the 18-byte column block size, 1-byte row fields,
      and jump-table decode already designed into `access/rows.ts`'s R6.3 implementation).
    - _Requirements: R1.4, R5.3, R6.1, R6.3_
  - [x] 18.3 Extend `access/header.ts`'s mask-length selection for Jet3 (126 bytes vs 128)
    - _Requirements: R2.1_
  - [x] 18.4 Write unit tests for Jet3-specific byte layouts
    - A Jet3 TDEF (18-byte column blocks), a Jet3 row with a jump table (256+ byte row), and a
      Jet3 row without one (under 256 bytes).
    - _Requirements: R5.3, R6.3_
  - [x] 18.5 Write property test for Jet3 round-trip fidelity
    - Re-runs Property 2 (task 9.8) against `engine: 'JET3'` writer output, confirming the same
      property holds for the Jet3 byte layout.
    - **Validates: Requirements 6.1, 6.2, 6.3, 7.1, 14.1**

- [x] 19. Checkpoint - Jet3 and Jet4 both pass
  - Run `vitest --run`, `tsc --noEmit`, `eslint .`. Ask the user if questions arise before adding
    Ace-specific behavior.

- [x] 20. Ace-specific additions
  - [x] 20.1 Extend `access/header.ts`'s format-byte dispatch for `0x02`-`0x06`
    - `ACE_2007`/`ACE_2010`/`ACE_2016`/`ACE_2019` per R1.3; confirms the Ace page layout already
      matches Jet4 in every other reader (no new page/row/TDEF code needed beyond the format-byte
      mapping itself, per requirements.md's "Jet4 and Ace share page layout... except where this
      document says otherwise").
    - _Requirements: R1.3_
  - [x] 20.2 Extend `test/access-writer/writer.ts` for Ace format bytes and the encryption
        descriptor field
    - Writes a non-zero-length Office-encryption descriptor at offset `0x299` when the spec asks
      for an "encrypted Ace" fixture (task 7.2/7.3 already consume this).
    - _Requirements: R3.2, design.md "Ace output"_
  - [x] 20.3 Write unit tests for each Ace format byte
    - One fixture per `0x02`, `0x03`, `0x05`, `0x06`, confirming `version.engine` and `pageSize`
      (R1.3, R1.4).
    - _Requirements: R1.3, R1.4_

- [x] 21. Checkpoint - Jet3, Jet4, and Ace all pass
  - Run `vitest --run`, `tsc --noEmit`, `eslint .`. Ask the user if questions arise before moving
    to the report layer.

- [x] 22. Codes, export surface, and Report type amendments
  - [x] 22.1 Add every `MDB_*` code to `codes.ts`
    - One entry per code referenced in R1-R13, each with `buffer: 'dbf'` (the sole-buffer tag
      reused for Access per design.md "Amendments to existing files" item 2) and a `requirement`
      string naming its criterion.
    - _Requirements: R1-R13 (every MDB_* code), design.md amendment 2_
  - [x] 22.2 Amend `report/types.ts`: extend `SourceFormat`
    - `SourceFormat` becomes `'DBF' | 'ACCESS'`. No other existing field in `report/types.ts`
      changes shape or meaning (R17.1).
    - _Requirements: R16.2, R17.1, R17.2_
  - [x] 22.3 Amend `src/index.ts`: add the new exports
    - `exhumeAccess`, `AccessDatabase`, `AccessTable`, `AccessColumn`, `AccessValue`,
      `AccessExhumation`, `AccessFileReport`, removing nothing already exported.
    - _Requirements: R17.3_
  - [x] 22.4 Run the existing `test/codes.test.ts` and `test/static/exports.test.ts` unchanged
    - Confirms the new `MDB_*` codes satisfy the existing registry-coverage checks and that
      nothing already exported from the root was removed.
    - _Requirements: R17.1, R17.3_

- [x] 23. Extract `buildReportFromGeneric` and add Access-compatible normalized types to checks
  - [x] 23.1 Refactor `report/build.ts` to expose `buildReportFromGeneric`
    - `buildReportFromGeneric(generic: GenericTable, input: ReportInput): Report`, called by the
      existing `buildReport(result, input)` (which still calls `dbfTableToGeneric` first, then
      delegates) with no change to `buildReport`'s exported signature or behavior.
    - _Requirements: design.md "Open design question 2"_
  - [x] 23.2 Run the full existing `verification-report` test suite unchanged
    - Every test in `test/report/**` must still pass exactly as before the refactor (R17.1).
    - _Requirements: R17.1_
  - [x] 23.3 Add `decimal` and `guid` to `report/checks.ts`'s `PERMITTED` table
    - `decimal: ['string']`, `guid: ['string']`, so `checkValuesMatchNormalizedType` has a
      defined expectation for the two new Access-only normalized types.
    - _Requirements: design.md "Open design question 3"_
  - [x] 23.4 Write a unit test confirming the DBF `PERMITTED` entries are unchanged
    - Snapshot the table's existing DBF-relevant keys before and after the addition.
    - _Requirements: R17.1_

- [x] 24. Checkpoint - report-layer amendments pass, DBF reports unaffected
  - Run `vitest --run`, `tsc --noEmit`, `eslint .`. Ask the user if questions arise.

- [x] 25. Access report adapter and file-level report
  - [x] 25.1 Implement `report/access-adapter.ts`
    - `accessTableToGeneric(table: AccessTable): GenericTable`, parallel to `dbf-adapter.ts`:
      transposes rows into per-column values, copies `deleted`, `declaredRowCount`/
      `computedRowCount` from `table.header`, `hasDeletionConcept: true`.
    - _Requirements: R16.1_
  - [x] 25.2 Implement `report/access-file-report.ts`
    - `buildAccessFileReport(result, input)`: the `AccessFileReport` shape design.md specifies
      (`schemaVersion: 2`, reusing the shared `STATEMENT` constant, R16.2), the `ok: false` path
      (`outcome: 'UNREADABLE'`, empty `tableReports` is the caller's concern in `access-exhume.ts`,
      not this function's — this function only builds the file-level section, R16.3), and the
      top-level defect guard mirroring `buildReport`'s own (never throws).
    - _Requirements: R16.2, R16.3_
  - [x] 25.3 Write unit tests for `buildAccessFileReport`
    - An `ok: true` result with two tables and one skipped object, and an `ok: false` result
      (encrypted file), asserting the shape and the `UNREADABLE` path.
    - _Requirements: R16.2, R16.3_

- [x] 26. `exhumeAccess` entry point
  - [x] 26.1 Implement `access-exhume.ts`
    - `exhumeAccess(bytes)`: calls `parseAccess`, hashes `bytes`, builds the file report via task
      25.2, and for an `ok: true` result maps each `AccessTable` through `accessTableToGeneric`
      (task 25.1) and `buildReportFromGeneric` (task 23.1) into `tableReports: Report[]` in table
      order (R16.1, R16.4, R16.5); top-level `try`/`catch` guard mirroring `exhumeDbf`'s own.
    - _Requirements: R16.1, R16.3, R16.4, R16.5_
  - [x] 26.2 Write property test for multi-table report parity
    - **Property 7: Multi-table report parity**
    - **Validates: Requirements 16.5, 16.1, 16.4**

- [x] 27. Real-sample verification against `samples/access/`
  - New `packages/cli/test/access-samples.test.ts`, not `packages/core/test`: `packages/cli/test`
    may use `node:fs`/`node:path` and already depends on `@exhumed/core`, while core tests keep
    the no-`Buffer`, no-`node:*` rule from testing.md unchanged. Read each file under
    `samples/access/` and call only the public `parseAccess`/`exhumeAccess` API.
  - Assert the table names and row counts recorded in `samples/README.md`'s "Independent
    validation" table: `access-examples/Access_Example_VBA.accdb` (11 user tables, including the
    empty `tblContacts` and `tblFileList`), `jackcess/testV1997.mdb` (Jet3), `test2V2000.mdb`,
    `overflowTestV2000.mdb`, `testTurkishV2003.mdb` (including the Turkish-named table, whose name starts with U+0130 LATIN CAPITAL LETTER I WITH DOT ABOVE), the Ace
    `testV2007.accdb` and `testEmoticonsV2010.accdb` (emoticon/unicode text), and
    `unsupportedFieldsTestV2007.accdb`. Those counts come from mdbtools 1.0.1 and are an
    independent oracle, not Exhumed output; do not regenerate them from the parser.
  - For `unsupportedFieldsTestV2007.accdb`, where the parser supports the column type, assert the
    `MDB_COLUMN_TYPE_UNSUPPORTED` warning (R7.3); in every case assert no silent skipping: every
    table named in `samples/README.md` is present and every row of `Test` (3) is returned, with
    unsupported columns carried as raw values rather than dropped.
  - For every Ace sample, assert `encrypted: false` and no `MDB_DATABASE_ENCRYPTED`. None of the
    samples is encrypted, so a refusal shows the unverified `0x299` descriptor offset (design.md
    "Format cross-check against Jackcess") gives a false positive.
  - This is a separate, file-backed suite, not part of the synthetic writer-based property suite
    in `packages/core`; it does not replace or weaken Properties 1-7.
  - _Requirements: R4.2, R4.3, R4.5, R7.2, R7.3, R10, R14.1_

- [x] 28. Final checkpoint - full cross-environment verification
  - Run, each to its own log file with the exit code captured and echoed after the command:
    - `npm run test --workspace=@exhumed/core -- --run > /tmp/access-parser-vitest-node.log 2>&1; echo "vitest node exit: $?"`
    - `npm run test:browser --workspace=@exhumed/core > /tmp/access-parser-vitest-browser.log 2>&1; echo "vitest browser exit: $?"`
      (the `edge` project already runs as part of the default `vitest --run` above, per
      `vitest.config.ts`'s `projects` array; this line is the separate Playwright-backed browser
      target `test:browser` runs)
    - `npm run typecheck --workspace=@exhumed/core > /tmp/access-parser-tsc.log 2>&1; echo "tsc exit: $?"`
    - `npx eslint . > /tmp/access-parser-eslint.log 2>&1; echo "eslint exit: $?"`
    - `npx prettier --check . > /tmp/access-parser-prettier.log 2>&1; echo "prettier exit: $?"`
  - Every command must exit 0. On a non-zero exit, read the matching log file, fix the issue, and
    re-run only that command before proceeding. Ask the user if questions arise.
  - _Requirements: R13, R17, testing.md "Core tests must run with no Buffer and no node:*"_

## Notes

- All tasks, including test tasks, are required (testing.md: property tests come first).
- Design.md's "Open design questions" 1 and 2 are resolved in this plan as: (1) `AccessTable`
  gains a `diagnostics` field (task 3.1, 16.1), and (2) `report/build.ts` gains
  `buildReportFromGeneric` (task 23.1). Open design question 3 (the `PERMITTED` table addition) is
  resolved in task 23.3. If the user prefers a different resolution to any of the three, say so
  before task 3 (question 1), task 23 (questions 2 and 3) begins.
- Every task that touches `codes.ts`, `report/types.ts`, `report/build.ts`, `report/checks.ts`,
  `src/index.ts`, `bytes/read.ts`, or `dbf/fields/binary.ts` must leave the existing DBF and
  verification-report test suites passing unchanged (R17.1); the tasks above call this out at
  each such point.
- Checkpoints are placed after each phase (shared amendments, Jet4 feature-complete, Jet3 added,
  Ace added, report-layer amendments, report adapter) per R18.1's build order.
- Sample fixtures under `samples/` are separate from the synthetic writer-based suite and are not
  client data. `samples/README.md` records their provenance, licenses, and the independent
  mdbtools row counts used by task 27; `packages/core/test` keeps its synthetic, no-`Buffer`,
  no-`node:*` rule unchanged.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.3", "3.1", "3.2", "4.1"] },
    { "id": 1, "tasks": ["1.2", "1.4", "3.3", "4.2", "4.3"] },
    { "id": 2, "tasks": ["4.4"] },
    { "id": 3, "tasks": ["2"] },
    { "id": 4, "tasks": ["5.1"] },
    { "id": 5, "tasks": ["5.2", "5.3"] },
    { "id": 6, "tasks": ["6"] },
    { "id": 7, "tasks": ["7.1"] },
    { "id": 8, "tasks": ["7.2", "7.3", "8.1"] },
    { "id": 9, "tasks": ["8.2"] },
    { "id": 10, "tasks": ["8.3", "9.1", "9.2", "9.4", "9.5", "9.7"] },
    { "id": 11, "tasks": ["9.3", "9.6", "10.1", "12.1", "13.1"] },
    { "id": 12, "tasks": ["9.8", "9.9", "10.2", "10.3", "12.2", "13.2"] },
    { "id": 13, "tasks": ["10.4", "12.3"] },
    { "id": 14, "tasks": ["10.5"] },
    { "id": 15, "tasks": ["11"] },
    { "id": 16, "tasks": ["14.1"] },
    { "id": 17, "tasks": ["14.2"] },
    { "id": 18, "tasks": ["15"] },
    { "id": 19, "tasks": ["16.1"] },
    { "id": 20, "tasks": ["16.2", "16.3"] },
    { "id": 21, "tasks": ["17"] },
    { "id": 22, "tasks": ["18.1"] },
    { "id": 23, "tasks": ["18.2", "18.3"] },
    { "id": 24, "tasks": ["18.4", "18.5"] },
    { "id": 25, "tasks": ["19"] },
    { "id": 26, "tasks": ["20.1", "20.2"] },
    { "id": 27, "tasks": ["20.3"] },
    { "id": 28, "tasks": ["21"] },
    { "id": 29, "tasks": ["22.1", "22.2", "22.3"] },
    { "id": 30, "tasks": ["22.4", "23.1"] },
    { "id": 31, "tasks": ["23.2", "23.3"] },
    { "id": 32, "tasks": ["23.4"] },
    { "id": 33, "tasks": ["24"] },
    { "id": 34, "tasks": ["25.1", "25.2"] },
    { "id": 35, "tasks": ["25.3", "26.1"] },
    { "id": 36, "tasks": ["26.2"] },
    { "id": 37, "tasks": ["27"] },
    { "id": 38, "tasks": ["28"] }
  ]
}
```
