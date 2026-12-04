# Requirements Document

## Introduction

Package: `packages/core`. Constraints from `.kiro/steering/tech.md` apply: `Uint8Array` and
`DataView` only, zero runtime dependencies, never throws, every public parser returns
`ParseResult<T>`.

Scope: read-only parsing of `.mdb` (Jet 3 "Access 97", Jet 4 "Access 2000-2003") and `.accdb`
(ACE "Access 2007" and later) database files into normalized tables plus a verification report,
following the pattern the `dbf-parser` and `verification-report` specs already established.
Tables only.

Out of scope, permanently: writing `.mdb`/`.accdb`, forms, reports, macros, VBA (`MSysAccessObjects`
and similar), queries (`MSysQueries`), indexes beyond identifying their existence, relationships
(`MSysRelationships`), replication columns, complex/multivalued/attachment/version-history columns
(`COMPLEX` type `0x12` and its supporting flat tables), Access security (`MSysACEs`), name maps,
password cracking or any attempt to recover or guess a database password. These object kinds are
recognized well enough to skip them safely; none of their contents is parsed.

Out of scope for this spec, revisit later: `BIGINT` (`0x13`, ACE only) and `EXTDATETIME` (`0x14`,
Access 2019+) column types are read as `unknown` with a diagnostic rather than decoded, pending a
later spec once real files carrying them are available for the test corpus (see "Phasing and
risks").

## Sources consulted

Microsoft has not published the Jet or ACE file formats; everything below is reverse-engineered.
Primary sources, both reproduced under their project licenses:

- mdbtools project, `HACKING.md`, read 2026-11-13:
  <https://github.com/mdbtools/mdbtools/blob/dev/HACKING.md> — page layout, page types, TDEF
  (table definition) block layout for Jet 3 and Jet 4, row layout (fixed/variable columns, null
  mask, jump table), memo/OLE (LVAL) page layout, page usage maps, the system catalog
  (`MSysObjects`), column type codes, column flags, text compression.
- fileformats.org, "Microsoft Access database" / "header, pages and rows", read 2026-11-13:
  <https://fileformats.org/data/database/access/pages/> — a condensed, cross-checked restatement
  of the mdbtools notes with additional detail on the database definition page's RC4 header mask
  and the forward-compatibility version/sub-version gate.
- Jackcess (pure-Java Access library) source, read at the `master` branch:
  `JetFormat.java` (per-version field offsets, the 128-byte `BASE_HEADER_MASK` RC4 key stream and
  its two slice lengths (126 for Jet3, 128 for Jet4/Ace), page sizes), `TableImpl.java` (row offset masks `0x1FFF`/`0x4000`/`0x8000`,
  overflow-row and deleted-row handling, var-column offset decoding, the `MAGIC_TABLE_NUMBER`
  structure tag `1625`), `ColumnImpl.java` (NUMERIC/MONEY/GUID/DATETIME/text decoding, text
  decompression), `DatabaseImpl.java` (`MSysObjects` column names, `SYSTEM_OBJECT_FLAGS`,
  `TYPE_TABLE`), `UsageMap.java`, `LongValueColumnImpl.java` (LVAL type tags `0x80`/`0x40`/`0x00`
  and the `0xC0000000` length/type mask). Jackcess is Apache-2.0 licensed; this spec and the
  design built on it restate facts, not source code.
- Yingtong Li, "Microsoft Access .accdb encryption and simple Python implementation" (2025-11-20):
  <https://yingtongli.me/blog/2025/11/20/accdb-encryption.html> — ACE password-based (Agile)
  encryption: unencrypted header page, AES-128-CBC per-page encryption keyed by a per-database
  master key, the non-standard block-key derivation (encoding key XOR page number) that Access
  uses in place of the plain MS-OFFCRYPTO segment number, and the detection rule (encoding key at
  header offset `0x3E` is all zero means unencrypted).

Content from these sources was rephrased for compliance with licensing restrictions; no more
than a sentence is quoted verbatim from any one source.

## Glossary

- **System**: the Access parser as a whole, exposed from `packages/core`.
- **Database_File**: the bytes of one `.mdb` or `.accdb` file, passed as a `Uint8Array`.
- **Page**: a fixed-size slice of Database_File. 2048 bytes for Jet 3, 4096 bytes for Jet 4 and
  ACE. Page 0 is the Database_Definition_Page.
- **Jet3**, **Jet4**, **Ace**: the three on-disk layouts this spec covers, selected by the format
  byte at header offset `0x14` (`0x00` Jet3; `0x01` Jet4; `0x02`-`0x06` Ace). Jet4 and Ace share
  page layout, row layout, and column types except where this document says otherwise; "Jet4"
  below means "Jet4 and Ace" unless a criterion names Ace specifically.
- **Database_Definition_Page**: Page 0. Holds the engine name, format byte, an RC4-header-masked
  region with the database key, code page, and (Jet4) creation date, and (Ace) the Office
  encryption descriptor.
- **Header_Mask**: the fixed 128-byte RC4 key stream applied to the masked region of the
  Database_Definition_Page, starting at file offset `0x18`. Jet 3 uses its first 126 bytes; Jet 4
  and Ace use all 128.
- **Database_Key**: the 4-byte little-endian value at masked offset `0x3E`. Zero means the
  Database_File carries no Jet/ACE page encryption. Non-zero means every Page after Page 0 is
  individually RC4-encrypted (Jet3/Jet4) or, for Ace, that the file may use Office password
  encryption instead (Requirement 3).
- **Table_Definition_Page** (**TDEF**): a Page of type `0x02` describing one table's columns,
  fixed/variable layout, and index count. May span multiple Pages through a next-page pointer.
- **Data_Page**: a Page of type `0x01` holding Rows belonging to one table, referenced by its
  TDEF page number.
- **Lval_Page**: a Page whose first four bytes spell `LVAL`, holding memo or OLE data that did not
  fit inline in a Row.
- **Row**: one record on a Data_Page, addressed by a 2-byte slot in the Page's row offset table.
  A Row slot's top bits mark it deleted (`0x8000`) or an overflow pointer (`0x4000`); the low 13
  bits (`0x1FFF`) are the byte offset within the Page.
- **System_Catalog**: the table `MSysObjects`, whose Table_Definition_Page is always Page 2. Lists
  every object (table, query, linked table, and others) by `Id` (TDEF page number for a table),
  `Name`, `Type`, and `Flags`.
- **User_Table**: a row of System_Catalog with `Type` `1` whose `Flags` has neither
  `0x80000000` nor `0x00000002` set (not a system object) and whose `ParentId` equals the `Id` of
  the Tables_Container (R4.8). The hidden bit `0x08` does not exclude a table; a hidden table is a
  User_Table (R4.9). System tables (`MSysObjects` itself, `MSysACEs`, `MSysQueries`, and others)
  are recognized and skipped, not parsed as data tables.
- **Tables_Container**: the System_Catalog row named `Tables` whose `ParentId` is `0x0F000000`.
  User_Tables are the `Type` `1` rows whose `ParentId` equals its `Id`.
- **Column**: one field definition inside a Table_Definition_Page: a type code, fixed or variable
  storage, length, and flags. See Requirement 7 for the type-code table.
- **Null_Mask**: the bitmask at the end of a Row, one bit per Column (including deleted ones),
  least-significant bit of the first byte first. `0` means null; for a `BOOL` Column the bit
  itself is the value (no separate storage).
- **Long_Value**: a memo (`MEMO`) or OLE (`OLE`) Column's stored content: inline in the
  Row, a single Row on a Lval_Page, or a chain of Lval_Page Rows, selected by a 2-bit tag in the
  Column's 12-byte in-Row header. `BIGBINARY` is not a Long_Value (R7.4).
- **Overflow_Target**: a Row slot that an overflow pointer (`0x4000`) in the same table names as the
  location of a relocated Row. The Row is read only through the pointer (R6.10, R6.11).
- **Access_Table**: the normalized output for one User_Table: columns, rows, and version/encoding
  metadata, structured in parallel with DBF's `DbfTable` (Requirement 14).
- **Access_Value**: a normalized cell value: `string | number | boolean | Uint8Array | null`, the
  same union DBF uses (`DbfValue`), so the generic report layer (`report/generic-table.ts`) needs
  no new value type.
- **Access_Database**: the normalized output for an entire Database_File: version/encoding
  metadata plus one Access_Table per User_Table (Requirement 15).
- **Encrypted_Header_Diagnostic**: the family of diagnostics raised when Database_Key is non-zero
  and the System cannot read page data as a result (Requirement 3).

## Assumptions

Decisions taken without asking, each reversible in review.

1. **Code prefix is `MDB_`, shared by `.mdb` and `.accdb`.** The workspace rule names `MDB_` as
   the prefix and does not ask for a second prefix per container extension. Jet3, Jet4, and Ace
   are the same format family at different versions (ACE extends the Jet4 layout), so one prefix
   matches how DBF uses one `DBF_` prefix across dBASE III/IV/FoxPro/VFP. A diagnostic that is
   specific to one version says so in its `message`, not in its code.
2. **Scope is unencrypted and header-masked files, plus Jet3/Jet4 page-level RC4 encryption
   detection with a clear refusal, never password cracking.** The Header_Mask is a fixed, public
   key stream (not a secret) and is always removed to read the Database_Definition_Page, matching
   how DBF always computes stride regardless of declared values. Actual page encryption (Jet3/Jet4
   RC4 keyed by the Database_Key, or Ace Office/Agile encryption keyed by a user password) is
   detected and reported as `MDB_DATABASE_ENCRYPTED`, with no decryption attempted, because
   decryption needs a user-supplied password this System is never given (`product.md`: read-only,
   local-only, no exception carved out for a password prompt) and the product's threat model
   explicitly excludes credential/password work. A later spec may add a `password` parameter if a
   customer need appears; this spec does not design that interface preemptively.
3. **Complex columns (multivalued fields, attachments, version history) are recognized and
   skipped, not decoded.** `COMPLEX` type `0x12` exists only in Ace files; decoding it needs
   reading `MSysComplexColumns` and a per-kind flat table, which is a second, speculative format
   on top of the table format this spec already covers. The complex id is returned as its raw
   `number` value (the flat-table row key) with a loss diagnostic, matching how DBF returns
   unsupported VFP types as raw bytes with a diagnostic rather than failing the parse.
4. **`BIGINT` and `EXTDATETIME` are read as `unknown` with a diagnostic.** Both are recent
   (`BIGINT` arrived at a specific ACE build in 2016; `EXTDATETIME` in Access 2019) and the test
   corpus (built with a from-scratch test-only writer, since no real `.accdb` sample is available
   to this project) cannot yet produce a realistic fixture for either without guessing bytes this
   spec cannot verify against a real engine. The System still returns every other column of a
   table that has one, so a `BIGINT` column does not prevent reading the rest of the row.
5. **Indexes, relationships, and properties are read far enough to skip them, never to expose
   them.** `Access_Table` and `Access_Database` carry no index, relationship, or property data.
   `report/generic-table.ts`'s `GenericColumn`/`GenericTable` shapes need no change for this.
6. **One file, many tables: `exhumeAccess` returns a per-table result list plus one file-level
   report section, inside a new `schemaVersion: 2` Report shape; the existing DBF
   `schemaVersion: 1` Report shape is unchanged.** `buildReport`'s existing signature
   (`ParseResult<DbfTable>` in, one `Report` out) assumes exactly one table. An Access
   Database_File commonly holds several User_Tables, and the product sells a report per
   conversion, not per database, so each table needs its own full report (row counts, column
   checksums, diagnostics) while the database-level facts (version, encoding, encryption status,
   table list) are reported once. Requirement 16 specifies the new wrapper type and justifies
   `schemaVersion: 2` for the Access-specific additions; Requirement 17 states the stability
   guarantee for Report consumers who only ever see DBF today.
7. **Phasing: Jet4 first, then Jet3, then Ace,** inside this one spec rather than as three specs,
   because the three share the overwhelming majority of the row/column/catalog logic and
   splitting them would duplicate most of the design and test infrastructure for a small per-phase
   delta. Requirement 18 and the design's "Phasing and risks" section record this as the build
   order, not as a scope cut: all three are in scope for this spec's acceptance criteria.

## Requirements

The requirements below are grouped by topic (R1-R18), following the convention already
established in `.kiro/specs/dbf-parser/requirements.md` for this codebase: each group's lead-in
states the system behavior it covers, and every numbered line is an EARS-pattern acceptance
criterion. The Interface shape all groups rely on follows directly below.

```ts
// New file: packages/core/src/access-parse.ts (parallel to dbf-parse.ts)
parseAccess(bytes: Uint8Array): ParseResult<AccessDatabase>

interface AccessDatabase {
  version: { formatByte: number; subVersionByte: number; engine: AccessEngine };
  pageSize: 2048 | 4096;
  // textEncoding: the codepage actually used for Jet3 text (the DBF Codepage name, e.g. 'CP437',
  // 'CP850', 'CP1252'; 'CP1252' with MDB_CODEPAGE_UNSUPPORTED when the number is not supported);
  // 'UCS2' for Jet4/ACE.
  encoding: { codepage: number | null; textEncoding: string };
  encrypted: boolean;
  tables: AccessTable[];
  skippedObjects: SkippedObject[];
}

type AccessEngine =
  | 'JET3' | 'JET4' | 'ACE_2007' | 'ACE_2010' | 'ACE_2016' | 'ACE_2019' | 'UNKNOWN';

interface SkippedObject {
  name: string;
  type: 'QUERY' | 'LINKED_TABLE' | 'LINKED_ODBC_TABLE' | 'SYSTEM_TABLE' | 'OTHER';
}

interface AccessTable {
  name: string;
  tableDefPage: number;
  columns: AccessColumn[];
  rows: { deleted: boolean; values: AccessValue[] }[];
  header: {
    declared: { recordCount: number };
    computed: { recordCount: number };
  };
}

interface AccessColumn {
  index: number;
  name: string;
  sourceType: number; // raw column type byte, see R7
  type: 'string' | 'number' | 'float' | 'boolean' | 'date' | 'datetime' | 'memo'
      | 'integer' | 'double' | 'currency' | 'decimal' | 'guid' | 'binary' | 'unknown';
  length: number;
  decimals: number;
  nullable: boolean; // always true: TDEF flags carry no required bit; the Required property is out of scope; see R8.2
}

type AccessValue = string | number | boolean | Uint8Array | null;

// New file: packages/core/src/access-exhume.ts
exhumeAccess(bytes: Uint8Array): AccessExhumation
// Returns per-table reports plus one file-level report section (R16, R17).
```

- "Result" means a `ParseResult`. `ok: false` is a result, used only when nothing usable can be
  produced (an unreadable header; see Requirement 1).
- `AccessValue` reuses the exact union DBF's `DbfValue` already defines, so `report/generic-table.ts`
  needs no new value type.
- Date value encoding matches DBF: `date` is `YYYY-MM-DD`, `datetime` is
  `YYYY-MM-DDTHH:MM:SS.mmm` with no zone.
- `decimal` is a new normalized type (Access `NUMERIC`, scaled decimal) returned as a decimal
  string with a fixed number of fraction digits, the same shape `currency` already uses, because
  `NUMERIC` can declare up to 28 significant digits, which a JS `number` cannot hold exactly
  (parallel to DBF's risk RK5, resolved here rather than deferred since the design is new).
- `guid` is a new normalized type (Access `REPID`), returned as the braced, hyphenated, uppercase
  hex string form `{XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX}`.

## R1. Container detection and version classification

- R1.1 WHEN the input has fewer than 21 bytes THEN the parser SHALL return `ok: false` with
  `MDB_HEADER_TRUNCATED`, offset equal to the input length, expected `21`, found the input length.
- R1.2 THE parser SHALL read the 15 bytes at offset `0x04` as the engine name and compare them
  against the ASCII text `Standard Jet DB` and `Standard ACE DB`. WHEN neither matches THEN the
  parser SHALL return `ok: false` with `MDB_ENGINE_UNRECOGNIZED`, offset `0x04`, expected one of
  the two names, found the bytes read (escaped, as `bytes/diag.ts` already does for DBF).
- R1.3 THE parser SHALL read the format byte at offset `0x14` and the sub-version byte at offset
  `0x15`. WHEN the format byte is `0x00` THEN `version.engine` SHALL be `JET3`. WHEN `0x01` THEN
  `JET4`. WHEN `0x02` THEN `ACE_2007`. WHEN `0x03` THEN `ACE_2010`. WHEN `0x05` THEN `ACE_2016`.
  WHEN `0x06` THEN `ACE_2019`. WHEN any other value, including `0x04`, THEN `version.engine` SHALL
  be `UNKNOWN` and the parser SHALL emit `MDB_VERSION_UNKNOWN` at offset `0x14` and continue using
  the Jet4 page layout (the layout every format byte other than `0x00` uses).
- R1.4 THE parser SHALL set `pageSize` to `2048` WHEN `version.engine` is `JET3`, and `4096`
  otherwise.
- R1.5 THE parser SHALL return the raw format byte and sub-version byte in
  `version.formatByte` and `version.subVersionByte`.
- R1.6 WHEN the input is shorter than one Page THEN the parser SHALL return `ok: false` with
  `MDB_HEADER_TRUNCATED`, offset equal to the input length, expected the Page size, found the
  input length.

## R2. Header mask removal

- R2.1 THE parser SHALL remove the Header_Mask from the masked region of the
  Database_Definition_Page (offset `0x18`, length 126 for Jet3 and 128 for Jet4/Ace) by XOR with
  the fixed 128-byte key stream (Jet3 uses its first 126 bytes) (design.md records the stream's exact bytes; this requirement
  fixes only the offsets and per-version lengths, since the stream itself has no semantic meaning
  to state as a requirement).
- R2.2 THE parser SHALL read the unmasked 4-byte little-endian Database_Key at masked offset
  `0x3E` (absolute file offset `0x3E`, inside the masked region).
- R2.3 THE parser SHALL read the unmasked 2-byte little-endian default code page at masked offset
  `0x3C` into `encoding.codepage`.

## R3. Encryption detection and refusal

- R3.1 WHEN Database_Key is non-zero, for any `version.engine` value including `ACE_*` and
  `UNKNOWN`, THEN the parser SHALL set `encrypted: true`, return `ok: false` with `MDB_DATABASE_ENCRYPTED`, offset `0x3E`,
  expected `the 4-byte database key to be zero`, found the non-zero key as 8 hexadecimal digits,
  and SHALL NOT attempt to derive the RC4 per-page key or decrypt any Page. Reference: Jackcess
  `DefaultCodecProvider.java` treats a non-zero key at `0x3E` as encrypted for both the Jet and
  Office codecs, so the check is not limited to Jet engines. A non-zero key on an engine this
  parser cannot decrypt is refused rather than read as plain bytes (product.md: a loud refusal
  over a clean-looking wrong result). All real samples in `samples/` have key 0.
- R3.2 WHEN `version.engine` is an `ACE_*` value and the unmasked bytes starting at absolute
  offset `0x299` begin with a 2-byte length field followed by a non-empty structure (an
  `EncryptionInfo` stream, per Requirement "Sources consulted") THEN the parser SHALL set
  `encrypted: true`, return `ok: false` with `MDB_DATABASE_ENCRYPTED`, offset `0x299`, expected
  `no Office encryption descriptor`, found `an encryption descriptor of <n> bytes`, and SHALL NOT
  attempt to derive a key from a password, decrypt the master key, or decrypt any Page. No
  `password` parameter exists on `parseAccess` or `exhumeAccess` for this or a future release
  until a separate spec adds one deliberately.
- R3.3 WHEN Database_Key is zero and no Office encryption descriptor is present THEN `encrypted`
  SHALL be `false` and the parser SHALL proceed to read Page 1 onward as plain bytes.
- R3.4 WHEN `ok: false` is returned under R3.1 or R3.2 THEN the result's `error.message` SHALL
  state in plain words that the file is encrypted and that this program does not attempt to
  decrypt or guess a password (product.md tone: no mention of "cracking" or similar as an
  unavailable feature, simply a statement of what was found and that it was not read).

## R4. Page usage maps and table discovery

- R4.1 THE parser SHALL locate the System_Catalog's Table_Definition_Page at Page 2, per the
  fixed convention every supported version shares.
- R4.2 THE parser SHALL read every row of the System_Catalog (following the chain of Data_Pages
  its own usage map or, absent that, a page type scan identifies, R4.4) and classify each row by
  its `Type` column: `1` table, `4` linked ODBC table, `5` query, `6` linked table, any other
  value an unrecognized object type.
- R4.3 THE parser SHALL classify a `Type` `1` row as a User_Table WHEN its `Flags` column has
  neither bit `0x80000000` nor bit `0x00000002` set and its `ParentId` satisfies R4.8, regardless
  of bit `0x08`, and SHALL otherwise record it in `skippedObjects` with type `SYSTEM_TABLE` (for a
  `Type` `1` row excluded by flags), `OTHER` (for a `Type` `1` row outside the Tables_Container,
  R4.8), or the matching `SkippedObject.type` for `Type` `4`, `5`, `6`, or any other value
  (`OTHER`).
- R4.4 WHEN a Page usage map (type `0x00` inline or `0x01` reference, per the layout in
  "Sources consulted") cannot be read for a table THEN the parser SHALL fall back to scanning
  every Page in the Database_File for a Data_Page (type `0x01`) whose `tdef_pg` field equals that
  table's Table_Definition_Page number, and SHALL emit `MDB_USAGE_MAP_UNREADABLE` at the usage
  map's declared page number.
- R4.5 THE parser SHALL return one `AccessTable` per User_Table found, in System_Catalog row
  order (hidden tables included, R4.9), and SHALL return each non-User_Table object in
  `skippedObjects`, in the same order. Rows omitted under R4.10 appear in neither list.
- R4.6 WHEN the System_Catalog's own Table_Definition_Page (Page 2) cannot be read THEN the
  parser SHALL return `ok: false` with `MDB_SYSTEM_CATALOG_UNREADABLE`, offset the byte offset of
  Page 2, expected `a readable table-definition page`, found a description of what prevented it
  (page type mismatch, truncation, or similar).
- R4.7 THE parser SHALL read the start page of a Page usage map exactly as stored and SHALL NOT
  assume it is aligned to any multiple (writers round a new map's start page down to a multiple of
  8, but readers must not depend on that).
- R4.8 THE parser SHALL treat a `Type` `1` row as a table only WHEN its `ParentId` equals the `Id`
  of the Tables_Container, and SHALL record any other `Type` `1` row in `skippedObjects` with
  type `OTHER`. IF no Tables_Container row exists, THEN THE parser SHALL NOT filter by `ParentId`
  and SHALL emit `MDB_CATALOG_TABLES_CONTAINER_MISSING` (warning) once per file.
- R4.9 WHEN a `Type` `1` row in the Tables_Container has neither `0x80000000` nor `0x02` set and
  has bit `0x08` set, THEN THE parser SHALL return it as an `AccessTable` and SHALL emit
  `MDB_TABLE_HIDDEN` (warning) for that table, message "the table was marked hidden in Access",
  offset the file offset of the catalog row's `Flags` value if known and otherwise the byte
  offset of the table's Table_Definition_Page, expected `a visible table`, found
  `hidden flag 0x08 set`.
- R4.10 IF a catalog row has an unusable `Id`, `Name`, or `Type`, THEN THE parser SHALL leave the
  row out of the object list and emit `MDB_CATALOG_ROW_UNREADABLE` (warning) for that row.
- R4.11 IF a catalog row has a null or non-numeric `Flags` or `ParentId`, THEN THE parser SHALL
  treat that value as `0` for classification and SHALL emit `MDB_CATALOG_ROW_UNREADABLE`
  (warning) with expected `a numeric Flags/ParentId` and found the value read.
- R4.12 WHEN the system catalog `MSysObjects` holds a deleted row slot with no recoverable bytes
  (the condition of R6.13), THEN THE parser SHALL emit exactly one `MDB_CATALOG_DELETED_SLOT_EMPTY`
  warning at the offset of the first such slot, with expected "a deleted record with recoverable
  bytes" and found "<n> empty deleted slots", SHALL keep it in the file-wide warnings, and SHALL
  NOT emit `MDB_DELETED_SLOT_EMPTY` for the catalog. No user table owns a catalog slot, so the
  warning is not listed in any `AccessTable.diagnostics`.

## R5. Table definition (TDEF) parsing

- R5.1 THE parser SHALL read a Table_Definition_Page's header fields (`tdef_len`, `num_rows`,
  `table_type`, `max_cols`, `num_var_cols`, `num_cols`, `num_idx`, `num_real_idx`) at the
  version-specific offsets design.md records, following the `next_pg` chain across pages WHEN the
  definition spans more than one Page.
- R5.2 WHEN a `next_pg` pointer is non-zero and the pointed-to Page is not a Table_Definition_Page
  continuation (page type is not what the version expects for a continuation page) THEN the
  parser SHALL stop following the chain, emit `MDB_TDEF_CHAIN_BROKEN` at that Page's offset, and
  use only the TDEF bytes read so far, deriving `columns` from however many of the `num_cols`
  column headers are fully present (R5.6).
- R5.3 THE parser SHALL read `num_cols` column header blocks (18 bytes for Jet3, 25 bytes for
  Jet4/Ace) immediately after the `num_real_idx` real-index definition entries (12 bytes each for
  Jet4/Ace, 8 for Jet3, per Jackcess `TableImpl.readColumnDefinitions`), and `num_cols` variable-length name
  entries immediately after the column header blocks, per the layouts in "Sources consulted".
- R5.4 THE parser SHALL read each column's name as UCS-2 for Jet4/Ace and as the table's text
  codepage for Jet3 (Requirement 10), applying the same codepage-unmappable-byte handling
  Requirement 10 defines for Column values.
- R5.5 WHEN `num_real_idx` or `num_idx` is declared THEN the parser SHALL skip over, not parse,
  the real-index definition entries that precede the column blocks (`num_real_idx` times 12 bytes
  for Jet4/Ace, 8 for Jet3) using only their byte lengths, and SHALL NOT read the index column
  blocks and logical index info blocks, which follow the column names (design.md records the
  per-block sizes and count offsets). THE parser SHALL NOT report index definitions, names, or
  flags in `AccessTable`.
- R5.6 WHEN the TDEF bytes available (after R5.2) are fewer than `num_cols` complete column header
  blocks THEN the parser SHALL return as many `AccessColumn` entries as complete blocks were read,
  mark the table's row data as unreadable WHEN a Data_Page cannot be matched to a complete column
  list (empty `rows`), and emit `MDB_TDEF_TRUNCATED` at the offset where reading stopped.
- R5.7 THE parser SHALL compute `header.computed.recordCount` by counting Rows actually present
  across the table's Data_Pages (R4.4), counting each relocated Row once (R6.11), and SHALL report
  `header.declared.recordCount` from the TDEF's `num_rows` field as a declared count only (the
  field includes deleted Rows, because writers increment it on add and do not decrement it on
  delete). WHEN they differ THEN the parser SHALL emit
  `MDB_RECORD_COUNT_MISMATCH` at the TDEF's `num_rows` offset, `expected` the computed value,
  `found` the declared value, matching the DBF parser's declared-versus-computed convention
  (dbf-parser R6.4).
