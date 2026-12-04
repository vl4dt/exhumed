# Access parser: design

Source of truth: `requirements.md` (R1-R18, Interface, Assumptions 1-7). Constraints:
`.kiro/steering/` (`tech.md`, `testing.md`, `format-archaeology.md`, `product.md`). Builds on
`.kiro/specs/dbf-parser/` (module layout and conventions this design mirrors) and
`.kiro/specs/verification-report/` (`Report`, `buildReport`, `report/generic-table.ts`,
`report/dbf-adapter.ts`, which this design parallels with an Access adapter).

## Overview

`parseAccess(bytes)` takes the bytes of a `.mdb` or `.accdb` file and returns
`ParseResult<AccessDatabase>`. It reads no files beyond the one buffer given, throws nothing, and
allocates nothing from file-declared sizes without capping by the remaining buffer.
`exhumeAccess(bytes)` wraps it with hashing and report assembly, parallel to `exhumeDbf`, but
returns one report per table plus a file-level report, because one Access file holds many tables
where one DBF file holds exactly one (Requirement 16).

Goals, each tied to requirements:

| Goal | Requirements |
|---|---|
| Never throw. Every input yields a `ParseResult`. | R13.1, tech.md rule 4 |
| Detect encryption and refuse cleanly; never attempt decryption. | R3 |
| Derive table and row structure from the buffer, not from declared counts alone. | R5.7, R6.5, R13.4 |
| Return every row fully present, including deleted and overflow rows. | R6.6, R6.7, R14.3 |
| Recognize and list every non-table object instead of silently dropping it. | R4.3, R15.2 |
| Reuse the existing `DbfValue`/`GenericTable`/`Report` machinery; add nothing DBF does not need. | R14.2, R16.1, R17 |
| One report per table, every table reachable from one file-level report. | R16 |
| Keep the existing DBF `Report` (`schemaVersion: 1`) completely unchanged. | R17.1 |

