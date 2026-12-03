# DBF parser: requirements

Package: `packages/core`. Constraints from `.kiro/steering/tech.md` apply:
`Uint8Array` only, zero runtime dependencies, never throws, returns
`ParseResult<DbfTable>`.

Out of scope: writing DBF, index files (`.ndx`, `.mdx`, `.cdx`), encryption,
VFP `V`/`Q`/`W` types (read as `unknown`, see R3.7).

> Note, 2026-12-02: `parseDbf` now lives in `packages/core/src/dbf-parse.ts` and is no longer
> exported from the package root. The root exports `exhumeDbf`, which returns the table together
> with a verification report (verification-report spec, Assumption 2). Text below that places
> `parseDbf` in `src/index.ts` records the original design.

## Interface

```ts
parseDbf(bytes: Uint8Array, memo?: Uint8Array): ParseResult<DbfTable>
```

- `memo` is the sidecar bytes (`.dbt` or `.fpt`). Core never finds files. The memo
  format follows the DBF family: `DBASE_III`, `DBASE_IV`, `UNKNOWN` use `.dbt`;
  `FOXPRO_2`, `VFP` use `.fpt`.
- "Result" means a `ParseResult`. `ok: false` is a result.
- Clipper files carry the same version bytes as dBASE III and are read as `DBASE_III`.

```ts
interface DbfTable {
  version: { byte: number; family: 'DBASE_III' | 'DBASE_IV' | 'FOXPRO_2' | 'VFP' | 'UNKNOWN' };
  header: {
    declared: { recordCount: number; headerLength: number; recordLength: number };
    computed: { recordCount: number; headerLength: number; recordLength: number };
    languageDriver: number;
    codepage: 'CP437' | 'CP850' | 'CP1252' | 'CP852' | 'CP866';
  };
  columns: DbfColumn[];
  rows: { deleted: boolean; values: DbfValue[] }[];
}
interface DbfColumn {
  index: number;            // position in `columns`; hidden columns are not counted
  name: string;
  sourceType: string;       // raw descriptor type character
  type: 'string' | 'number' | 'float' | 'boolean' | 'date' | 'datetime'
      | 'memo' | 'integer' | 'double' | 'currency' | 'unknown';
  length: number; decimals: number;
  nullable: boolean;        // VFP null flag, descriptor byte 18 & 0x02
}
type DbfValue = string | number | boolean | Uint8Array | null;
```

Value encodings: `date` is `YYYY-MM-DD`. `datetime` is `YYYY-MM-DDTHH:MM:SS.mmm`
with no zone. `currency` is a decimal string with exactly 4 fraction digits.
`rows[i].values[j]` corresponds to `columns[j]`.

## R1. Version classification

- R1.1 WHEN byte 0 is `0x03` or `0x83` THEN the parser SHALL set family `DBASE_III`.
- R1.2 WHEN byte 0 is `0x04`, `0x7B`, `0x8B`, or `0x8E` THEN the parser SHALL set family `DBASE_IV`.
- R1.3 WHEN byte 0 is `0x02`, `0xF5`, or `0xFB` THEN the parser SHALL set family `FOXPRO_2`.
- R1.4 WHEN byte 0 is `0x30`, `0x31`, or `0x32` THEN the parser SHALL set family `VFP`.
- R1.5 WHEN byte 0 is any other value THEN the parser SHALL set family `UNKNOWN`, emit
  `DBF_VERSION_UNKNOWN` at offset 0, and continue with the `DBASE_III` rules for header
  length (no 263-byte backlink), memo pointers (ASCII), and memo format (`.dbt`).
- R1.6 The parser SHALL return the raw version byte in `version.byte`.

## R2. Header fields

- R2.1 WHEN the input has fewer than 32 bytes, including 0 and 1 byte, THEN the parser SHALL
  return `ok: false` with `DBF_HEADER_TRUNCATED`, offset equal to the input length, expected
  `32`, found the input length.
- R2.2 The parser SHALL read record count as uint32 little-endian at offset 4, header length as
  uint16 little-endian at offset 8, record length as uint16 little-endian at offset 10, and
  the language driver byte at offset 29.
- R2.3 The parser SHALL report these three declared values in `header.declared`.

## R3. Field descriptors

- R3.1 The parser SHALL read 32-byte descriptors from offset 32 until a byte `0x0D` occurs at a
  descriptor boundary.