- R5.8 WHEN the TDEF table type byte is neither `0x4E` (user table) nor `0x53` (system table)
  THEN the parser SHALL emit the warning `MDB_TDEF_TABLE_TYPE_UNKNOWN` at that byte's absolute
  offset, with the value found, and SHALL still return the table's columns.

## R6. Row and column decoding

- R6.1 THE parser SHALL read a Row's column count (1 byte for Jet3, 2 bytes for Jet4/Ace) and
  Null_Mask (`(columnCount + 7) / 8` bytes at the end of the Row), and SHALL treat Null_Mask bit
  `k` as the null indicator for the `k`-th column in the table's column-number order (not display
  order), `0` meaning null.
- R6.2 THE parser SHALL read every fixed-length Column at its declared fixed-data offset within
  the Row, in the order the Table_Definition_Page gives, regardless of how many of the Row's
  declared columns are actually present (R6.5), matching DBF's "never trust a declared length"
  rule (format-archaeology.md).
- R6.3 THE parser SHALL read every variable-length Column's start and end offsets from the
  variable-offset table at the end of the Row (2-byte entries for Jet4/Ace; 1-byte entries plus
  the Jet3 jump table for rows of 256 bytes or more, per "Sources consulted"), and SHALL compute
  each Column's length as the difference between consecutive offsets.