Non-goals (mirrors `requirements.md` "Out of scope"): writing `.mdb`/`.accdb`; forms, reports,
macros, VBA; queries; indexes beyond existence; relationships; replication columns; complex
columns' actual values; `MSysACEs`; name maps; password derivation or cracking; `BIGINT` and
`EXTDATETIME` decoding (Assumption 4); CLI, MCP, and web surfaces (none exist yet in this
repository, same as `verification-report`'s stance on R13.9).

## Research summary

Microsoft has not published the Jet or ACE formats. This design is built from three
reverse-engineering sources, cited again here next to the facts they support (full citations in
requirements.md "Sources consulted"):

- **mdbtools `HACKING.md`** and its condensed restatement on **fileformats.org** give the page
  layout, page type bytes, TDEF block layout per version, row layout (null mask, variable-offset
  table, Jet3 jump table), Lval page layout, page usage map layout, and the column type code
  table. These two sources agree closely; fileformats.org is used as the primary citation below
  because it is the more recently reviewed restatement, with mdbtools as the original.
- **Jackcess source** (`JetFormat.java`, `TableImpl.java`, `ColumnImpl.java`, `DatabaseImpl.java`,
  `UsageMap.java`, `LongValueColumnImpl.java`), read at its `master` branch, supplies exact
  per-version byte offsets (the two prose sources describe structure but not every offset
  precisely), the 128-byte RC4 `BASE_HEADER_MASK` key stream
  (`JetFormat.java:89-116`), the row-offset mask constants
  (`0x1FFF`/`0x4000`/`0x8000`), the `NUMERIC`/`MONEY`/`REPID` decode byte-orders, and
  `MSysObjects`' column names and system-object flag constants.
- **Yingtong Li's `.accdb` encryption writeup** (2025-11-20) supplies the ACE password-encryption
  detection rule used here (an `EncryptionInfo` structure's presence at a fixed header offset) and
  confirms the unencrypted-file test (the 4-byte encoding key is all zero).

Where a source marks a field unknown (`????` in the original tables), this design does not invent
a meaning for it; such fields are skipped by declared byte length only (R5.5).

### Format cross-check against Jackcess

The Access layouts above were checked against the Jackcess source (Apache-2.0, `impl/` package).
This subsection is reference only; no Jackcess code is copied.

Matched, no change needed:
- Page 0 offsets: engine name at `0x04`, 15 bytes (`JetFormat.java:78`); version byte at 20
  (`0x14`, `JetFormat.java:55`); code page at 60; database key at 62; sort order at 110
  (`JetFormat.java:241-243` and the per-version `define...` methods).
- TDEF header for Jet4 is 63 bytes (`JetFormat.java:992`) with the field offsets the constants table
  uses; the column header block is 25 bytes for Jet4/Ace (`JetFormat.java:980`) and 18 for Jet3
  (`JetFormat.java:740`), with the same per-field offsets.
- Data page header, row slot flags (`0x8000` deleted, `0x4000` overflow) and offset mask `0x1FFF`
  (`TableImpl.java:72-74`, `:3255-3263`), and the row layout (column count, fixed area, variable
  area, offset table, null mask).
- Long value header bits (inline, single page, chained), the `LVAL` page layout, and usage map
  types 0 (inline) and 1 (reference) (`LongValueColumnImpl.java`, `UsageMap.java`).

Corrections applied (each is now a requirement and is reflected in the sections above):
1. Header mask length: `BASE_HEADER_MASK` is 128 bytes (`JetFormat.java:89-116`), not 132. Jet3
   uses the first 126 (`JetFormat.java:626`), Jet4/ACE all 128 (`JetFormat.java:867`), starting at
   file offset 24 (R2.1).
2. `BIGBINARY` (`0x11`) is a fixed-length 3992-byte type read as plain bytes (`DataType.java:151`,
   `ColumnImpl.java:897`), not a Long_Value with a 12-byte header (R7.4, R11.1).
3. Fixed versus variable storage follows the column flag bit `0x01` (`ColumnImpl.java:137`,
   `:328`), not the type; `NUMERIC` is variable-length-capable (`DataType.java:141-143`) and
   Jackcess writes it variable by default (R6.9). The test writer emits both forms.
4. Overflow targets carry the deleted flag. Jackcess writes the target row with `0x8000` set
   (`TableImpl.java:2649-2652`) and the reader ignores target flags (`TableImpl.java:1024-1060`).
   The parser collects pointers first, never reports a target as deleted, and never returns it
   twice (R6.10-R6.12). The TDEF row count is incremented on add and never decremented on delete,
   so it is treated as a declared count only and checked against the rows found (R5.7). The test
   writer emits both the owned-deleted and the unowned target placements.
5. Usage map start pages are rounded down to a multiple of 8 on write (`UsageMap.java:484-487`) but
   read as stored; the parser assumes no alignment (R4.7).
6. The Office encryption descriptor offset `0x299` for ACE is **unverified against Jackcess**,
   which has no such reader. Task 27 checks the real ACE samples (none encrypted) for a false
   detection.

Counting note: this design measures every TDEF offset and the TDEF header size from the start of the
page, matching Jackcess and `packages/core/src/access/tdef.ts`: `SIZE_TDEF_HEADER` is 43 (Jet3) and
63 (Jet4/Ace) (`JetFormat.java:752`, `:992`). Where earlier text counts 35 and 55, those figures
are measured after the 8-byte page prefix (page type, unknown byte, `VC` marker, `next_pg`) and
agree with the page-start figures (35 + 8 = 43, 55 + 8 = 63).

## Architecture

### Module layout

```
packages/core/src/
  access/
    types.ts            AccessDatabase, AccessTable, AccessColumn, AccessValue, AccessEngine,
                         SkippedObject — the normative Interface shapes, mirroring dbf/types.ts
    page.ts              Page abstraction over a Source: pageAt(src, pageSize, pageNumber),
                         pageType(page), a bounds-checked read confined to one page's byte range
    header.ts            parseDatabaseDefinitionPage: engine name, format/sub-version bytes,
                         header-mask removal, database key, code page (R1, R2)
    encryption.ts        detectEncryption: R3.1-R3.3, returns encrypted: boolean plus the
                         diagnostic to raise, never a key or a decrypted byte
    catalog.ts           readSystemCatalog: locates Page 2, decodes MSysObjects rows into
                         CatalogEntry[] using the same row/column machinery tdef.ts and rows.ts
                         provide, classifies User_Table vs SkippedObject (R4)
    tdef.ts              parseTableDefinition: TDEF header, column header blocks, column names,
                         index/logical-index block skipping (R5)
    rows.ts              decodeRow, decodeTable: row null mask, fixed/variable column offsets,
                         jump table (Jet3), overflow-row following, deleted-row retention (R6)
    columns/
      index.ts           decodeColumn dispatch by source type byte (R7)
      numeric.ts          BYTE, INT, LONGINT, FLOAT, DOUBLE, MONEY, NUMERIC (R12)
      boolean.ts          BOOL (from null mask, R8)
      datetime.ts         DATETIME (R9)
      text.ts             TEXT, MEMO inline text path; shared by longvalue.ts for memo content
                         (R10)
      guid.ts             REPID (R12.4)
      longvalue.ts         Long_Value header parse and chase: inline / single-page / chained
                         (R11)
      unsupported.ts       BINARY/OLE/BIGBINARY (raw bytes; BIGBINARY per R7.4), COMPLEX/BIGINT/EXTDATETIME (raw
                         bytes plus MDB_COLUMN_TYPE_UNSUPPORTED, Assumptions 3-4)
    usagemap.ts           readUsageMap, iterateTablePages: type 0 inline and type 1 reference
                         maps, with the page-scan fallback (R4.4)
    codepage.ts           jet3CodepageFor, decodeJet4Text: Jet3 codepage lookup (reusing
                         dbf/codepage/tables.ts), Jet4/Ace UCS-2 and compressed-text decode (R10)
  access-parse.ts         parseAccess(bytes): ParseResult<AccessDatabase> — top-level pipeline
  access-exhume.ts         exhumeAccess(bytes): AccessExhumation — hashing + multi-report assembly
  report/
    access-adapter.ts      accessTableToGeneric(table: AccessTable): GenericTable — parallel to
                         dbf-adapter.ts; the only Access-specific function on the report path.
                         `accessReportContext` fills `source.codepage` with `languageDriverByte:
                         null` and selection `ACCESS_HEADER` (Jet3: Codepage used, read from the
                         header at 0x3C; unsupported number: CP1252 plus a note) or `ACCESS_UCS2`
                         (Jet4/ACE: name `UCS-2`, note that no code page applies). `types.ts`
                         widens `languageDriverByte` to `number | null` and `CodepageSelection`
                         with those two values; DBF output is unchanged (R16.4a, R17.1).
    access-file-report.ts  buildAccessFileReport(result, input): AccessFileReport — the new,
                         Access-only file-level section (R16.2)
    types.ts (amended)     SourceFormat gains 'ACCESS' (already anticipated by a comment in this
                         file, see "Amendments to existing files"); new exported types
                         AccessFileReport, AccessExhumation added alongside, not merged into
                         Report (R17.2)
  codes.ts (amended)       MDB_* codes added to the existing CODES registry
  index.ts (amended)       adds exhumeAccess, AccessDatabase, AccessTable, AccessColumn,
                         AccessValue, AccessExhumation, AccessFileReport to exports (R17.3)
```

Dependency direction matches dbf-parser: `access/*` depends on `bytes/*` (`Source`, `read.ts`,
`diag.ts`) and `dbf/codepage/tables.ts` (reused, not duplicated, for the Jet3 codepage table) and
nothing else under `src/`. `report/access-adapter.ts` depends on `access/types.ts` and
`report/generic-table.ts` only, exactly as `report/dbf-adapter.ts` depends on `dbf/types.ts`.
Nothing under `src/` imports `Buffer`, `TextDecoder`, `node:*`, or DOM globals — the Jet4/Ace UCS-2
decode in `access/codepage.ts` is hand-written the same way `dbf/codepage/decode.ts` hand-writes
CP437/CP850/CP1252/CP852/CP866, and the same way `report/canonical.ts` hand-writes UTF-8 instead
of using `TextEncoder`.

### Data flow

```mermaid
flowchart TD
    A["parseAccess(bytes)"] --> B["makeSource(bytes)"]
    B --> C["parseDatabaseDefinitionPage (R1, R2)"]
    C -->|fewer than 21 bytes, or < 1 page| X1["ok:false MDB_HEADER_TRUNCATED"]
    C -->|engine name unrecognized| X2["ok:false MDB_ENGINE_UNRECOGNIZED"]
    C --> D["detectEncryption (R3)"]
    D -->|encrypted| X3["ok:false MDB_DATABASE_ENCRYPTED"]
    D -->|not encrypted| E["readSystemCatalog at Page 2 (R4)"]
    E -->|Page 2 unreadable| X4["ok:false MDB_SYSTEM_CATALOG_UNREADABLE"]
    E --> F["classify rows: User_Table vs SkippedObject"]
    F --> G["for each User_Table: parseTableDefinition (R5)"]
    G --> H["usagemap.iterateTablePages / page-scan fallback (R4.4)"]
    H --> I["for each Data_Page: decodeTable -> rows (R6)"]
    I --> J["per column: columns/index.ts dispatch (R7-R12)"]
    J -->|MEMO/OLE| K["longvalue.ts: inline / single-page / chained (R11)"]
    J --> L["AccessValue + diagnostics"]
    K --> L
    I --> M["AccessTable: columns, rows, declared/computed counts (R5.7)"]
    M --> N["assemble AccessDatabase: tables[], skippedObjects[] (R15)"]
    N --> O["ok:true value + warnings"]
    X1 --> P["ok:false"]
    X2 --> P
    X3 --> P
    X4 --> P
```

```mermaid
flowchart TD
    EA["exhumeAccess(bytes)"] --> PA["parseAccess(bytes)"]
    EA --> SH["sha256Hex(bytes)"]
    PA -->|ok:false| FR1["buildAccessFileReport: outcome UNREADABLE, tableReports: [] (R16.3)"]
    PA -->|ok:true| ADPT["for each AccessTable: accessTableToGeneric (R16.1)"]
    ADPT --> BR["buildReport(syntheticResult, input) per table -> Report[] (R16.4)"]
    PA --> FR2["buildAccessFileReport: version/encoding/encryption/tables/skipped (R16.2)"]
    FR1 --> OUT["AccessExhumation"]
    FR2 --> OUT
    BR --> OUT
```

Diagnostics are collected into one array through `parseAccess`'s pipeline, in discovery order:
header, encryption, system catalog, then per table in catalog row order (table definition, then
rows in page order), matching dbf-parser's discovery-order convention. Order is deterministic and
feeds the idempotence property.

## Components and Interfaces

All code is TypeScript `strict`. No `any`. Signatures below extend the normative `Interface`
section of `requirements.md`; nothing here contradicts it.

### Page abstraction (`access/page.ts`)

```ts
export interface Page {
  readonly bytes: Uint8Array; // subarray view, length exactly pageSize (or less at EOF)
  readonly view: DataView;
  readonly pageNumber: number;
  readonly offsetInFile: number;
}
export function pageAt(src: Source, pageSize: 2048 | 4096, pageNumber: number): Page | null;
export function pageType(page: Page): number; // byte 0; caller interprets against the table below
```

`pageAt` returns `null` when `pageNumber * pageSize >= src.length`, i.e. the page does not exist
in the buffer at all (format-archaeology.md: "check offset + length <= bytes.length before every
slice"). A page that exists but is shorter than `pageSize` because the file is truncated mid-page
still returns a `Page` whose `bytes.length < pageSize`; every reader in `access/*` bounds-checks
against `page.bytes.length`, not against the nominal `pageSize`, so a truncated final page
degrades to a diagnostic rather than a read past the buffer (R13.4).

Page type byte, from "Sources consulted":

| Byte | Page |
|---|---|
| `0x00` | Database_Definition_Page (Page 0 only) |
| `0x01` | Data_Page |
| `0x02` | Table_Definition_Page |
| `0x03` | Intermediate index page (skipped, never parsed) |
| `0x04` | Leaf index page (skipped, never parsed) |
| `0x05` | Page usage bitmap |
| other | Unrecognized; treated as a page the parser does not understand and skips |

### Database definition page (`access/header.ts`)

```ts
export interface DatabaseHeader {
  engine: AccessEngine;
  formatByte: number;
  subVersionByte: number;
  pageSize: 2048 | 4096;
  databaseKey: number; // uint32, 0 means no key; non-zero is refused for every engine (R3.1)
  codepage: number; // uint16 at masked offset 0x3C
  officeEncryptionDescriptorLength: number | null; // non-null only when present (ACE, R3.2)
}
export function parseDatabaseDefinitionPage(src: Source): ParseResult<DatabaseHeader>;
```

- R1.1/R1.6: length checks before any read, returning `MDB_HEADER_TRUNCATED` exactly as
  `dbf/header.ts`'s `parseHeader` does for its own length check.
- R1.2: the 15 bytes at offset `0x04` are compared byte-for-byte (not decoded as text) against
  the two fixed ASCII byte sequences `Standard Jet DB` and `Standard ACE DB`; MSISAM's
  `MSISAM Database` is recognized only to produce a clear `MDB_ENGINE_UNRECOGNIZED` naming it (the
  Money file variant uses different encryption and is out of scope — "tables only" in
  `requirements.md` already excludes any non-Jet/ACE engine, so MSISAM is treated the same as any
  other unrecognized engine name rather than given its own code).
- R1.3-R1.5: `formatByte`/`subVersionByte` read directly (unmasked; they sit before offset `0x18`).
- R2.1: the mask removal is a plain XOR of bytes `0x18` through `0x18 + maskLength - 1` against
  `HEADER_MASK[0..maskLength)`, where `maskLength` is `126` for Jet3 and `128` for Jet4/ACE (the
  Jackcess `JetFormat` subclasses' `defineHeaderMask()` use the first 126 bytes of the 128-byte
  stream for Jet3, `JetFormat.java:626`, and all 128 for Jet4/ACE, `JetFormat.java:867`; masking
  starts at file offset 24, `0x18`; this design copies the stream's bytes as a `const` `Uint8Array`, reproduced
  from the public Jackcess source, not reverse-derived independently). XOR is applied into a
  **fresh** `Uint8Array` copy of that byte range, never into the caller's `bytes` (tech.md rule 2,
  "never mutate input").
- R2.2/R2.3: `databaseKey` and `codepage` are read with `DataView` from the unmasked copy at the
  offsets the field is defined to sit at within the masked region (`0x3E`, `0x3C`), both
  little-endian, both named explicitly per format-archaeology.md's endianness rule.
- `officeEncryptionDescriptorLength`: read unmasked (it sits at absolute offset `0x299`, well past
  the masked region) directly from `src`, only consulted by `access/encryption.ts`. The offset
  `0x299` comes from the Yingtong Li writeup and is **unverified against Jackcess**, which does not
  read an Office encryption descriptor (see "Format cross-check against Jackcess"). Task 27 checks
  it against the real Ace samples, none of which is encrypted.

### Encryption detection (`access/encryption.ts`)

```ts
export interface EncryptionCheck {
  encrypted: boolean;
  refusalDiagnostic: Diagnostic | null; // non-null exactly when encrypted is true
}
export function detectEncryption(src: Source, header: DatabaseHeader): EncryptionCheck;
```

- R3.1: `header.databaseKey !== 0`, checked first, for every engine including `ACE_*` and
  `UNKNOWN` (Jackcess `DefaultCodecProvider.java` treats a non-zero key at `0x3E` as encrypted
  for both the Jet and Office codecs; the real samples all have key 0) →
  `encrypted: true`, diagnostic `MDB_DATABASE_ENCRYPTED` at offset `0x3E`, `found` the key as
  `0x` plus 8 uppercase hex digits. No RC4 per-page key is ever computed; this function reads
  only the already-unmasked `databaseKey` field `parseDatabaseDefinitionPage` produced.
- R3.2: checked only when R3.1 did not fire. `header.engine` is any `ACE_*` value and
  `officeEncryptionDescriptorLength` is non-null and greater than zero → `encrypted: true`, diagnostic `MDB_DATABASE_ENCRYPTED` at offset
  `0x299`. The function reads the 2-byte length only; it never reads, parses, or holds the
  `EncryptionInfo` bytes themselves, which is the line this design draws against doing any
  cryptographic work (Assumption 2).
- R3.3: otherwise `encrypted: false`, `refusalDiagnostic: null`.
- `access-parse.ts` calls this immediately after the header parses and, when `encrypted` is
  `true`, returns `ok: false` with `refusalDiagnostic` as `error` and stops — no Page beyond Page
  0 is ever read for an encrypted file (R3.1, R3.2 "SHALL NOT attempt to ... decrypt any Page").

### System catalog and object classification (`access/catalog.ts`)

```ts
export interface CatalogEntry {
  id: number; // MSysObjects.Id: a table's TDEF page number
  name: string;
  type: number; // MSysObjects.Type
  flags: number; // MSysObjects.Flags; null or non-numeric is coerced to 0 (R4.11)
  parentId: number; // MSysObjects.ParentId; null or non-numeric is coerced to 0 (R4.11)
  flagsOffset: number | null; // file offset of the Flags value, for MDB_TABLE_HIDDEN (R4.9)
}
export function readSystemCatalog(src: Source, header: DatabaseHeader): ParseResult<CatalogEntry[]>;
// containerId is the Id of the "Tables" row whose ParentId is 0x0F000000, or null when absent.
export function findTablesContainer(entries: CatalogEntry[]): number | null;
export function classify(
  entry: CatalogEntry,
  containerId: number | null,
): { kind: 'table'; hidden: boolean } | { kind: 'skip'; type: SkippedObject['type'] };
```

- R4.1: Page 2 is the fixed, version-independent location of `MSysObjects`'s TDEF, per "Sources
  consulted". `readSystemCatalog` calls `tdef.parseTableDefinition` on Page 2 the same way it
  would for any user table, then `rows.decodeTable` over the resulting column list restricted to
  the four columns this design reads: `Id` (`LONGINT`), `Name` (`TEXT`), `Type` (`INT`), `Flags`
  (`LONGINT`) — the catalog's other columns (`Owner`, `DateCreate`, `DateUpdate`, `LvProp`, and
  others) are present in the row but simply not extracted into `CatalogEntry`, since nothing in
  `requirements.md` needs them.
- R4.2: `classify` maps `Type` `1` → table (subject to the flag check below), `4`/`5`/`6` →
  `LINKED_ODBC_TABLE`/`QUERY`/`LINKED_TABLE` skip kinds, anything else → `OTHER`.
- R4.3: a `Type` `1` entry is a `kind: 'table'` only when `(flags & 0x80000002) === 0` (neither
  `SYSTEM_OBJECT_FLAG` `0x80000000` nor `ALT_SYSTEM_OBJECT_FLAG` `0x02`); otherwise it classifies
  as `SYSTEM_TABLE`. These flags are `SYSTEM_OBJECT_FLAGS` in Jackcess's `DatabaseImpl`, which
  marks only that mask as system; `HIDDEN_OBJECT_FLAG` `0x08` does not. A table with `0x08` set is
  returned as `{ kind: 'table', hidden: true }`, and `access-parse.ts` emits `MDB_TABLE_HIDDEN`
  for it at `flagsOffset` when known, else at the catalog TDEF page offset of that table (R4.9).
  This replaces the earlier rule that treated `0x08` as a system object.
- R4.8: `findTablesContainer` returns the `id` of the entry named `Tables` whose `parentId` is
  `0x0F000000`. `classify` accepts a `Type` `1` entry as a table only when `parentId ===
  containerId`; a `Type` `1` entry elsewhere is `{ kind: 'skip', type: 'OTHER' }`. When
  `containerId` is `null`, `classify` skips the parent check and `access-parse.ts` emits
  `MDB_CATALOG_TABLES_CONTAINER_MISSING` once.
- R4.10, R4.11: `readSystemCatalog` omits any row with an unusable `Id`, `Name`, or `Type` and
  emits `MDB_CATALOG_ROW_UNREADABLE` for it. A null or non-numeric `Flags` or `ParentId` becomes
  `0` and emits the same code with expected `a numeric Flags/ParentId` and found the value.
- R4.6: WHEN `readSystemCatalog` itself returns `ok: false` (Page 2 unreadable, or its TDEF fails
  to parse), `access-parse.ts` returns `MDB_SYSTEM_CATALOG_UNREADABLE` at Page 2's file offset and
  stops; this is the one case in the whole pipeline where a single object's unreadability fails
  the entire file, because every other table's existence is discovered through this one table.

### Table definition (`access/tdef.ts`)

```ts
export interface TdefHeader {
  tdefLength: number;
  declaredRowCount: number;
  tableType: number; // 0x4E user, 0x53 system
  maxCols: number;
  numVarCols: number;
  numCols: number;
  numRealIndexes: number;
  numLogicalIndexes: number;
}
export interface RawColumnHeader {
  sourceType: number;
  columnNumber: number;
  variableTableIndex: number; // for variable-length columns
  fixedDataOffset: number; // for fixed-length columns
  fixedLength: number; // "col_len"; 0 for memo/OLE
  flags: number;
  extFlags: number; // Jet4/Ace only; 0 for Jet3
  scale: number; // NUMERIC
  precision: number; // NUMERIC
  complexId: number | null; // COMPLEX columns only (misc field), null otherwise
}
export function parseTableDefinition(
  src: Source,
  header: DatabaseHeader,
  firstPageNumber: number,
): ParseResult<{ tdef: TdefHeader; rawColumns: RawColumnHeader[]; columnNames: string[] }>;
```

- R5.1: reads the per-version TDEF header fields design-constants below record, following
  `next_pg` (a 4-byte pointer at TDEF-page offset `0x04`, both versions) across continuation
  pages (R5.2), accumulating the logical TDEF byte stream the same way Jackcess's
  `loadCompleteTableDefinitionBuffer` concatenates continuation pages (each contributing its bytes
  from offset 8 onward) before parsing any column.
- R5.2: WHEN a `next_pg` page's own type byte is not `0x02` (not a Table_Definition_Page), the
  chain stops there, `MDB_TDEF_CHAIN_BROKEN` is emitted at that page's file offset, and
  `parseTableDefinition` proceeds with the TDEF bytes gathered so far.
- R5.3/R5.6: column header blocks are 18 bytes (Jet3) or 25 bytes (Jet4/Ace), read at the offset
  `colOffset = OFFSET_INDEX_DEF_BLOCK + numRealIndexes * SIZE_INDEX_DEFINITION` onward, where
  `SIZE_INDEX_DEFINITION` is 12 bytes (Jet4/Ace) or 8 bytes (Jet3). Only these per-real-index
  definition entries sit before the column blocks (Jackcess `TableImpl.readColumnDefinitions`,
  `colOffset = getFormat().OFFSET_INDEX_DEF_BLOCK + _indexCount * getFormat().SIZE_INDEX_DEFINITION`;
  `JetFormat.java` per-version constants). R5.5 skips them by this same arithmetic without
  reading their content. Column names follow immediately after all column header blocks, one per column, each
  prefixed by a 1-byte (Jet3) or 2-byte (Jet4/Ace) length. WHEN fewer than `numCols` complete
  18-/25-byte blocks remain in the gathered bytes, `parseTableDefinition` returns as many
  `RawColumnHeader` entries as fit and emits `MDB_TDEF_TRUNCATED` at the offset reading stopped.
- R5.4: a Jet3 column name's bytes are decoded through `access/codepage.ts`'s Jet3 path
  (`header.codepage`); a Jet4/Ace column name's bytes are decoded as UCS-2 through the same
  `decodeJet4Text` the column text decoder uses, including the unpaired-surrogate substitution
  rule (R10.5) — column names get exactly the same decode treatment as column values, with no
  special case.
- R5.5: the real-index count is the 4-byte int at TDEF offset 51 (Jet4/Ace) or 31 (Jet3); the
  logical index count is at offset 47 (Jet4/Ace) or 27 (Jet3). Reading columns requires skipping
  only `numRealIndexes * SIZE_INDEX_DEFINITION` bytes (12 per real index in Jet4/Ace, 8 in Jet3),
  as in R5.3. The index column blocks (`SIZE_INDEX_COLUMN_BLOCK`, 52 bytes Jet4/Ace, 39 Jet3) and
  logical index info blocks (`SIZE_INDEX_INFO_BLOCK`, 28 bytes Jet4/Ace, 20 Jet3, plus their
  trailing names) come after the column names, are not needed to read columns, and are never
  decoded. This is the one place in the design that deliberately reads "how many bytes to skip"
  and nothing else, matching Requirement 5.5's "SHALL skip over, not parse." The implementation is
  `packages/core/src/access/tdef.ts`.
- R5.8 (design note): WHEN the TDEF table type byte is neither `0x4E` (user table) nor `0x53`
  (system table), `parseTableDefinition` emits the warning `MDB_TDEF_TABLE_TYPE_UNKNOWN` at the
  byte's absolute offset with the value found, and still returns the columns (format-archaeology.md:
  unknown version bytes, flags and reserved values warn with the offset and value found).