- R3.2 WHEN the input ends before a `0x0D` terminator or inside a descriptor THEN the parser
  SHALL return `ok: false` with `DBF_FIELD_DESCRIPTORS_UNTERMINATED`, offset at the end of the
  last complete descriptor.
- R3.3 The parser SHALL read the name from bytes 0-10 (up to the first NUL), the type from
  byte 11, the length from byte 16, the decimal count from byte 17, and flags from byte 18.
- R3.4 WHEN a `C` descriptor has a non-zero byte 17 THEN the parser SHALL compute two candidate
  record lengths: one with every such field's length as `byte16 + 256 * byte17` (Clipper
  extended), one with `byte16` only. WHEN the declared record length equals the plain
  candidate and not the extended one THEN `byte16` only SHALL be used. Otherwise the extended
  length SHALL be used and the parser SHALL emit `DBF_FIELD_LENGTH_EXTENDED` per affected
  field. Extended fields SHALL report `decimals: 0`. This chooses field widths only. Record
  stride is still computed (R6.5).
- R3.5 The parser SHALL compute each field's record offset by summing preceding lengths. It
  SHALL NOT use the displacement stored at descriptor bytes 12-15.
- R3.6 WHEN two columns have equal names under ASCII case-insensitive comparison THEN the parser
  SHALL keep both, in order, and emit `DBF_FIELD_NAME_DUPLICATE` at the later descriptor's
  offset. WHEN a name is empty THEN the parser SHALL keep it as `""` and emit
  `DBF_FIELD_NAME_EMPTY`.
- R3.7 WHEN the length is invalid for the type THEN the parser SHALL emit
  `DBF_FIELD_LENGTH_INVALID`, set the column type to `unknown`, and return each value as
  that field's raw bytes (`Uint8Array`, possibly empty). Invalid means: `L` not 1; `D` not 8;
  `I` not 4; `O`, `Y`, `T`, `@`, and VFP `B` not 8; any type with length 0. Memo columns
  (`M`, and `B` outside VFP) accept any non-zero length.
- R3.8 WHEN the type character is not in R4 (including lower-case letters, and `G`, `P`, `V`,
  `Q`, `W`) THEN the parser SHALL emit `DBF_FIELD_TYPE_UNKNOWN`, set the column type to
  `unknown`, and return raw bytes as in R3.7.
- R3.9 WHEN a VFP descriptor has name `_NullFlags` THEN the parser SHALL NOT emit it as a column,
  but its length SHALL count toward the record length. Bit `k` (least significant bit of
  byte 0 first) of its record bytes SHALL be the null flag of the `k`-th column whose
  descriptor byte 18 has `0x02` set. WHEN that bit is set THEN the value SHALL be `null`
  and no diagnostic SHALL be emitted.
- R3.10 WHEN the table has any `V`, `Q`, or `W` column and a `_NullFlags` descriptor THEN the
  parser SHALL NOT apply null flags and SHALL emit `DBF_NULLFLAGS_UNRELIABLE`.
- R3.11 WHEN there are zero descriptors THEN the result SHALL be `ok: true` with zero columns,
  computed record length 1, rows from R6.3, and `DBF_NO_FIELDS` at offset 32.
- R3.12 WHEN R3.9 assigns a column a null-flag bit `k` and `k` is at or beyond `8 * L`, where `L`
  is the `_NullFlags` field length, THEN the parser SHALL decode that column without a null
  flag, keep `nullable: true`, and emit `DBF_NULLFLAGS_BIT_OUT_OF_RANGE` at the column's
  descriptor offset with `expected` `8 * L` and `found` `k`. One diagnostic per column. R3.10
  takes precedence: when null flags are not applied, this code SHALL NOT be emitted.

## R4. Type mapping

| Source | Normalized | Non-null value |
|---|---|---|
| `C` | `string` | `string` |
| `N` | `number` | `number` |
| `F` | `float` | `number` |
| `L` | `boolean` | `boolean` |
| `D` | `date` | `string` |
| `M` | `memo` | `string` or `Uint8Array` |
| `I` | `integer` | int32 little-endian, `number` |
| `B` | VFP: `double`. Other families: `memo` (dBASE IV binary memo) | VFP: float64 LE |
| `O` | `double` | float64 LE, `number` |
| `Y` | `currency` | int64 LE divided by 10000, `string` |
| `T`, `@` | `datetime` | `string` |