- R6.4 WHEN a Row's declared column count is less than the table's `max_cols` THEN the parser
  SHALL treat every Column beyond the Row's declared count as `null` with no diagnostic (a column
  added after the Row was written; "Sources consulted" documents this as the format's normal
  behavior, not damage).
- R6.5 WHEN a Row slot's offset, length, or variable-offset-table entry places any part of the
  Column data or the Null_Mask outside the Page THEN the parser SHALL set that Column's value to
  `null`, emit `MDB_ROW_BOUNDS_INVALID` at the Row's offset within the Page, and continue reading
  the Row's other columns normally, rather than discarding the whole Row (format-archaeology.md:
  "never read outside the buffer", "return every record that is fully present").
- R6.6 WHEN a Row slot's offset marks it deleted (`0x8000`) THEN the Row SHALL appear in `rows`
  with `deleted: true` and all its values, matching dbf-parser R8.2's rule that deleted rows are
  retained, not dropped.
- R6.7 WHEN a Row slot's offset marks it an overflow pointer (`0x4000`) THEN the parser SHALL
  follow the 4-byte pointer (row number in the low byte, page number in the upper three) to the
  real Row on another Data_Page and decode that Row's data as this Row's values. WHEN the pointed-
  to Page or Row cannot be read THEN the parser SHALL set every Column of that Row to `null` and
  emit `MDB_OVERFLOW_ROW_UNREADABLE` at the original Row's offset.