Per-version byte-length constants (from Jackcess `JetFormat`, restated as plain numbers; every
value here is a count of bytes, not a semantic field this design interprets further):

| Constant | Jet3 | Jet4/Ace |
|---|---|---|
| TDEF header size from page start (Jackcess `SIZE_TDEF_HEADER`; equals 35 / 55 after the 8-byte page prefix) | 43 | 63 |
| Column header block size | 18 | 25 |
| Real index definition entry size (`SIZE_INDEX_DEFINITION`; sits before the column blocks, one per real index) | 8 | 12 |
| Index column block size (`SIZE_INDEX_COLUMN_BLOCK`; after the column names, not read) | 39 | 52 |
| Logical index info block size (`SIZE_INDEX_INFO_BLOCK`; after the column names, not read) | 20 | 28 |
| Real index count offset (4-byte int, from page start) | 31 | 51 |
| Logical index count offset (4-byte int, from page start) | 27 | 47 |
| Name length prefix size | 1 byte | 2 bytes |
| Row column-count field size | 1 byte | 2 bytes |
| Row variable-offset entry size | 1 byte (+ jump table) | 2 bytes |

### Rows (`access/rows.ts`)

```ts
export interface DecodedRow {
  deleted: boolean;
  values: AccessValue[]; // one per RawColumnHeader, in TDEF column-number order
}
export function decodeRow(
  page: Page,
  rowSlotIndex: number,
  columns: readonly ColumnPlan[], // RawColumnHeader + decode function, built once per table
  header: DatabaseHeader,
): DecodedRow;
export function decodeTable(
  src: Source,
  header: DatabaseHeader,
  dataPages: readonly number[], // page numbers, from usagemap.ts or its fallback
  columns: readonly ColumnPlan[],
): { rows: DecodedRow[]; diagnostics: Diagnostic[] };
```