Any column may yield `null` as defined in its own section and R3.9.

- R4.1 WHEN a descriptor has a source type from the table THEN the parser SHALL set `type` as
  shown (with the `B` split by family) and keep the original character in `sourceType`.
- R4.2 The parser SHALL decode types by descriptor alone. It SHALL NOT reject or warn about
  `I`, `Y`, `T`, `@`, `O` because of the file's family.
- R4.3 WHEN a `T` or `@` value has Julian day 0 and milliseconds 0, or all 8 bytes are `0x20`,
  THEN the value SHALL be `null` with no diagnostic. Otherwise the value is the Julian day
  (int32 LE, first 4 bytes) plus milliseconds since midnight (int32 LE, last 4 bytes).
- R4.4 WHEN a `T` or `@` Julian day is outside 1721426 to 5373484 (0001-01-01 to 9999-12-31),
  or milliseconds are above 86399999 THEN the value SHALL be `null` and the parser SHALL emit
  `DBF_DATETIME_INVALID`. This includes day 0 with non-zero milliseconds.
- R4.5 WHEN an `I`, `Y`, `O`, `B` (VFP) value is all zero bytes THEN the value SHALL be `0`
  (`"0.0000"` for `Y`). These types have no empty form.
- R4.6 WHEN an `O` or `B` (VFP) value is NaN or infinite THEN the value SHALL be `null` and the
  parser SHALL emit `DBF_DOUBLE_NONFINITE`.
- R4.7 WHEN an `O` or `B` (VFP) value is `-0` (sign bit only, `00 00 00 00 00 00 00 80`) THEN the
  value SHALL be `0`, with no diagnostic, as for `N` and `F` (R5.3).

## R5. Text and ASCII-numeric values

- R5.1 For a `C` field the parser SHALL remove the trailing run of `0x20` and `0x00` bytes and
  keep everything before it, including embedded NULs. A field that is entirely padding SHALL
  yield `""`, never `null` (except under R3.9).
- R5.2 WHEN an `N` or `F` field contains only `0x20` and `0x00` bytes THEN the value SHALL be
  `null` with no diagnostic.
- R5.3 After trimming `0x20` and `0x00` from both ends, an `N` value SHALL match
  `[+-]?(\d+\.?\d*|\.\d+)`, and an `F` value SHALL also allow an `[eE][+-]?\d+` suffix.
  A match SHALL yield a number. `-0` SHALL yield `0`. `0` and `0.00` SHALL yield `0`.
- R5.4 WHEN the trimmed text does not match R5.3 (including `.`, `-`, and `*` overflow fill)
  THEN the value SHALL be `null` and the parser SHALL emit `DBF_NUMERIC_INVALID` with the
  raw text in `found`.
- R5.5 WHEN a match has more than 15 digits after removing leading zeros, the sign, and the
  decimal point THEN the parser SHALL emit `DBF_NUMERIC_PRECISION_LOSS` with the raw text in
  `found`, and the value SHALL still be returned.
- R5.6 WHEN a `D` field is 8 bytes all `0x20`, all `0x00`, or all ASCII `0` THEN the value SHALL
  be `null` with no diagnostic.
- R5.7 WHEN a `D` field is 8 ASCII digits forming a valid calendar date THEN the value SHALL be
  `YYYY-MM-DD`.
- R5.8 WHEN a `D` field is anything else (including `00000101` and mixed spaces and zeros)
  THEN the value SHALL be `null` and the parser SHALL emit `DBF_DATE_INVALID` with the raw
  text in `found`. The parser SHALL NOT return a zero date.
- R5.9 WHEN an `L` field is `T`, `t`, `Y`, or `y` THEN the value SHALL be `true`. WHEN it is `F`,
  `f`, `N`, or `n` THEN `false`. WHEN it is `?`, `0x20`, or `0x00` THEN `null` with no
  diagnostic. WHEN it is any other byte THEN `null` and `DBF_LOGICAL_INVALID`.

## R6. Declared versus computed lengths

- R6.1 The parser SHALL compute header length as the offset after the `0x0D` terminator. For
  `VFP`, WHEN the declared header length equals that offset THEN that offset SHALL be used.
  Otherwise the computed value SHALL be that offset plus 263 (the backlink area). The declared
  value is used only to pick between these two.