- R6.8 A Row slot MAY be both deleted and an overflow pointer (R6.6 and R6.7 both apply); the parser
  SHALL still attempt R6.7's follow-through when both flags are set, consistent with the format.
- R6.9 THE parser SHALL determine whether each Column is stored in the fixed-length or the
  variable-length area of a Row from the fixed-length flag (bit `0x01` of the flags byte in the
  Column's header block in the Table_Definition_Page), and SHALL NOT infer placement from the
  Column's type code. A `NUMERIC` Column is therefore read from the variable-length area when its
  flag bit is clear and from the fixed-length area when it is set.
- R6.10 WHEN decoding a table's Data_Pages THEN the parser SHALL first collect the target page
  number and row number of every overflow pointer (`0x4000`) in that table, before classifying
  any other Row slot of the table.
- R6.11 WHEN a Row slot is an Overflow_Target THEN the parser SHALL read that Row only through its
  overflow pointer, SHALL ignore the target slot's own deleted flag (`0x8000`; the format marks
  relocated Rows on their target slot as deleted), SHALL NOT report the slot as a deleted Row, and
  SHALL NOT return the Row a second time.
- R6.12 THE parser SHALL exclude Overflow_Targets from every deleted-Row count it reports,
  including the deleted-row count in the verification report.
- R6.13 WHEN a Row slot has the deleted flag (`0x8000`) set and its body is shorter than its flags
  need (zero bytes, or the overflow flag `0x4000` with fewer than 4 bytes for the pointer), THEN
  the parser SHALL NOT return the slot as a Row, SHALL NOT count it as a deleted Row, and SHALL
  emit exactly one `MDB_DELETED_SLOT_EMPTY` warning per user table at the offset of the first
  such slot, listed in that table's diagnostics. The system catalog `MSysObjects` is decoded with
  the same row reader and follows R4.12 instead. The warning has expected "a deleted record with recoverable bytes" and found "<n> empty deleted slots". A
  slot without the deleted flag whose overflow pointer is unreadable keeps
  `MDB_OVERFLOW_ROW_UNREADABLE` (R6.7).