- R6.1: the row's column count is read at the row's own start (1 byte Jet3, 2 bytes Jet4/Ace);
  the Null_Mask is the last `ceil(columnCount / 8)` bytes of the row, read **before** anything
  else so that `decodeRow` knows, for every column, whether to read Row bytes at all — a `null`
  column's bytes are never dereferenced, which both matches the format (a null fixed column's
  "offset" may be stale after a column deletion, per "Sources consulted") and avoids a bounds
  check that would otherwise be needed for data this design does not use.
- R6.9: `planColumn` decides fixed versus variable storage for every column from
  `RawColumnHeader.flags & 0x01` (set means fixed), never from `sourceType`. Jackcess does the same:
  it derives `_variableLength` from the flag (`ColumnImpl.java:137` for the mask, `:328` for the
  derivation) and declares `NUMERIC` as a variable-length-capable type (`DataType.java:141-143`),
  writing it variable by default. A `NUMERIC` column with the flag clear is read through the
  variable-offset table at `variableTableIndex`; with the flag set it is read at `fixedDataOffset`.
- R6.2/R6.4: fixed-length columns are read at `RawColumnHeader.fixedDataOffset` within the row
  regardless of the row's own declared column count (`max_cols` is never decremented, so an
  older row may have fewer columns than the table now declares); R6.4 is exactly "beyond the
  row's declared column count → null, no diagnostic," which `decodeRow` implements by comparing
  the column's `columnNumber` against the row's own column count field, not against `max_cols`.
- R6.3: the Jet4/Ace variable-offset table is `numVarCols + 1` 2-byte entries immediately before
  the Null_Mask, read back-to-front; the Jet3 path additionally reads the jump table (present
  only when the row is 256 bytes or larger) per the arithmetic "Sources consulted" gives
  (`numJumps = (rowLen - 1) / 256`, with the dummy-entry correction when the last jump does not
  correspond to a real segment boundary).