- R6.2 The parser SHALL compute record length as 1 plus the sum of all descriptor lengths
  (including hidden `_NullFlags`), after R3.4.
- R6.3 The parser SHALL compute record count as
  `max(0, floor((input length - computed header length) / computed record length))`.
- R6.4 WHEN a declared header length, record length, or record count differs from its computed
  value THEN the parser SHALL emit `DBF_HEADER_LENGTH_MISMATCH`, `DBF_RECORD_LENGTH_MISMATCH`,
  or `DBF_RECORD_COUNT_MISMATCH` respectively, at offset 8, 10, or 4. `expected` SHALL be the
  computed value and `found` the declared value.
- R6.5 The parser SHALL use computed values for reading rows in every case, including a
  declared record length smaller or larger than the computed one, and a declared header
  length smaller than the terminator offset.
- R6.6 WHEN a declared and computed value are equal THEN the parser SHALL NOT emit the matching
  mismatch diagnostic.
- R6.7 WHEN the computed header length exceeds the input length THEN the result SHALL be
  `ok: true` with zero rows, and the parser SHALL emit `DBF_HEADER_TRUNCATED_BODY` at offset
  equal to the input length, `expected` the computed header length, `found` the input length.
  R6.4 and R6.6 apply independently of this diagnostic.
- R6.8 Let `p` be the offset after the last whole record (`computed header length + count * record
  length`) and `r = input length - p`. WHEN `r` is 0 THEN the parser SHALL emit
  `DBF_EOF_MARKER_MISSING` at `p` (amended 2026-12-02, see note below; the original text said
  "no diagnostic"). WHEN the byte at `p`
  is `0x1A` THEN it is the EOF marker (R7), and if `r > 1` the parser SHALL emit
  `DBF_TRAILING_BYTES` at `p + 1` with `found` the count `r - 1`. Otherwise the parser SHALL
  emit `DBF_RECORD_TRUNCATED` at `p`, `expected` the record length, `found` `r`, and SHALL NOT
  return the partial record.

## R7. EOF marker

- R7.1 WHEN `0x1A` is present at `p` (R6.8) THEN the parser SHALL NOT treat it as data and SHALL
  emit no diagnostic for it.
- R7.2 WHEN no `0x1A` is present and no bytes remain after the last whole record (`r` is 0) THEN
  the parser SHALL emit `DBF_EOF_MARKER_MISSING` at `p`. WHEN no `0x1A` is present and bytes
  remain, R6.8 applies (`DBF_RECORD_TRUNCATED`) and no marker diagnostic is emitted.

> Note (amended 2026-12-02, spec `eof-marker-and-offset-wording`): R6.8 and R7.2 originally
> required no diagnostic when `r` is 0 or when no `0x1A` is present. That is superseded: the
> workspace rule `format-archaeology` treats a missing EOF marker as a warning. The code
> `DBF_EOF_MARKER_MISSING` (warning, dbf, offset `p`) is emitted only when `r` is 0 and the
> header fits in the input.

## R8. Deletion flags

- R8.1 WHEN a record's first byte is `0x20` THEN the row SHALL have `deleted: false`.
- R8.2 WHEN it is `0x2A` THEN the row SHALL have `deleted: true` and SHALL remain in `rows`
  with all its values.
- R8.3 WHEN it is any other byte THEN the row SHALL have `deleted: false` and the parser SHALL
  emit `DBF_DELETION_FLAG_INVALID` at that record's offset with the byte in `found`.
- R8.4 `rows.length` SHALL equal `header.computed.recordCount` exactly. No row SHALL be dropped.

## R9. Codepages

- R9.1 WHEN the language driver is `0x01` THEN the codepage SHALL be `CP437`; `0x02` `CP850`;
  `0x03` `CP1252`; `0x64` `CP852`; `0x65` `CP866`.
- R9.2 WHEN the language driver is `0x00` THEN the codepage SHALL be `CP1252` and the parser
  SHALL emit `DBF_LANGUAGE_DRIVER_ABSENT` at offset 29.
- R9.3 WHEN the language driver is any other value THEN the codepage SHALL be `CP1252` and the
  parser SHALL emit `DBF_LANGUAGE_DRIVER_UNSUPPORTED` at offset 29 with the byte in `found`.