## R7. Column type mapping

| Source type byte | Access type name | Normalized `type` | Non-null value |
|---|---|---|---|
| `0x01` | BOOL | `boolean` | from Null_Mask bit, not Row bytes |
| `0x02` | BYTE | `number` | uint8 |
| `0x03` | INT | `integer` | int16 little-endian |
| `0x04` | LONGINT | `integer` | int32 little-endian |
| `0x05` | MONEY | `currency` | int64 little-endian / 10000, decimal string |
| `0x06` | FLOAT | `float` | float32 little-endian |
| `0x07` | DOUBLE | `double` | float64 little-endian |
| `0x08` | DATETIME | `datetime` | float64 LE, days since 1899-12-30 (R9) |
| `0x09` | BINARY | `unknown` | raw bytes, fixed length up to 255 |
| `0x0A` | TEXT | `string` | decoded text (R10), fixed-length storage up to 255 units |
| `0x0B` | OLE | `unknown` | raw bytes, Long_Value (R11) |
| `0x0C` | MEMO | `memo` | decoded text or raw bytes, Long_Value (R11) |
| `0x0F` | REPID | `guid` | braced hex string (R12) |
| `0x10` | NUMERIC | `decimal` | decimal string, scale from column definition (R12) |
| `0x11` | BIGBINARY | `unknown` | raw bytes of the column's declared length, not a Long_Value (R7.4), Jet4/Ace only |
| `0x12` | COMPLEX | `number` | the complex id (raw `LONG`), with a loss diagnostic (Assumption 3) |
| `0x13` | BIGINT | `unknown` | raw 8 bytes, with a loss diagnostic (Assumption 4) |
| `0x14` | EXTDATETIME | `unknown` | raw 42 bytes, with a loss diagnostic (Assumption 4) |

- R7.1 WHEN a Column's source type byte matches the table THEN the parser SHALL set `type` and
  `sourceType` as shown, and decode the value per the rule named, deferring to Requirements
  8-12 for the rules too large to state as a table cell.
- R7.2 WHEN a Column's source type byte is `0x0D`, `0x0E`, or any byte not in the table THEN the
  parser SHALL emit `MDB_COLUMN_TYPE_UNKNOWN`, set `type` to `unknown`, and return each value as
  that Column's raw bytes (`Uint8Array`), matching dbf-parser R3.8's rule for an unrecognized
  type character.