- R6.5: every multi-byte read in this file goes through `bytes/read.ts`'s existing bounds-checked
  helpers (`readU16LE`, `readU8`, `sliceBytes`), confined to `page.bytes`, not to the nominal page
  size (see "Page abstraction"); a failed read is converted into `null` for that column plus
  `MDB_ROW_BOUNDS_INVALID` at the row's own offset within the page, and `decodeRow` continues to
  the next column rather than abandoning the row (format-archaeology.md: "return every record
  that is fully present").
- R6.6/R6.7/R6.8: the row slot value (from the page's row-offset table, `access/page.ts` exposes
  it as a plain `Uint16` the caller masks) is tested against `0x8000` (deleted) and `0x4000`
  (overflow) independently; when both are set, `decodeRow` still substitutes the overflow page's
  row data for `values` while keeping `deleted: true`, exactly matching R6.8's "both flags
  apply." An unreadable overflow target yields all-`null` values plus
  `MDB_OVERFLOW_ROW_UNREADABLE`, not a dropped row.
- R6.10-R6.12: `decodeTable` runs two passes over a table's Data_Pages. Pass 1 walks every row slot
  and records the (page number, row number) of each overflow pointer in a set; it reads pointers
  only and decodes no values. Pass 2 walks the slots again: a slot whose (page, row) is in the set
  is skipped as a row of its own, whatever its deleted flag says, and its data is read only when
  the pointer slot that names it is decoded. This matches Jackcess, which writes a relocated row's
  target on a data page with the deleted flag set so that normal traversal ignores it
  (`TableImpl.java:2649-2652`; the comment there says overflow rows are always marked deleted) and
  which, when following a pointer, ignores the target's flags (`TableImpl.java:1024-1060`). The
  target page may be owned by the table (Jackcess layout) or not owned (the writer's original
  placement); pass 1 covers both because it works from pointers, not from the usage map. A slot
  that no pointer names is not an overflow target and is handled as an ordinary row, so a deleted
  slot with no pointer is still reported as deleted. An unreadable pointer target emits
  `MDB_OVERFLOW_ROW_UNREADABLE` at the pointer. The deleted-row count the report carries (R6.12) is computed from `rows` entries with
  `deleted: true`, which by construction excludes overflow targets. `declaredRowCount` (R5.7) is
  never used for iteration: Jackcess increments the TDEF row count on add and never decrements it
  on delete, so it can exceed the live row count. `decodeTable` compares it with the rows found and
  `MDB_RECORD_COUNT_MISMATCH` reports a difference, as the DBF parser does.
- R6.13: real Jackcess files hold deleted slots with flags `0xC000` and a zero-length body (the
  start offset equals the previous slot's), so no pointer exists. In pass 2 `decodeTable` treats a
  deleted slot whose body is zero bytes, or overflow-flagged with fewer than 4 bytes, as holding
  nothing recoverable: it returns no row for it, does not count it as deleted, and emits one
  warning per decoded object at the first such slot's offset (found: "<n> empty deleted
  slots"). A user table raises `MDB_DELETED_SLOT_EMPTY` into its own diagnostics. The system
  catalog `MSysObjects` is decoded by the same function with the optional `emptyDeletedCode`
  argument set to `MDB_CATALOG_DELETED_SLOT_EMPTY`, and that warning stays in the file-wide list
  (R4.12). The argument selects the code only. Non-deleted slots with an unreadable pointer still emit
  `MDB_OVERFLOW_ROW_UNREADABLE`. `decodeRow` on a single slot is unchanged.

### Columns (`access/columns/*`)

```ts
// columns/index.ts
export interface ColumnPlan {
  raw: RawColumnHeader;
  name: string;
  decode: (page: Page, rowStart: number, rowEnd: number, src: Source) => {
    value: AccessValue;
    diagnostics: Diagnostic[];
  };
  normalizedType: AccessColumn['type'];
}
export function planColumn(raw: RawColumnHeader, header: DatabaseHeader): ColumnPlan;
```

`planColumn` is the dispatch table in Requirement 7's form: it inspects `raw.sourceType` once per
column (not once per row) and returns a closure that knows how to decode that one column from any
row's bytes, mirroring dbf-parser's `decodeField` dispatch (`dbf/fields/index.ts`) but built once
per table instead of looked up per value, since Access column layout is the same structure.

- `columns/boolean.ts`: `BOOL` reads the Null_Mask bit directly (R8.1) and never touches Row
  bytes at all — its `decode` closure ignores `rowStart`/`rowEnd` entirely.
- `columns/numeric.ts`: `BYTE`/`INT`/`LONGINT`/`FLOAT`/`DOUBLE` are plain fixed-width
  little-endian reads through `bytes/read.ts` (`readU8`, a new `readI16LE` parallel to the
  existing `readI32LE`, `readI32LE`, a new `readF32LE` parallel to `readF64LE`, `readF64LE`).
  `MONEY` is `readI64LE`-then-divide, formatted the same way dbf-parser formats `Y` (`currency`,
  R12.1) — this design reuses dbf-parser's existing currency-formatting helper by extracting it
  into a small shared function rather than duplicating the digit-string logic (see "Amendments to
  existing files"). `NUMERIC` (R12.2, R12.3) is the one genuinely new numeric decode: read the
  1-byte sign, then 16 bytes; WHEN little-endian (always, for this format) reverse each of the
  four 4-byte groups independently before treating the 16 bytes as one big-endian unsigned
  magnitude (this reversal is `ByteUtil.swap4Bytes` applied four times in Jackcess's
  `fixNumericByteOrder`, restated here as plain `DataView` reads of four `Uint32`s assembled
  big-endian-wise); scale by the column's declared `scale` (R12.2's "declared decimal scale") to
  produce a fixed-fraction-digit decimal string. A magnitude requiring more than 28 decimal digits
  to represent, or a scale outside `0-28`, yields `MDB_NUMERIC_INVALID` (R12.3).
- `columns/datetime.ts`: `DATETIME` reads `readF64LE`, then separates integer and fractional day
  parts per R9.1: the day count is the value truncated toward zero (`Math.trunc`) and the time of
  day is `abs(value) % 1`, always positive, matching Jackcess `ColumnImpl.fromLocalDateDouble` /
  `durationFromLocalDateDouble` (`-1.25` → `1899-12-29T06:00:00.000`). It converts the day count from the
  1899-12-30 epoch to a calendar date with a fixed proleptic-Gregorian day-count algorithm (the
  same kind of pure-arithmetic calendar conversion dbf-parser's `D`/`T` decoders already use, no
  `Date` object — tech.md's "no DOM globals" plus `Date`'s host-timezone dependence rule it out
  for the same reason the DBF parser avoids it), and formats as `YYYY-MM-DDTHH:MM:SS.mmm` (R9.2).
  NaN, Infinite, or a finite value outside years 0001-9999 → `null` plus `MDB_DATETIME_INVALID`
  with the raw 8 bytes in `found` (R9.3).
- `columns/text.ts`: dispatches to `access/codepage.ts` for the byte-to-string decode (Jet3
  codepage path or Jet4/Ace UCS-2/compressed path); shared by the inline `TEXT` path and by
  `longvalue.ts`'s `MEMO` path once the Long_Value's bytes are assembled, so compression (R10.3)
  and surrogate handling (R10.5) are implemented exactly once regardless of whether the text came
  from a fixed-length `TEXT` column or a chained `MEMO` value.
- `columns/guid.ts`: `REPID` — 16 bytes, byte-swap the first 4, then the next 2, then the next 2
  (R12.4), format uppercase braced-hyphenated hex. This is a pure byte-rearrangement, no decimal
  math, implemented as a small fixed-index copy loop.
- `columns/longvalue.ts`: see "Long Value resolution" below.
- `columns/unsupported.ts`: `BINARY`/`OLE` return `sliceBytes(...).slice()` (a copy,
  never an aliasing `subarray`, per tech.md "never mutate input" extended to "never alias input
  as output") with `type: 'unknown'` and no diagnostic (R11.7: binary is the expected form).
  `BIGBINARY` (type `0x11`, R7.4) is not a Long_Value. Jackcess declares it a fixed-length type of
  3992 bytes (`DataType.java:151`), reads it as plain bytes (`ColumnImpl.java:897`), and uses it
  only for `MSysAccessObjects.Data`. `planColumn` gives it a `decode` closure that copies the
  column's declared-length bytes from the storage area its fixed flag selects (R6.9), never calls
  `parseLongValueHeader`, and returns `type: 'unknown'` with no diagnostic of its own. The report
  layer marks the column lossy `UNINTERPRETED_BYTES` from `type: 'unknown'`, as for `BINARY`. A
  bounds failure follows R6.5 (`null` plus `MDB_ROW_BOUNDS_INVALID`).
  `COMPLEX` returns the raw `LONG` id as `type: 'number'` plus one `MDB_COLUMN_TYPE_UNSUPPORTED`
  per column (not per value, R7.3). The plan builder (`columns/index.ts` `planColumn`, task 10.4)
  emits this column-level diagnostic at plan time, not when the first value is decoded, so an
  unsupported column whose values are all null is still reported. `BIGINT`/`EXTDATETIME` return the raw bytes as `Uint8Array`
  with `type: 'unknown'` plus the same per-column diagnostic. Any other unrecognized source type
  byte (`0x0D`, `0x0E`, or anything not in Requirement 7's table) returns raw bytes with
  `MDB_COLUMN_TYPE_UNKNOWN` (R7.2), the Access parallel to dbf-parser's `DBF_FIELD_TYPE_UNKNOWN`.

### Long Value resolution (`access/columns/longvalue.ts`)

```ts
export interface LongValueHeader {
  length: number; // low 30 bits
  typeTag: 0x80 | 0x40 | 0x00;
  pointerRowNumber: number;
  pointerPageNumber: number;
}
export function parseLongValueHeader(bytes: Uint8Array /* exactly 12 bytes */): LongValueHeader | null;
export function resolveLongValue(
  src: Source,
  header: DatabaseHeader,
  inRowHeaderOffset: number, // absolute file offset, for diagnostics
  lvh: LongValueHeader,
  inlineTail: Uint8Array, // the row bytes immediately after the 12-byte header, for type 0x80
): { bytes: Uint8Array; diagnostics: Diagnostic[] };
```

- R11.1: the first 4 bytes are read as one `readU32LE`, then split as `length = raw & 0x3FFFFFFF`
  and `typeTag = (raw >>> 30) & 0x3` mapped to `0x80`/`0x40`/`0x00` by table, matching the
  `0xC0000000` mask Requirement 7's "Sources consulted" citation and Jackcess's
  `LONG_VALUE_TYPE_MASK` both give; a `typeTag` value other than the three defined ones is
  unreachable given a 2-bit field, so no fourth branch exists.
- R11.2 (inline, `0x80`): `resolveLongValue` simply takes `inlineTail.subarray(0, length)` — the
  caller (`rows.ts`) has already sliced the row bytes following the 12-byte header, so this
  branch performs no further page lookup.
- R11.3 (single page, `0x40`): reads the target Lval_Page via `pageAt`, locates the row by
  `pointerRowNumber` through the exact same row-offset-table logic `rows.ts` uses for a Data_Page
  (an Lval_Page's header differs from a Data_Page's only in carrying the ASCII bytes `LVAL` where
  a Data_Page carries its TDEF pointer; the row-offset table that follows is laid out identically,
  so this design reuses one row-boundary-finding function between `rows.ts` and `longvalue.ts`
  rather than duplicating it).
- R11.4 (chained, `0x00`): follows the 4-byte next-pointer at the start of each chain-link row,
  accumulating bytes until either the pointer is `0` or `length` bytes have been gathered,
  whichever comes first; each link's own row is located the same reused row-boundary function.
- R11.5: at any point a page cannot be read (`pageAt` returns `null`), a row cannot be located, or
  the chain's next pointer is itself out of range, `resolveLongValue` stops, returns the bytes
  gathered so far, and adds `MDB_LONG_VALUE_TRUNCATED` with `expected` the declared `length` and
  `found` the gathered byte count — it never retries, guesses, or pads.
- R11.6: `columns/text.ts`'s compressed-text check (the `0xFF 0xFE` marker) is applied to the
  *assembled* bytes, after `resolveLongValue` returns, so a `MEMO` that happens to be split across
  a chain boundary in the middle of a multi-byte character is decoded correctly (the chain
  assembly is pure byte concatenation with no decode step in between).

### Page usage maps and table page discovery (`access/usagemap.ts`)

```ts
export interface UsageMapResult {
  pageNumbers: number[]; // Data_Page numbers owned by one table, ascending
  diagnostics: Diagnostic[];
}
export function readUsageMap(src: Source, header: DatabaseHeader, mapRowPointer: {
  rowNumber: number; pageNumber: number;
}): UsageMapResult;
export function iterateTablePages(
  src: Source,
  header: DatabaseHeader,
  tdefPageNumber: number,
  usedPagesPointer: { rowNumber: number; pageNumber: number },
): UsageMapResult;
```

- Reads the map-type byte (`0x00` inline, `0x01` reference) and, for a reference map, follows its
  4-byte page pointers to type-`0x05` usage-bitmap pages, decoding each bitmap least-significant-
  bit-first, per "Sources consulted". This is used only to build the list of Data_Pages belonging
  to a table; the design never writes to a usage map and never computes free space. The start page
  stored in a map is used exactly as read (R4.7): Jackcess rounds a new inline map's start page down
  to a multiple of 8 when it writes (`UsageMap.java:484-487`) but reads whatever is stored, so the
  parser applies no alignment assumption and treats bit `k` as page `startPage + k`.
- R4.4: WHEN the map row itself cannot be read (page missing, wrong type, or a bitmap page a
  reference map points to is unreadable), `iterateTablePages` falls back to a linear scan of
  every page in `src` whose type byte is `0x01` (Data_Page) and whose `tdef_pg` field (the 4 bytes
  at the per-version `OFFSET_TABLE_DEF_LOCATION`) equals `tdefPageNumber`, emitting
  `MDB_USAGE_MAP_UNREADABLE` at the map's declared page number. This fallback bounds its scan by
  `src.length / header.pageSize`, never by a declared page count (format-archaeology.md: "bound
  loops by the buffer, never by a declared count alone").

### Codepage and text decode (`access/codepage.ts`)

```ts
export function jet3CodepageFor(codepageField: number): { codepage: Codepage; diagnostic: Diagnostic | null };
export function decodeJet3Text(bytes: Uint8Array, codepage: Codepage): { text: string; diagnostics: Diagnostic[] };
export function decodeJet4Text(bytes: Uint8Array): { text: string; diagnostics: Diagnostic[] };
```

- `jet3CodepageFor` maps the Jet3 `encoding.codepage` field to one of dbf-parser's existing five
  `Codepage` values (R10.1) by reusing `dbf/codepage/driver.ts`'s codepage-name mapping where the
  numeric codepage identifiers coincide (1252 → `CP1252`, and so on for the others `tables.ts`
  defines); a codepage number outside that set yields `MDB_CODEPAGE_UNSUPPORTED` and falls back to
  `CP1252`. The diagnostic is raised once at database open (task 16.1, `parseAccess`), not per
  text value, mirroring `DBF_LANGUAGE_DRIVER_UNSUPPORTED`'s fallback behavior. `decodeJet3Text` then
  calls `dbf/codepage/decode.ts`'s existing `decodeText` directly — no new codepage table is
  written for Jet3; this design adds zero new codepage data (R10.4's `MDB_CODEPAGE_UNMAPPABLE_BYTE`
  is a new *code* wrapping the exact same decode behavior `DBF_CODEPAGE_UNMAPPABLE_BYTE` already
  has, raised from `access/` instead of `dbf/`).
- `decodeJet4Text` implements UCS-2LE decode and the `0xFF 0xFE` compressed-text toggle (R10.3) as
  one pass over the bytes, hand-written (no `TextDecoder`, tech.md rule 2), following Jackcess
  `ColumnImpl.decodeTextValue`. The value is compressed only if it starts with `FF FE` and has
  length > 1; decoding then starts in compressed mode after the marker. Every `0x00` byte, in
  either mode, ends the current segment, emits nothing, and flips the mode. In a compressed
  segment each byte is its own UTF-16 code unit; in an uncompressed segment each two-byte pair is
  one code unit read via `DataView.getUint16(offset, true)`. The trailing segment is flushed at the
  end. A surrogate pair containing a `0x00` byte is split by the toggle (same as Jackcess); the
  halves fall to the unpaired-surrogate rule below. When an uncompressed segment has an odd byte
  count, the dangling byte becomes U+FFFD and `MDB_TEXT_TRAILING_BYTE` is raised at that byte's
  absolute offset, `expected` `an even number of bytes in an uncompressed UCS-2 segment`, `found`
  the segment's byte count; the rest of the value is kept (R10.6). Jackcess substitutes silently;
  product.md forbids that. New diagnostic code: `MDB_TEXT_TRAILING_BYTE`, registered in
  `codes.ts` with the other `MDB_*` codes. After assembling the UTF-16 code units, an unpaired surrogate is detected
  the same way `report/render.ts`'s `escapeControlAndSurrogates` already detects one (adjacent
  code-unit range check) and substituted with U+FFFD plus `MDB_TEXT_UNPAIRED_SURROGATE` (R10.5) —
  this reuses the *logic*, not the renderer's escaping function itself, since the renderer
  produces a human-readable escape and this path produces a decoded value.

### Top-level parser (`access-parse.ts`)

```ts
export function parseAccess(bytes: Uint8Array): ParseResult<AccessDatabase>;
```

Mirrors `dbf-parse.ts`'s structure exactly: a `Diagnostic[]` warnings array threaded through the
pipeline, early returns for `ok: false` conditions (R1.1/R1.6 truncation, R1.2 engine
unrecognized, R3 encryption, R4.6 catalog unreadable), a single top-level `try`/`catch` whose
`catch` returns `ok: false` with `MDB_INTERNAL_ERROR` at offset 0 and never reaches generated
input (R13.8), and a final assembly of `AccessDatabase` from the accumulated per-table results.

```ts
function parseAccess(bytes) {
  try {
    const src = makeSource(bytes);
    const header = parseDatabaseDefinitionPage(src);
    if (!header.ok) return header;
    warnings.push(...header.warnings);

    const encryption = detectEncryption(src, header.value);
    if (encryption.encrypted) {
      return { ok: false, error: encryption.refusalDiagnostic!, warnings };
    }

    const catalog = readSystemCatalog(src, header.value);
    if (!catalog.ok) return catalog;
    warnings.push(...catalog.warnings);

    const tables: AccessTable[] = [];
    const skippedObjects: SkippedObject[] = [];
    const containerId = findTablesContainer(catalog.value);
    // containerId === null: push one MDB_CATALOG_TABLES_CONTAINER_MISSING warning (R4.8)
    for (const entry of catalog.value) {
      const classification = classify(entry, containerId);
      // classification.hidden: push MDB_TABLE_HIDDEN for this table (R4.9)
      if (classification.kind === 'skip') {
        skippedObjects.push({ name: entry.name, type: classification.type });
        continue;
      }
      const tdef = parseTableDefinition(src, header.value, entry.id);
      // ... build ColumnPlan[], iterateTablePages, decodeTable, push AccessTable, collect
      // diagnostics into warnings, per the component contracts above.
    }

    return { ok: true, value: { version: ..., pageSize: ..., encoding: ..., encrypted: false,
      tables, skippedObjects }, warnings };
  } catch (e) {
    return { ok: false, error: makeDiag(makeSource(new Uint8Array(0)), 'MDB_INTERNAL_ERROR', 0,
      'the parser to complete without an internal defect',
      e instanceof Error ? e.message : 'a non-Error value was caught'), warnings };
  }
}
```

### Entry point (`access-exhume.ts`)

```ts
export type AccessExhumation =
  | { ok: true; database: AccessDatabase; fileReport: AccessFileReport; tableReports: Report[] }
  | { ok: false; database: null; fileReport: AccessFileReport; tableReports: [] };
export function exhumeAccess(bytes: Uint8Array): AccessExhumation;
```
`tableReports[i]` is the `Report` for `database.tables[i]`, in table order. On `ok: false`,
`database` is `null`, `fileReport` has outcome `UNREADABLE`, and `tableReports` is `[]`.

```ts
function exhumeAccess(bytes) {
  try {
    const result = parseAccess(bytes);
    const input: ReportInput = { dbfByteLength: bytes.length, dbfSha256: sha256Hex(bytes) };
    // "dbfByteLength"/"dbfSha256" field names are ReportInput's existing names (R17.1: that type
    // is unchanged); Access reuses them to mean "the one file" since Access has no separate
    // memo sidecar the way DBF does (Long_Value content already lives inside the same buffer).
    const fileReport = buildAccessFileReport(result, input);
    if (!result.ok) {
      return { ok: false, database: null, fileReport, tableReports: [] };
    }
    const tableReports = result.value.tables.map((table) => {
      const generic = accessTableToGeneric(table);
      // buildReport takes a ParseResult<DbfTable>; a per-table call wraps the one AccessTable
      // in a synthetic ok:true ParseResult carrying no table-specific diagnostics of its own
      // (the real diagnostics already live in `result.warnings`, attributed file-wide, not
      // per table — see "Open design questions" below for why this is a deliberate limitation,
      // not an oversight), and buildReport's existing generic-table path produces a full Report.
      return buildReportFromGeneric(generic, input); // see "Amendments to existing files"
    });
    return { ok: true, database: result.value, fileReport, tableReports };
  } catch (cause) {
    // mirrors exhumeDbf's catch exactly, producing MDB_INTERNAL_ERROR and an empty report set.
  }
}
```

### File-level report (`report/access-file-report.ts`)

```ts
export interface AccessFileReport {
  schemaVersion: 2;
  statement: string; // the same STATEMENT constant report/statement.ts exports
  outcome: 'RECOVERED' | 'UNREADABLE';
  source: {
    format: 'ACCESS';
    engine: AccessEngine;           // 'UNKNOWN' when the parse failed
    formatByte: string | null;      // two-digit uppercase hex; null when the parse failed
    pageSize: 2048 | 4096 | null;   // null when the parse failed
    encrypted: boolean | null;      // null when the parse failed
    input: { byteLength: number; sha256: string | null };
  };
  encoding: { codepage: number | null; textEncoding: string } | null; // null when the parse failed
  tables: { index: number; name: string; tableDefPage: number; rowCount: number; diagnosticCount: number }[];
  skippedObjects: SkippedObject[];
  diagnostics: ReportDiagnosticEntry[]; // diagnostics no table claims (see below)
  summary: { tableCount: number; skippedObjectCount: number; errorCount: number; warningCount: number };
}
export function buildAccessFileReport(result: ParseResult<AccessDatabase>, input: ReportInput): AccessFileReport;
```

File-level `diagnostics` hold only the diagnostics that no table claims. `parseAccess` lists every
diagnostic in the file-wide `warnings` and also copies each table's subset into
`AccessTable.diagnostics`; the file report removes one equal entry (same code, offset, message,
expected, found) from the file-wide list for each table diagnostic, so duplicates match one-for-one
and every diagnostic is counted in exactly one report. When the parse failed, `error` comes first,
`engine` is `'UNKNOWN'`, `formatByte`, `pageSize`, `encrypted` and `encoding` are `null`, and
`tables` and `skippedObjects` are empty. `tables[i].index` is the position in `database.tables` and
in `tableReports`, and `diagnosticCount` is the number of diagnostics attributed to that table.

`buildAccessFileReport` is pure, never throws (wrapped the same guard style as `buildReport`), and
does not mutate its arguments — matching verification-report R1.4/R1.6/R1.7 for this new type,
even though `AccessFileReport` is not the same type as `Report`. It reuses `report/statement.ts`'s
`STATEMENT` constant directly (R16.2 requires the `statement` field be present; reusing the
constant guarantees it cannot drift from the DBF report's statement text) and reuses
`codes.ts`'s `severityOf` for its own diagnostics, without reusing any DBF-column-shaped field.

## Data Models

| Type | Module | Role |
|---|---|---|
| `AccessDatabase`, `AccessTable`, `AccessColumn`, `AccessValue`, `AccessEngine`, `SkippedObject` | `access/types.ts` | Public shapes, the normative `Interface` in `requirements.md` |
| `DatabaseHeader` | `access/header.ts` | Parsed, unmasked Page 0 facts |
| `CatalogEntry` | `access/catalog.ts` | One `MSysObjects` row's four fields this design reads |
| `TdefHeader`, `RawColumnHeader` | `access/tdef.ts` | Parsed table-definition fields before normalization |
| `ColumnPlan` | `access/columns/index.ts` | A column's normalized type plus its per-row decode closure |
| `LongValueHeader` | `access/columns/longvalue.ts` | The 12-byte in-row memo/OLE header, parsed |
| `AccessFileReport`, `AccessExhumation` | `report/access-file-report.ts`, `access-exhume.ts` | The new, Access-only multi-table report wrapper (R16, R17) |

`AccessValue` is not listed as a new type to design: `requirements.md` R14.2 fixes it to be
exactly `DbfValue`, so `access/types.ts` imports and re-exports that union rather than declaring
its own.

## Amendments to existing files

These are the only changes this spec makes outside new `access/*`, `access-parse.ts`,
`access-exhume.ts`, and `report/access-*.ts` files, each justified against the requirement that
drives it:

1. **`report/types.ts`**: `SourceFormat` becomes `'DBF' | 'ACCESS'`. The file already carries the
   comment "A later spec extends this union with 'ACCESS'" (verification-report design.md
   anticipated this exact change). `AccessFileReport` and `AccessExhumation` are added as new
   exported types in the same file, alongside `Report`, not merged into it (R17.2).
2. **`codes.ts`**: every `MDB_*` code from Requirements R1-R13 is added to the `CODES` registry
   (task 22.1). Codes added after the first draft, all registered there: `MDB_TDEF_TABLE_TYPE_UNKNOWN`
   (warning: TDEF table type byte is neither `0x4E` user nor `0x53` system; columns are still
   returned), `MDB_TEXT_TRAILING_BYTE` (warning, R10.6), and `MDB_COLUMN_TYPE_UNKNOWN` (warning:
   unrecognized column type byte, raw bytes kept, R7.2), `MDB_TABLE_HIDDEN` (warning: user table
   marked hidden, still returned, R4.9), `MDB_CATALOG_TABLES_CONTAINER_MISSING` (warning: no
   `Tables` container row, parent filter not applied, R4.8), `MDB_CATALOG_ROW_UNREADABLE`
   (warning: catalog row left out, or Flags/ParentId coerced to 0, R4.10, R4.11), and
   `MDB_SYSTEM_CATALOG_UNREADABLE` (error: Page 2 unreadable, R4.6), `MDB_DELETED_SLOT_EMPTY`
   (warning: deleted slot with no recoverable bytes, one per user table, R6.13), and
   `MDB_CATALOG_DELETED_SLOT_EMPTY` (warning: the same condition in the system catalog,
   file level, R4.12). Each has a triggering test. All carry
   `buffer: 'dbf'` reused as the sole-buffer tag (Access has one input buffer, no sidecar,
   so the existing two-value `DiagnosticBuffer` union (`'dbf' | 'memo'`) needs no third value —
   an Access diagnostic's offset is always into the one file, which `'dbf'` already denotes as
   "the primary input buffer"; a future rename of that union member to something format-neutral
   is left to whoever next touches it, since renaming a public type for naming taste alone is not
   this spec's concern).
3. **`src/index.ts`**: adds `exhumeAccess`, `AccessDatabase`, `AccessTable`, `AccessColumn`,
   `AccessValue`, `AccessExhumation`, `AccessFileReport` to the existing export list (R17.3),
   removing nothing.
4. **A small currency-formatting helper** used today only inside `dbf/fields/binary.ts` (the `Y`
   type's int64-divided-by-10000 formatting) is extracted into a shared, dependency-free function
   (candidate location: `bytes/decimal.ts`, since it is a byte-to-decimal-string concern, not a
   DBF or Access concern specifically) and imported by both `dbf/fields/binary.ts` (unchanged
   behavior, confirmed by existing DBF tests continuing to pass) and
   `access/columns/numeric.ts`'s `MONEY` decode (R12.1). This is the one piece of genuinely shared
   logic between the two formats; everything else Access needs is either reused directly
   (`dbf/codepage/tables.ts`, `dbf/codepage/decode.ts`, `bytes/read.ts`, `bytes/diag.ts`,
   `bytes/source.ts`, `report/generic-table.ts`, `report/checksum.ts`, `report/loss.ts`,
   `report/checks.ts`, `report/build.ts`'s generic-table path) or is new and Access-specific.
5. **`bytes/read.ts`** gains `readI16LE` and `readF32LE`, parallel to the existing `readI32LE` and
   `readF64LE`, for Access's `INT` (16-bit) and `FLOAT` (32-bit) column types, which DBF has no
   equivalent of. Both follow the exact bounds-checked pattern every other reader in that file
   already uses; no new pattern is introduced.

No amendment changes `Report`'s shape, `buildReport`'s signature, `exhumeDbf`'s signature, or any
existing DBF diagnostic code's meaning (R17.1).

## Open design questions

Recorded here rather than silently decided, so the user can weigh in during review:

1. **Per-table diagnostics inside a multi-table file.** `parseAccess` collects every diagnostic
   into one flat `warnings` array scoped to the whole file (matching how `parseDbf` scopes
   diagnostics to the one table it parses). For a file with several tables, a row-bounds or
   column-type diagnostic from table B is not currently separated from one in table A inside that
   flat array — only each diagnostic's own offset (which page/row it points into) distinguishes
   them. `exhumeAccess`'s per-table `Report`s (R16.4) are built from a *synthetic* `ParseResult`
   that currently carries no table-specific diagnostics of its own, which means each table's
   `Report.diagnostics` list would be empty even though the file genuinely has diagnostics for
   that table's rows. The two fixes are: (a) have `AccessTable` itself carry its own
   `diagnostics: Diagnostic[]` subset (changing the Interface in `requirements.md`, R14), or (b)
   have `parseAccess` tag each diagnostic with the table it belongs to (a new `Diagnostic` field,
   which the `tech.md` "Codes are public API" rule does not forbid adding, since `Diagnostic`
   itself is not versioned the way `Report` is) and have `access-exhume.ts` filter by tag when
   building each table's `Report`. This design assumes (a) for now (the simpler, more local
   change) but flags it because it slightly reshapes `AccessTable` beyond what `requirements.md`
   currently states; **please confirm (a) is acceptable, or state a preference for (b), before
   task 1 of the implementation begins.**
2. **`buildReportFromGeneric` does not exist yet.** `verification-report`'s `buildReport` takes a
   `ParseResult<DbfTable>`, not a `GenericTable`, even though internally it converts to
   `GenericTable` via `dbfTableToGeneric` as its very first step. Reusing it for Access cleanly
   needs either (a) a small refactor of `report/build.ts` to expose a `buildReportFromGeneric`
   function that both `buildReport` (DBF) and the new Access path call, with `buildReport` itself
   becoming a one-line wrapper (`dbfTableToGeneric` then `buildReportFromGeneric`), or (b)
   `report/access-adapter.ts` constructing a *synthetic* `DbfTable` from `AccessTable` purely to
   satisfy `buildReport`'s existing signature, which would be a backwards, lossy detour (an
   `AccessTable`'s `decimal` and `guid` normalized types have no `DbfColumn['type']` slot to sit
   in). This design assumes (a): refactor `report/build.ts` to add the smaller
   `buildReportFromGeneric(generic: GenericTable, input: ReportInput, context: GenericReportContext): Report` function, reuse it
   from both `buildReport` and the new Access path, with `buildReport`'s own exported signature,
   behavior, and every existing DBF test unaffected. This is listed as an open question because
   it is a structural change to an already-shipped file from a prior spec, not because its
   answer is in doubt.
   As built, the third parameter is `GenericReportContext { source: { format; version; codepage };
   diagnostics: readonly Diagnostic[]; recordOf?: (d: Diagnostic) => number | null }`. A
   `GenericTable` carries neither the source metadata nor the diagnostics, so the caller supplies
   them. `recordOf` absent means a null record for every diagnostic; the Access path omits it
   because a diagnostic carries a byte offset only. `buildReport` supplies the DBF values and
   keeps its signature. `buildReportFromGeneric` has the same defect guard as `buildReport`.
   The per-table `Report.source.version` is `{ byte, family, note }` with `byte` the two-digit hex
   format byte, `family` the engine name, and `note` concerning the engine only: `null` for a
   recognized engine, and for `UNKNOWN` a statement that the format byte was not recognized. Code
   page remarks belong to `source.codepage.note`.
3. **`decimal` and `guid` are new `AccessColumn.type` values with no DBF equivalent.**
   `report/checks.ts`'s `checkValuesMatchNormalizedType`'s `PERMITTED` table (and the parallel
   type-name list inside `report/generic-table.ts`'s consumers) will need `decimal: ['string']`
   and `guid: ['string']` entries added for a per-table Access `Report`'s own
   `VALUES_MATCH_NORMALIZED_TYPE` check to mean anything for those two columns. This is a small,
   additive change to an existing `Record` literal (not a new public type), flagged here only so
   the task list accounts for it explicitly rather than discovering it mid-implementation.

## Error Handling

Follows dbf-parser's two-tier model exactly (design.md "Error Handling" there): an `error`
`Diagnostic` means `ok: false`, nothing usable was produced; a `warnings` entry means `ok: true`
(or, for `AccessTable`, a usable-but-imperfect row/column), with output still returned.

- `ok: false` conditions, in the order `parseAccess` checks them: input too short for a header or
  one page (R1.1, R1.6); engine name unrecognized (R1.2); database encrypted (R3.1, R3.2); system
  catalog unreadable (R4.6). Nothing else fails the whole parse — a bad table definition, bad row,
  or bad column degrades that table or that value, never the file (format-archaeology.md:
  "Return `ok: false` only when nothing usable can be produced").
- `MDB_INTERNAL_ERROR` (R13.8) is the top-level guard, structurally identical to
  `DBF_INTERNAL_ERROR`: it must never appear for generated input, and its presence in a real run
  is a defect report, not a format diagnosis.
- `MDB_TABLE_INTERNAL_ERROR` is the per-table counterpart: a defect caught while reading one table
  is confined to it. The table is returned empty with this warning (offset at its definition page)
  and the rest of the database is unaffected. It never produces `ok: false`. `MDB_INTERNAL_ERROR`
  is database-level and appears only as the `error` of an `ok: false` result, never as a warning.
- Every other `MDB_*` code is a warning attached to the specific table/row/column it concerns,
  with its offset pointing into the one input buffer (there is no second buffer the way DBF has a
  memo sidecar, so `DiagnosticBuffer`'s existing `'dbf'` tag is reused for every Access code; see
  "Amendments to existing files" item 2).

## Testing Strategy

### Test-only Access writer (`packages/core/test/access-writer/`)

Per `testing.md`: "Build valid files with a test-only writer ... The writer never ships." This
writer is new (dbf-parser's `test/writer/` only produces `.dbf` bytes) and is excluded from
`files` in `package.json` and from any publish step, the same way `test/writer/` already is.

- Writes a minimal but structurally real Jet4 database: Page 0 (engine name, format byte `0x01`,
  header-masked region with a chosen database key — `0` for the common case, non-zero for the
  encryption-detection tests — code page, zero Office-encryption length), Page 1 (global usage
  map, type 0 inline, minimal), Page 2 (`MSysObjects` TDEF plus its data pages, with a
  caller-supplied list of catalog rows: one per table to create, plus optional extra rows of
  `Type` `4`/`5`/`6`/other to exercise `skippedObjects`). The writer emits a `Tables` container
  row (`Type` `3`, `ParentId` `0x0F000000`) and sets each user table's `ParentId` to that row's
  `Id`, as real files do; an option omits the container row (and then writes `ParentId` `0`) to
  exercise `MDB_CATALOG_TABLES_CONTAINER_MISSING`. One TDEF page per table (columns per a
  `TableSpec` the caller supplies, parallel to dbf-parser's `test/writer/model.ts` `TableSpec`),
  and one or more Data_Pages per table holding the caller's rows (deleted, overflow, and
  null-mixed rows all representable, since `requirements.md`'s property tests need them).
- `ColumnSpec` carries a `storage: 'fixed' | 'variable'` choice for every column, defaulting to
  the natural placement for the type, and `NUMERIC` can be emitted either way. The default for
  `NUMERIC` is variable, which is what Jackcess writes (R6.9); the generators also draw the fixed
  form. The writer sets the TDEF column flag bit `0x01` to match, so the parser's flag-driven
  placement is what the round-trip property exercises.
- `RowSpec` carries an `overflow` option with two placements for the relocated row's target. In
  `unowned` placement the target sits on a data page not in the table's usage map and without the
  deleted flag (the writer's original layout). In `owned-deleted` placement the target sits on a
  data page the table owns, with the deleted flag `0x8000` set on its slot, and the original slot
  holds the 4-byte pointer with `0x4000` (the Jackcess layout, `TableImpl.java:2649-2652`). Both
  placements round-trip to one live row, never to an extra deleted row.
- `BIGBINARY` columns are written as plain declared-length bytes with no Long_Value header (R7.4).
- Jet3 output is the same writer parameterized by `engine: 'JET3'` (2048-byte pages, 18-byte
  column headers, 1-byte row column-count field, jump table when needed), per `testing.md`'s
  "Compose arbitraries" rule — one writer, not three.
- Ace output is the Jet4 writer with the format byte raised to one of `0x02`/`0x03`/`0x05`/`0x06`
  and, for the encryption-detection tests only, a non-zero Office-encryption descriptor length
  written at `0x299` with arbitrary filler bytes after it (the parser never reads past the length
  field for this test, by design).
- Memo/OLE content is written through a small `LongValueSpec` (inline, single-page, or chained,
  the caller's choice) so the three Long_Value paths (R11.2-R11.4) each have a direct generator,
  not just an emergent one.

### Generators (`test/access-arbitraries.ts`)

Parallel to dbf-parser's `test/arbitraries.ts`:

- `arbValidAccessFile`: composes a random `TableSpec[]` (1 to a handful of tables, one of which
  may be a catalog-listed `SkippedObject` of each kind), random columns per table (any
  Requirement 7 type, including at least one `BOOL`, one variable-length `TEXT`, and one `MEMO`
  per generated file so the null-mask, variable-offset, and Long_Value paths are always
  exercised), random rows (including deleted and null-mixed rows), and feeds them to the writer.
- `arbDamagedAccessFile`: takes an `arbValidAccessFile` output and mutates it — flips a page type
  byte, zeroes a `next_pg` pointer mid-chain, corrupts a row-offset-table entry, truncates to a
  random byte length, or flips the database key non-zero — mirroring dbf-parser's
  mutate-a-valid-file approach exactly (`testing.md`: "derive damaged files by mutating them").
- `arbRandomBytes`: plain arbitrary `Uint8Array`, reused from dbf-parser's existing arbitrary
  (format-archaeology-agnostic; no need to duplicate it).
- `arbHeaderPlusBody`: a valid Page 0 followed by arbitrary bytes for the rest of the file (so
  pure random bytes rarely get past the header, per `testing.md`).
- Failing seeds are committed to `test/corpus/` the same way dbf-parser's are, as `.hex.json`
  fixtures with a one-line `note`, never real client data (`testing.md`, `product.md`).

### Real-world samples (`samples/`)

`samples/access/` holds legally cleared real files, separate from the synthetic writer output
above: `access/access-examples/Access_Example_VBA.accdb` (MIT, ACE) and `access/jackcess/`
(Apache-2.0), which covers Jet3 (`testV1997.mdb`), Jet4 (`test2V2000.mdb`,
`overflowTestV2000.mdb`, `testTurkishV2003.mdb`), and ACE (`testV2007.accdb`,
`testEmoticonsV2010.accdb`, `unsupportedFieldsTestV2007.accdb`). `samples/README.md` records
provenance, licenses, and independent table names and row counts for each file.

The counts were read with mdbtools 1.0.1 (`mdb-tables`, `mdb-export`) on 2026-12-03. They are an
independent oracle, not the writer's own output: they check the parser against what a separate
implementation reads from files a real Access engine wrote. The verification task lives in
`packages/cli/test`, where `node:fs`/`node:path` read the files; `packages/core/test` keeps its
synthetic, no-`Buffer`, no-`node:*` rule unchanged.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of
a system — essentially, a formal statement about what the system should do. Properties serve as
the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Every property test below is tagged `// Feature: access-parser, Property N: <title>`, minimum
100 iterations, per the workflow's Property Test Configuration rule. The first five map directly
to `testing.md`'s five invariants; two more cover encryption refusal and multi-table reporting,
which are specific to this spec and have no DBF equivalent.

### Property 1: Truncation safety

*For any* valid Access file and any cut point `n` in `[0, length]`, `parseAccess(bytes.slice(0,
n))` does not throw, returns a well-formed `ParseResult`, and every table and row returned for a
table whose Data_Pages are fully present inside `n` bytes equals the matching table and row of the
full parse. The generator covers both overflow-target
placements (owned with the deleted flag, and unowned), so a cut that removes a pointer slot never
turns its target into a reported deleted row.

**Validates: Requirements 13.1, 13.2, 13.3, 1.1, 1.6, 4.6, 5.6, 6.11**

### Property 2: Round-trip fidelity

*For any* table written by the test-only writer with a mix of column types the writer supports,
parsing the written bytes and reading back every row's values (respecting null, deleted, and
overflow flags) SHALL produce values equal to what the writer was asked to write, for every column
type Requirements 7-12 define a decode rule for, including the `decimal` and `guid` string forms,
the `DATETIME` millisecond formatting, and the Jet3/Jet4 text and compressed-text paths. The
generated tables include `NUMERIC` columns stored both variable and fixed, `BIGBINARY` columns, and
overflow rows in both target placements; every written row is read back once, with a deleted count
equal to the writer's deleted rows only.

**Validates: Requirements 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.9, 6.10, 6.11, 6.12, 7.1, 7.4, 8.1, 9.1, 9.2, 10.1, 10.2, 10.3, 10.6, 11.2, 11.3, 11.4, 11.6, 12.1, 12.2, 12.4, 14.1, 14.3**

### Property 3: Bounds safety

*For any* input, including random bytes, a valid-header-plus-random-body file, and a file with
hostile `next_pg`, row-offset, variable-offset, and Long_Value pointer fields, parsing never
throws, never reads outside the input buffer, and every `Diagnostic.offset` lies within
`[0, input.length]`.

**Validates: Requirements 6.5, 11.5, 13.4, 13.5, 5.2, 4.4**

### Property 4: Idempotence and input immutability

*For any* input, calling `parseAccess` twice with equal inputs gives deeply equal results, and the
input `Uint8Array` is not mutated by the call (checked by comparing a copy taken before the call
against the array after).

**Validates: Requirements 13.6**

### Property 5: Codepage stability

*For any* Jet3 file and any of the five codepages dbf-parser's codepage table defines, every byte
the codepage defines decodes to the published character; for any Jet4/Ace text value, a round
trip through the writer's UCS-2 encoder and `decodeJet4Text` (including the compressed form)
produces the same string, and any unpaired surrogate the writer deliberately constructs is
substituted with U+FFFD on decode, identically on every run.

**Validates: Requirements 10.1, 10.3, 10.4, 10.5**

### Property 6: Encryption refusal

*For any* file the writer marks encrypted (non-zero database key for any engine including Ace and unknown, or a
non-empty Office-encryption descriptor length for Ace), `parseAccess` SHALL return `ok: false` with
`MDB_DATABASE_ENCRYPTED` and SHALL NOT have read any byte at or beyond the first page after Page 0
(checked by instrumenting `pageAt` in the test only, counting calls for page numbers `>= 1`).

**Validates: Requirements 3.1, 3.2, 3.3**

### Property 7: Multi-table report parity

*For any* `AccessDatabase` the writer produces, `exhumeAccess(bytes).tableReports` has the same
length as `database.tables`, in the same order, and `tableReports[i].rows.returned` equals
`database.tables[i].rows.length`, and `exhumeAccess(bytes).fileReport.tables` lists the same table
names in the same order.

**Validates: Requirements 16.5, 16.1, 16.4**

### Checks that are not properties

Verified by fixed tests or static scans, not generated input, matching dbf-parser's own list:

- No `Buffer`, `TextDecoder`, or `node:*` in `access/*`, `access-parse.ts`, `access-exhume.ts`, or
  `report/access-*.ts` (extends the existing `test/static/forbidden.test.ts` scan to the new
  files automatically, since it scans all of `src/`).
- Every `MDB_*` code used exists in `codes.ts` and has a triggering test (extends the existing
  `test/codes.test.ts` registry-coverage check the same way).
- `Report`'s `schemaVersion: 1` shape is byte-for-byte unchanged: a fixed test re-runs every
  existing `verification-report` test file unmodified (R17.1) — this is enforcement by "nothing
  needs to change," confirmed by CI passing, not a new assertion.
- Zero-byte and 1-byte inputs have named example tests (R1.1), the Access parallel to dbf-parser's
  same rule.
- A named example test exists for the Jet3/Jet4/Ace engine-byte dispatch (R1.3), one for each
  listed format byte plus one for an unrecognized one (R1.3's `UNKNOWN` branch).

## Phasing and risks

Implementation order (R18.1): Jet4 first (`access/*` built and tested against Jet4-shaped writer
output only), then Jet3 (the writer's `engine: 'JET3'` parameterization, the 1-byte column-count/
jump-table row path, the Jet3 codepage path), then Ace-specific additions (format-byte dispatch
for `0x02`-`0x06`, the Office-encryption-descriptor detection path, Ace's otherwise-identical
Jet4 page layout). This order is reflected in `tasks.md`'s task sequence, not restated as separate
requirements.

Risk register, in the style of `dbf-parser/risks.md`:

- **RK-A1. Reverse-engineered layout gaps.** Several TDEF and row fields are marked unknown in
  the source documents (`????`). A real file using a layout variant this spec has not seen may
  misparse without raising a diagnostic that clearly says "this field's meaning is not what I
  assumed." Status: accepted, same risk category as dbf-parser's RK1/RK4. Later: validate against
  a corpus of real (non-client, publicly available or self-generated by a real Access installation
  the maintainer owns) files once available; this spec's writer-generated corpus can only test
  what its writer encodes, not what Access itself might encode differently in an untested corner.
- **RK-A2. `NUMERIC` precision/scale bounds are inferred, not confirmed.** R12.3's `0-28` bound
  comes from the type's documented maximum precision, not from an observed Access refusal at a
  different boundary. Status: open. Later: confirm against Access's own `NUMERIC` column-creation
  limits if a real file or documentation surfaces a different bound.
- **RK-A3. Complex columns, `BIGINT`, `EXTDATETIME` lose their values, by design (Assumptions
  3-4).** A table using any of them returns usable data for every other column, with a per-column
  loss diagnostic. Status: accepted, explicitly scoped out. Later: a dedicated spec once a
  realistic test fixture exists (Assumption 4 already states this).
- **RK-A4. Per-table diagnostic attribution inside a multi-table report (Open design question
  1).** Until resolved, a table's own `Report.diagnostics` may undercount what actually happened
  to that table's rows. Status: open, blocking task sequencing until the user confirms an answer
  (see "Open design questions").
- **RK-A5. Ace Office/Agile encryption detection checks presence only, not structure.** R3.2 never
  parses the `EncryptionInfo` stream beyond its 2-byte length; a file with a corrupted or
  non-standard structure at that offset that nonetheless has a non-zero length byte is still
  correctly refused (conservatively — refusing is always safe for an encrypted-or-ambiguous file),
  but a future Access version placing something else entirely at offset `0x299` could in principle
  cause a false "encrypted" refusal on an actually-unencrypted file. The offset `0x299` is also
  unverified against Jackcess; task 27 checks the real Ace samples (none encrypted) for a false
  detection. Status: accepted; refusing
  when uncertain is the safer default for a product that "never attempts to decrypt."
- **RK-A6. The Jet3 "two writers" flag byte (offset `0x38` after unmasking) is read by neither this
  design nor `requirements.md`.** It is undocumented in meaning beyond "which of two writers"; this
  spec has no requirement that depends on it, so it is simply not surfaced. Status: accepted,
  matches the "no DBF-only concept" neutrality goal — this is an Access-only curiosity with no
  normalized-table meaning.