- R9.4 WHEN a byte has no mapping in the codepage (for CP1252: `0x81`, `0x8D`, `0x8F`, `0x90`,
  `0x9D`) THEN the parser SHALL substitute U+FFFD and emit `DBF_CODEPAGE_UNMAPPABLE_BYTE` at
  the first such byte's offset in the DBF. One diagnostic per field value, not per byte. For
  memo text the code is `MEMO_CODEPAGE_UNMAPPABLE_BYTE` (R10.15).
- R9.5 For each supported codepage, every byte that the codepage defines SHALL decode to the
  character in the published table, and no other.

## R10. Memo resolution

- R10.1 WHEN a table has at least one memo column and `memo` is `undefined` THEN the parser
  SHALL return `ok: true`, set every memo value to `null`, and emit one `MEMO_FILE_MISSING`
  per memo column (offset 0).
- R10.2 WHEN `memo` is provided and the table has no memo column THEN the parser SHALL emit
  `MEMO_FILE_UNUSED` at memo offset 0 and otherwise ignore it. The version byte's memo bit
  SHALL NOT affect memo resolution; only memo columns do.
- R10.3 The parser SHALL read a memo pointer as a uint32 little-endian when the family is `VFP`
  and the field length is 4, and as ASCII digits otherwise.
- R10.4 WHEN a pointer is blank (all `0x20` or `0x00`) or is zero THEN the memo value SHALL be
  `null` with no diagnostic.
- R10.5 WHEN an ASCII pointer is non-blank and not a non-negative integer THEN the value SHALL
  be `null` and the parser SHALL emit `MEMO_POINTER_INVALID` at the pointer's offset in the DBF.
- R10.6 For `.dbt` the block size SHALL be 512. A block starts at `pointer * 512`. WHEN the memo
  is shorter than 512 bytes THEN every memo value SHALL be `null` and one
  `MEMO_HEADER_TRUNCATED` per memo column SHALL be emitted at the memo length.
- R10.7 WHEN a `.dbt` block does not begin with `FF FF 08 00` THEN the text SHALL end at the
  first `0x1A 0x1A` pair (not including it). A lone `0x1A` is part of the text. WHEN no pair
  exists THEN the text SHALL extend to the end of the memo and the parser SHALL emit
  `MEMO_TERMINATOR_MISSING` at the block offset.
- R10.8 WHEN a `.dbt` block begins with `FF FF 08 00` (dBASE IV) THEN the data length SHALL be
  the uint32 little-endian at block offset 4, minus 8, and the data SHALL begin at block
  offset 8. WHEN that length field is below 8 THEN the value SHALL be `null` and the parser
  SHALL emit `MEMO_LENGTH_INVALID`.
- R10.9 For `.fpt` the block size SHALL be the uint16 big-endian at memo offset 6. A block
  starts at `pointer * blockSize`, with a 4-byte big-endian type, a 4-byte big-endian length,
  then the data.
- R10.10 WHEN the `.fpt` block size is 0, or the `.fpt` is shorter than 8 bytes, THEN every memo
  value SHALL be `null` and the parser SHALL emit one `MEMO_BLOCK_SIZE_INVALID` or
  `MEMO_HEADER_TRUNCATED` per memo column, at memo offset 6 or the memo length.
- R10.11 WHEN an `.fpt` block type is 1 THEN the value SHALL be the data decoded as text. WHEN
  the type is any other value THEN the value SHALL be the data as `Uint8Array` and the parser
  SHALL emit `MEMO_BLOCK_NOT_TEXT`.
- R10.12 WHEN a block's data length is 0 THEN the value SHALL be `""` for text and an empty
  `Uint8Array` for non-text, with no diagnostic. This differs from a blank pointer (R10.4).
- R10.13 WHEN a pointer targets an offset at or beyond the memo length, or a block's declared
  length extends beyond it THEN the parser SHALL emit `MEMO_POINTER_OUT_OF_RANGE` or
  `MEMO_BLOCK_TRUNCATED` and set the value to `null`. The parser SHALL NOT return partial data.
- R10.14 Offsets in `MEMO_` diagnostics refer to the memo buffer, except `MEMO_POINTER_INVALID`
  which refers to the DBF.
- R10.15 WHEN memo text contains a byte with no mapping in the table codepage (R9.4) THEN the
  parser SHALL substitute U+FFFD and emit `MEMO_CODEPAGE_UNMAPPABLE_BYTE` at the first such
  byte's offset in the memo buffer. One diagnostic per memo value, not per byte.