- R7.3 WHEN a Column's source type is `0x12` (COMPLEX), `0x13` (BIGINT), or `0x14` (EXTDATETIME)
  THEN the parser SHALL emit `MDB_COLUMN_TYPE_UNSUPPORTED` once per affected Column (not once per
  value), naming the Access type by name in the diagnostic message, per Assumptions 3 and 4.
- R7.4 THE parser SHALL read a `BIGBINARY` Column's value as raw bytes of the Column's declared
  length from the storage area its fixed-length flag selects (R6.9), SHALL return them as
  `Uint8Array` with `type: 'unknown'` (which the report already classifies as lossy
  `UNINTERPRETED_BYTES`), and SHALL NOT interpret them as a 12-byte Long_Value header.

## R8. Boolean and null-mask-stored values

- R8.1 THE parser SHALL read a `BOOL` Column's value from the Null_Mask bit for that column
  number: bit `1` is `true`, bit `0` is `false`. A `BOOL` Column SHALL NOT be read from Row bytes.
- R8.2 THE parser SHALL set `AccessColumn.nullable` to `true` for every column, because the TDEF
  column flags carry no required bit; the Required property lives in the column property map,
  which is out of scope.

## R9. DATETIME decoding

- R9.1 THE parser SHALL decode a `DATETIME` value as a float64 little-endian number of days since
  1899-12-30, where the day count is the value truncated toward zero and the time of day is the
  absolute value's fractional part (`abs(value) % 1`), always a non-negative fraction of a day,
  regardless of the sign of the whole value. This matches Jackcess (`ColumnImpl`
  `fromLocalDateDouble` / `durationFromLocalDateDouble`). Example: `-1.25` decodes to
  `1899-12-29T06:00:00.000` (day count -1, time of day 0.25 day).
- R9.2 THE parser SHALL format the decoded value as `YYYY-MM-DDTHH:MM:SS.mmm`, rounding the
  fractional day to the nearest millisecond, with no zone suffix, matching dbf-parser's `datetime`
  encoding (dbf-parser requirements.md, Value encodings).
- R9.3 WHEN the float64 value is NaN or infinite, or is finite but decodes to a year outside
  0001-9999, THEN the value SHALL be `null` and the parser SHALL emit `MDB_DATETIME_INVALID` with
  the raw 8 bytes in `found`.

## R10. Text decoding and codepages

- R10.1 WHEN `version.engine` is `JET3` THEN THE parser SHALL decode `TEXT` and `MEMO` values
  using the codepage named by `encoding.codepage` (R2.3), through the same codepage table
  dbf-parser already implements (`dbf/codepage/tables.ts`) for the codepages it maps, and SHALL
  emit `MDB_CODEPAGE_UNSUPPORTED` at the codepage's offset WHEN `encoding.codepage` names a
  codepage outside that table, falling back to `CP1252`.
- R10.2 WHEN `version.engine` is `JET4` or an `ACE_*` value THEN THE parser SHALL decode `TEXT`
  and `MEMO` values as UCS-2 little-endian (UTF-16LE), ignoring `encoding.codepage` for decoding
  (per "Sources consulted": the Jet4 default-codepage field is present but text is Unicode there).
- R10.3 WHEN a Jet4/Ace text value begins with the two bytes `0xFF 0xFE` THEN the parser SHALL
  decode it as compressed text, following Jackcess `ColumnImpl.decodeTextValue`: the value is
  compressed only if it starts with `0xFF 0xFE` and its length is greater than 1; decoding starts
  in compressed mode after the two marker bytes; every `0x00` byte, in either mode, ends the
  current segment, emits no character, and flips the mode; a byte in a compressed segment is its
  own UTF-16 code unit (Latin-1 style); a two-byte pair in an uncompressed segment is one
  little-endian UTF-16 code unit; the trailing segment is flushed at the end of the value. A
  surrogate pair containing a `0x00` byte is split by the toggle, as in Jackcess, and the halves
  are then handled by R10.5.
- R10.4 WHEN a Jet3 text byte has no mapping in the selected codepage THEN the parser SHALL
  substitute U+FFFD and emit `MDB_CODEPAGE_UNMAPPABLE_BYTE` at the first such byte's offset, one
  diagnostic per value, matching dbf-parser R9.4.
- R10.5 WHEN a Jet4/Ace text value contains an unpaired UTF-16 surrogate THEN the parser SHALL
  substitute U+FFFD for it and emit `MDB_TEXT_UNPAIRED_SURROGATE` at the value's start offset, one
  diagnostic per value.
- R10.6 WHEN an uncompressed segment of a Jet4/Ace text value has an odd number of bytes THEN the
  parser SHALL replace the dangling byte with U+FFFD, keep the rest of the value, and emit
  `MDB_TEXT_TRAILING_BYTE` at the absolute offset of the dangling byte, with `expected` `an even
  number of bytes in an uncompressed UCS-2 segment` and `found` the segment's byte count. Jackcess
  substitutes silently; this parser reports the substitution.

## R11. Long Value (memo/OLE) resolution

- R11.1 THE parser SHALL read a `MEMO` or `OLE` Column's 12-byte in-Row header as: a
  30-bit length and 2-bit type tag packed into the first 4 bytes (mask `0xC0000000` for the type,
  the rest for the length), a 4-byte data pointer (row number low byte, page number upper three
  bytes), and a 4-byte write-stamp the parser SHALL ignore.
- R11.2 WHEN the type tag is `0x80` (inline) THEN the value SHALL be the `length` bytes
  immediately following the 12-byte header, within the same Row.
- R11.3 WHEN the type tag is `0x40` (single Lval_Page row) THEN the parser SHALL read the Row at
  the pointer's row number on the pointer's Page as the value, using that Page's own row-offset
  table the same way a Data_Page Row is located (R6.3).
- R11.4 WHEN the type tag is `0x00` (chained) THEN the parser SHALL follow the chain of Lval_Page
  Rows, each holding a 4-byte pointer to the next chain link followed by a part of the value,
  until a zero next-pointer or `length` bytes have been assembled, whichever comes first.
- R11.5 WHEN a Long_Value's declared `length` exceeds what the chain actually supplies (a page
  cannot be read, the chain ends early, or a pointer is out of range) THEN the parser SHALL return
  the bytes actually assembled, emit `MDB_LONG_VALUE_TRUNCATED` at the in-Row header's offset with
  `expected` the declared length and `found` the assembled length, and SHALL NOT fail the Row.
- R11.6 WHEN a `MEMO` Long_Value's assembled bytes begin with the compressed-text marker (R10.3)
  THEN the parser SHALL decompress and decode them as Jet4/Ace text, applying R10.3-R10.5. A
  `MEMO` Long_Value otherwise decodes under the same text rules its inline form would.
- R11.7 WHEN an `OLE` Long_Value's assembled bytes cannot be interpreted as text (as
  they never are; `type` is `unknown`) THEN the parser SHALL return them as `Uint8Array` with no
  diagnostic for that alone (binary is the expected form).

## R12. Numeric, currency, and GUID decoding

- R12.1 THE parser SHALL decode a `MONEY` value as a signed 64-bit little-endian integer divided
  by 10000, formatted as a decimal string with exactly 4 fraction digits, matching dbf-parser's
  `currency` encoding (dbf-parser requirements.md R4, `Y` type).
- R12.2 THE parser SHALL decode a `NUMERIC` value as: a 1-byte sign flag (non-zero means negative)
  followed by a 16-byte big-endian unsigned magnitude (byte order already big-endian in the stored
  form; little-endian systems store it with the four 4-byte groups order-reversed, as "Sources
  consulted" describes, so the parser SHALL reassemble it to true big-endian before interpreting
  it as an integer), scaled by the Column's declared decimal scale, formatted as a decimal string
  with that many fraction digits.
- R12.3 WHEN a `NUMERIC` value's magnitude and scale cannot be formatted (the scale is outside
  0-28, the declared precision the format allows) THEN the value SHALL be `null` and the parser
  SHALL emit `MDB_NUMERIC_INVALID` with the raw magnitude bytes (hex) in `found`.
- R12.4 THE parser SHALL decode a `REPID` (GUID) value as 16 bytes: byte-swap the first 4 bytes,
  then the next 2, then the next 2 (to undo little-endian storage of those three integer
  components; the final 8 bytes are already in display order), and format the result as
  `{XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX}` in uppercase hexadecimal.

## R13. Truncation and robustness

- R13.1 For every valid Database_File `F` and every `n` in `[0, F.length]`,
  `parseAccess(F.slice(0, n))` SHALL return a result and SHALL NOT throw.
- R13.2 WHEN `n` leaves a complete, readable Database_Definition_Page and System_Catalog
  Table_Definition_Page THEN the result SHALL be `ok: true`, with every `AccessTable` whose
  Data_Pages are fully present inside `n` bytes returning the same rows the full parse returns for
  that table, and every `AccessTable` whose Data_Pages are not fully present inside `n` bytes
  returning fewer rows plus a truncation diagnostic, never a thrown error or a dropped table.
- R13.3 WHEN `n` leaves less than a complete Database_Definition_Page or System_Catalog
  Table_Definition_Page THEN the result SHALL be `ok: false` with `MDB_HEADER_TRUNCATED` or
  `MDB_SYSTEM_CATALOG_UNREADABLE`.
- R13.4 For any input, including arbitrary bytes and a file with hostile length, count, and
  pointer fields, parsing SHALL NOT throw, SHALL NOT read outside the input buffer, and every
  `Diagnostic.offset` SHALL satisfy `0 <= offset <= length` of the buffer it refers to.
- R13.5 Parsing `bytes` SHALL give a deeply equal result to parsing the same bytes as a `subarray`
  of a larger buffer padded on both sides with arbitrary bytes, matching dbf-parser R11.5.
- R13.6 THE parser SHALL NOT mutate `bytes`, and calling it twice with equal inputs SHALL give
  deeply equal results.
- R13.7 Every diagnostic SHALL fill all five `Diagnostic` fields.
- R13.8 WHEN an internal defect is caught by the top-level guard THEN the parser SHALL return
  `ok: false` with `MDB_INTERNAL_ERROR` at offset 0. This code SHALL NOT appear for any generated
  input.
- R13.8a WHEN an internal defect is caught while reading one table THEN the parser SHALL confine
  it to that table: the table is returned with no rows and columns, carrying the warning
  `MDB_TABLE_INTERNAL_ERROR` (a per-table defect, severity warning, offset at that table's
  definition page), and the rest of the database is returned unchanged. `MDB_TABLE_INTERNAL_ERROR`
  never produces `ok: false`. `MDB_INTERNAL_ERROR` is database-level, appears only with
  `ok: false`, and is never a warning. Neither code SHALL appear for any generated input.

## R14. Access_Table shape and parity with DBF

- R14.1 `AccessTable.rows[i].values[j]` SHALL correspond to `AccessTable.columns[j]`, matching
  `DbfTable`'s convention exactly.
- R14.2 `AccessValue` SHALL be exactly the union `DbfValue` already defines, so no new value
  type is introduced into `report/generic-table.ts`.
- R14.3 `rows.length` SHALL equal `header.computed.recordCount` exactly; no Row SHALL be dropped
  because it is deleted, an overflow pointer, or has fewer than `max_cols` stored columns (R6.4,
  R6.6, R6.11).

## R15. Access_Database shape

- R15.1 `Access_Database.tables` SHALL list one `AccessTable` per User_Table, in System_Catalog row
  order (R4.5).