## R11. Truncation and robustness

- R11.1 For every valid file `F` and every `n` in `[0, F.length]`, `parseDbf(F.slice(0, n))`
  SHALL return a result and SHALL NOT throw.
- R11.2 WHEN `n` leaves the complete header and descriptors (through the `0x0D` terminator)
  THEN the result SHALL be `ok: true`, and `rows` SHALL equal the first `rows.length` rows of
  the full parse.
- R11.3 WHEN `n` leaves less than that THEN the result SHALL be `ok: false` with
  `DBF_HEADER_TRUNCATED` or `DBF_FIELD_DESCRIPTORS_UNTERMINATED`.
- R11.4 For any input, every diagnostic `offset` SHALL satisfy `0 <= offset <= length` of the
  buffer it refers to (R10.14).
- R11.5 Parsing `bytes` SHALL give a deeply equal result to parsing the same bytes as a
  `subarray` of a larger buffer padded on both sides with arbitrary bytes.
- R11.6 The parser SHALL NOT mutate `bytes` or `memo`.
- R11.7 WHEN called twice with equal inputs THEN the results SHALL be deeply equal.
- R11.8 For any input, `rows.length <= floor(input length / computed record length)`. WHEN the
  declared record count is `0xFFFFFFFF` THEN `rows.length` SHALL still equal the computed
  count and the call SHALL return.
- R11.9 Every diagnostic SHALL fill all five fields.
- R11.10 WHEN an internal defect is caught by the top-level guard THEN the parser SHALL return
  `ok: false` with `DBF_INTERNAL_ERROR` at offset 0. This code SHALL NOT appear for any
  generated input.

## R12. Null discipline

- R12.1 WHEN a value is `null` because the source is empty (R5.2, R5.6, R5.9 empty forms, R4.3
  empty form, R10.4, null flag) THEN no diagnostic SHALL reference that value's offset.
- R12.2 WHEN a value is `null` for any other reason (invalid, missing, out of range, unreadable)
  THEN at least one diagnostic SHALL carry an offset inside that value's bytes or its
  memo pointer, or one `MEMO_FILE_MISSING` for its column.

## Checks that are not properties

These are verified by lint, CI, or fixed tests, not by generated input.

- No `TextDecoder`, `Buffer`, or `node:*` in core (static check).
- Output is identical under Node, a browser, and an edge runtime (golden files in CI).
- Every code used exists in `src/codes.ts` and has a triggering test.
- Zero-byte and 1-byte inputs have named example tests (R2.1).

## Property test derivation

| Invariant | Criteria |
|---|---|
| Truncation safety | R2.1, R3.2, R6.7, R6.8, R11.1-R11.3 |
| Round-trip fidelity | R4, R5, R8, R10.6-R10.12, R12 |
| Bounds safety | R10.13, R11.4, R11.5, R11.8 |
| Idempotence | R11.6, R11.7 |
| Codepage stability | R9 |

Round-trip generators must avoid values the format cannot carry: `C` strings with trailing
spaces or NULs, and `null` in non-nullable columns. `C` has no null outside VFP nullable columns.

## Resolved decisions

- Header truncated inside the computed header area is `ok: true` with `DBF_HEADER_TRUNCATED_BODY`.
- Record stride is always computed. A wrong declared record length garbles rows. The mismatch
  warning is the only signal.
- `L` NUL is empty. A zero-length memo block is `""`.
- Clipper `C` fields over 255 bytes are read through the decimals byte (R3.4).
- Mismatch diagnostics use `expected` = computed, `found` = declared.
- A count or length in `expected` or `found` is a bare decimal number (`32`, not `32 bytes`).
  Descriptive text is used only where the value is not a single count.

## Open risks

Full register with status and follow-up work: `risks.md`. Summary:

- R3.4 can misread a non-Clipper `C` field whose decimals byte holds junk, if the declared
  record length matches neither candidate.
- The EOF marker position is not used as evidence for the record count. A file with junk
  after `0x1A` that fills whole records will produce junk rows plus a count mismatch warning.
- `Diagnostic` has no source field. R10.14 encodes the buffer by code prefix.
- `.dbt` block size is fixed at 512. dBASE IV files that declare another size will not read
  correctly.