- R15.2 `Access_Database.skippedObjects` SHALL list every System_Catalog object that is not a
  User_Table, named and typed per R4.3, so a reader can see what the System found and chose not to
  parse rather than silently losing track of it (product.md: "never emit a table without a
  report" extends here to "never drop an object from view").

## R16. Multi-table verification report

- R16.1 THE System SHALL expose `exhumeAccess(bytes: Uint8Array): AccessExhumation`, where
  `AccessExhumation` is `{ ok: true; database: AccessDatabase; fileReport: AccessFileReport;
  tableReports: Report[] } | { ok: false; database: null; fileReport: AccessFileReport;
  tableReports: [] }`, each element of `tableReports` built with the existing `buildReport`
  pipeline over that one `AccessTable` through a new `report/access-adapter.ts` (parallel to
  `report/dbf-adapter.ts`), so one Database_File with several User_Tables yields one full `Report`
  per table plus one `AccessFileReport` for facts that belong to the file as a whole.
- R16.2 `AccessFileReport` SHALL contain `schemaVersion: 2`, `source.format: 'ACCESS'` (extending
  the `SourceFormat` union in `report/types.ts`, per that file's existing comment "a later spec
  extends this union with 'ACCESS'"), the file's version/engine/encoding/encryption facts (R1-R3),
  the table and skipped-object list (R15), and the `statement` field every Report already carries
  (verification-report R2.9), so a file-level report alone still carries the no-correctness-claim
  statement even if a reader looks at nothing else.
- R16.3 WHEN `parseAccess` returns `ok: false` THEN `exhumeAccess` SHALL still return a
  `AccessFileReport` describing the error (outcome `UNREADABLE`, in the same shape the DBF
  `buildReport` already uses for its `ok: false` path) and an empty `tableReports` list, never
  throwing and never omitting the report (product.md: "never ship a code path that emits a table
  without a report").
- R16.4 Each element of `tableReports` SHALL be a `Report` exactly as `verification-report`
  requirements.md already defines it (`schemaVersion: 1`), with `source.format` set to `'ACCESS'`
  and every DBF-specific field of `ReportSource`/`ReportColumn` populated from the Access table's
  equivalent facts through `report/access-adapter.ts`, so existing report-consuming code (CLI,
  MCP, web, once they exist) needs no Access-specific branch to render a single table's report.
- R16.4a `source.codepage` of an Access `Report` SHALL be non-null whenever the parse succeeded,
  and SHALL carry `languageDriverByte: null` (Access has no language driver byte). WHEN the engine
  is `JET3` THEN `selection` SHALL be `'ACCESS_HEADER'` and `name` SHALL be the Codepage actually
  used (`encoding.textEncoding`); WHEN the header number is unsupported THEN `name` SHALL be
  `CP1252` and `note` SHALL name the number and state that `CP1252` was assumed (matching
  `MDB_CODEPAGE_UNSUPPORTED`). WHEN the engine is `JET4`, `ACE_*` or `UNKNOWN` THEN `selection`
  SHALL be `'ACCESS_UCS2'`, `name` SHALL be `'UCS-2'`, and `note` SHALL state that text is stored
  as UCS-2 and no code page applies. `source.version.note` SHALL concern the engine only: it is
  `null` for every recognized engine, and for engine `UNKNOWN` it states that the format byte
  was not recognized and the engine could not be determined. It never describes the code page,
  which is carried by `source.codepage.note`. `source.version.byte` is the two-digit uppercase
  hex format byte and `source.version.family` is the engine name. The DBF values of
  `source.codepage` are unchanged (R17.1).
- R16.6 `AccessFileReport` SHALL list in `diagnostics` only the diagnostics not attributed to a
  table. Attribution is one-for-one: each entry of a table's `AccessTable.diagnostics` removes one
  equal entry (same code, offset, message, expected, found) from the file-wide warning list, so
  a diagnostic is counted in exactly one report. Each `AccessFileReport.tables[i]` carries `index`
  (position in `database.tables` and in `tableReports`), `name`, `tableDefPage`, `rowCount`, and
  `diagnosticCount` (the number attributed to that table). WHEN the parse failed, `error` is
  listed first, and these facts SHALL be `null` (`source.formatByte`, `source.pageSize`,
  `source.encrypted`, `encoding`) or `'UNKNOWN'` (`source.engine`), and `tables` and
  `skippedObjects` SHALL be empty.
- R16.7 `AccessExhumation` SHALL carry, in table order, one `Report` in `tableReports` per
  element of `database.tables`; WHEN `ok` is `false` THEN `database` is `null` and `tableReports`
  is `[]`. The format-neutral builder is `buildReportFromGeneric(generic, input, context)`, where
  `context` is `GenericReportContext { source: { format, version, codepage }; diagnostics:
  readonly Diagnostic[]; recordOf?: (diagnostic: Diagnostic) => number | null }`. `recordOf`
  absent means every diagnostic has a null record. The Access path omits it, because a diagnostic
  carries a byte offset and no row number can be derived from it without guessing.
- R16.5 FOR ALL `AccessDatabase` values produced by `parseAccess`, `exhumeAccess(bytes).tableReports`
  SHALL have the same length as `database.tables`, in the same order, and
  `tableReports[i].rows.returned` SHALL equal `database.tables[i].rows.length`.

## R17. Report schema stability for existing DBF consumers

- R17.1 THE `schemaVersion: 1` Report shape (verification-report `types.ts`) SHALL NOT change as
  part of this spec: no field removed, renamed, or given a new meaning. `exhumeDbf`'s return type
  SHALL be unchanged.
- R17.2 `AccessFileReport` (`schemaVersion: 2`) SHALL be a distinct exported type from `Report`
  (`schemaVersion: 1`), not a union member added to `Report` itself, so existing code that
  pattern-matches on `Report.schemaVersion === 1` keeps compiling and keeps working unmodified.
- R17.3 THE package root export of `packages/core` SHALL add `exhumeAccess`, `AccessDatabase`,
  `AccessTable`, `AccessColumn`, `AccessValue`, `AccessExhumation`, and `AccessFileReport` to its
  existing export list (verification-report R13.8) without removing any existing export.

## R18. Phasing

- R18.1 THE System SHALL implement and test Jet4 first (the most common surviving format: Access
  2000-2003, and the base layout Ace extends), then Jet3, then Ace-specific additions (the longer
  TDEF trailer length, encryption descriptor detection), as the build order recorded in design.md
  "Phasing and risks". All three are in this spec's acceptance criteria; phasing governs
  implementation order within the task list, not scope.

## Property test derivation

| Invariant | Criteria |
|---|---|
| Truncation safety | R1.1, R1.6, R4.6, R5.6, R13.1-R13.3 |
| Round-trip fidelity | R6, R7, R9, R10, R11, R12, R14 |
| Bounds safety | R6.5, R11.5, R13.4, R13.5 |
| Idempotence | R13.6 |
| Codepage stability | R10.1, R10.4, R10.5 |

Round-trip generators need a test-only Access writer producing valid Jet4 pages (header,
System_Catalog, one or more TDEF pages, Data_Pages with a controlled mix of fixed, variable, null,
deleted, and overflow rows), per `testing.md`'s rule that the writer is test-only and never ships.
The writer SHALL be able to emit `NUMERIC` Columns in the variable-length area (the layout Jackcess
writes by default) as well as the fixed-length area (R6.9), and SHALL be able to place
Overflow_Targets on unowned Data_Pages and on Data_Pages owned by the table with the deleted flag
set (the layout Jackcess writes). The truncation-safety and round-trip properties cover both
placements.
Jet3 and Ace variations are produced by parameterizing the same writer per `testing.md`'s "Compose
arbitraries" rule, not by three separate writers.

## Open risks

Summarized here; the design's "Phasing and risks" section carries the full register with status
and follow-up, in the same style as `dbf-parser/risks.md`.

- The TDEF, row, and page-usage-map layouts above come from reverse engineering with marked
  unknown fields (`????` in the source documents); a real file may use a layout variant this spec
  has not seen. Every unexpected byte pattern should degrade to a diagnostic, never a thrown error
  (R13.4), but a degraded read may still misparse silently in a way no generated test catches,
  the same residual risk dbf-parser's RK1 and RK4 already accept for DBF.
- `NUMERIC` precision and scale bounds (R12.3) are inferred from the fixed 17-byte storage and the
  column definition's declared scale/precision bytes, not confirmed against the full range Access
  itself enforces; a file written by a future Access version could declare a scale this spec's
  bound rejects.
- Complex columns (Assumption 3) and `BIGINT`/`EXTDATETIME` (Assumption 4) are explicitly not
  decoded; a table using them returns usable data for its other columns but loses those columns'
  content, reported as a loss, not silently.
- Ace's Office/Agile encryption detection (R3.2) checks for the presence of an encryption
  descriptor at a fixed offset, `0x299`, which the Jackcess source does not confirm (design.md
  "Format cross-check against Jackcess"); none of the real Ace samples is encrypted, so a refusal
  on them would show the offset is wrong; it does not validate the descriptor's internal structure, since
  this spec never parses it further than detecting its presence.
